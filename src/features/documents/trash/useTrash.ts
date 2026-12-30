import { showMessage } from '../../../utils/ui/message'; // 引入统一胶囊，展示备份和回收站结果。
import { showConfirm } from '../../../utils/ui/dialog'; // 引入统一样式的异步弹窗，等待用户选择后继续原有操作。
import { computed, ref, type Ref } from 'vue'; // 引入 Vue 组合式 API
import { type TrashTopEntry } from '../../../components/documents/trash/TrashPage.vue'; // 引入全屏回收站页面组件
import type { DocItem } from '../../../types/document'; // 引入类型定义
import { fetchTrashApi, fetchTrashImpactApi, purgeTrashApi, restoreTrashApi } from '../../../api/documentApi'; // 引入 SQLite API 客户端

import { useDocuments } from '../useDocuments'; // 组合文档与保存状态。

/** 回收站子树操作。参数 workspace、activeView、activeDoc、findBarOpen、failedPopoverOpen 由根组件注入，返回视图状态与操作。 */
export function useTrash(workspace: ReturnType<typeof useDocuments>, activeView: Ref<'editor' | 'trash' | 'tasks'>, activeDoc: Readonly<Ref<DocItem | undefined>>, findBarOpen: Ref<boolean>, failedPopoverOpen: Ref<boolean>) {
  const { documents, saveManager, syncServerVersions } = workspace; // 复用当前工作区文档与队列。
  const trashItems = ref<DocItem[]>([]); // 回收站全部已删除节点列表（M01）
  const trashBusy = ref(false); // 回收站操作执行中状态
  const trashTopEntries = computed<Array<{ item: DocItem; childCount: number; originalParentExists: boolean }>>(() => { // 仅展示回收站顶层入口节点避免子树重复平铺（M01）
    const trashIdSet = new Set(trashItems.value.map((t) => t.id)); // 回收站节点 ID 集合
    const activeFolderSet = new Set(documents.value.filter((item) => item.isFolder).map((f) => f.id)); // 正常文件夹 ID 集合
    const topNodes = trashItems.value.filter((t) => !t.parentId || !trashIdSet.has(t.parentId)); // 过滤出顶层被删入口

    const countDescendants = (rootId: string): number => { // 统计该回收站入口下包含多少已删子项
      const visited = new Set<string>([rootId]); // 集合
      let expanded = true; // 扩展标志
      while (expanded) { // 广度收集
        expanded = false; // 重置
        for (const node of trashItems.value) { // 遍历
          if (node.parentId && visited.has(node.parentId) && !visited.has(node.id)) { // 命中后代
            visited.add(node.id); // 加入
            expanded = true; // 继续
          } // 匹配结束
        } // 循环结束
      } // 扩展结束
      return visited.size - 1; // 排除自身
    }; // 统计结束

    return topNodes.map((item) => ({ // 组装展示条目
      item, // 入口节点
      childCount: countDescendants(item.id), // 包含子项数
      originalParentExists: item.parentId === null || activeFolderSet.has(item.parentId), // 原父目录是否仍在正常目录树中
    })); // 映射结束
  }); // trashTopEntries 结束

  /**
   * 切换到回收站页面并拉取最新已删除节点列表（M01）
   */
  async function handleOpenTrashPage(): Promise<void> { // 定义切换回收站页面函数
    if (activeView.value === 'editor' && activeDoc.value) { // 离开编辑页前先冲刷当前文档未落盘变更
      void saveManager.flush(activeDoc.value.id); // 触发冲刷保存
    } // 冲刷结束
    activeView.value = 'trash'; // 切换到回收站页面视图
    findBarOpen.value = false; // 关闭编辑器查找替换条
    failedPopoverOpen.value = false; // 关闭问题文档浮层
    trashBusy.value = true; // 开启加载态
    try { // 拉取回收站数据
      trashItems.value = await fetchTrashApi(); // 请求回收站列表
    } catch (err) { // 异常处理
      showMessage(err instanceof Error ? err.message : '读取回收站失败', 'error'); // 错误提示
    } finally { // 结束加载态
      trashBusy.value = false; // 关闭加载态
    } // finally 结束
  } // 切换回收站页面结束

  /**
   * 从回收站恢复单个或多个条目及整棵子树（支持原父目录缺失时指定新目标目录 M01）
   */
  async function handleRestoreTrashItems(payload: { entries: TrashTopEntry[]; targetParentId?: string | null }): Promise<void> { // 定义批量/单条恢复函数
    if (trashBusy.value || payload.entries.length === 0) return; // 防重入与空校验
    trashBusy.value = true; // 开启忙碌态
    try { // 逐项执行恢复
      let totalRestored = 0; // 累计恢复节点总数
      for (const entry of payload.entries) { // 遍历待恢复条目
        const targetParentId = entry.originalParentExists // 决定恢复目标父目录
          ? undefined // 原父目录存在时直接恢复至原位置
          : (payload.targetParentId ?? null); // 原父目录缺失时采用用户所选目录（null 表示根目录）
        const res = await restoreTrashApi(entry.item.id, targetParentId); // 请求后端原子恢复
        const previous = new Map(documents.value.map((item) => [item.id, item])); // 保留本地正文与未保存修改。
        const restored = new Set(res.restoredIds); // 恢复节点的正文需要重新加载。
        for (const id of restored) workspace.loadedContentIds.delete(id);
        syncServerVersions(res.docs.filter((item) => restored.has(item.id) || !previous.has(item.id))); // 旧正文不能使用新基线。
        documents.value = res.docs.map((item) => restored.has(item.id) ? item : previous.get(item.id) ?? item); // 新节点仅含元数据。
        trashItems.value = res.trash; // 刷新回收站列表
        saveManager.revive(res.restoredIds); // 解除已恢复节点的删除标记。
        totalRestored += res.restoredIds.length; // 累加恢复项数
      } // 遍历结束
      if (payload.entries.length === 1) { // 单条恢复提示文案
        const firstTitle = payload.entries[0].item.title || '未命名文档'; // 标题兜底
        showMessage(`已恢复「${firstTitle}」（共恢复 ${totalRestored} 项）`, 'success'); // 单条成功提示
      } else { // 批量恢复提示文案
        showMessage(`已批量恢复 ${payload.entries.length} 个条目（共恢复 ${totalRestored} 项）`, 'success'); // 批量成功提示
      } // 提示分支结束
    } catch (err) { // 异常处理
      showMessage(err instanceof Error ? err.message : '恢复失败', 'error'); // 错误提示
    } finally { // 结束忙碌态
      trashBusy.value = false; // 关闭忙碌态
    } // finally 结束
  } // 恢复函数结束

  /**
   * 彻底永久删除回收站中的单个或多个条目：先汇总查询受影响文档与文件夹数，二次确认后再移除（M02）
   */
  async function handlePurgeTrashItems(items: DocItem[]): Promise<void> { // 定义批量/单条彻底删除函数
    if (trashBusy.value || items.length === 0) return; // 防重入与空校验
    trashBusy.value = true; // 开启忙碌态
    try { // 第一步：汇总查询全部待删项的影响范围
      const impacts = await Promise.all(items.map((item) => fetchTrashImpactApi(item.id))); // 并行查询受影响统计
      const totalDocs = impacts.reduce((sum, imp) => sum + imp.documentCount, 0); // 汇总文档数
      const totalFolders = impacts.reduce((sum, imp) => sum + imp.folderCount, 0); // 汇总文件夹数
      const totalCount = impacts.reduce((sum, imp) => sum + imp.total, 0); // 汇总总节点数

      const targetLabel = items.length === 1 // 构造确认弹窗目标名称
        ? `「${items[0].title || '未命名文档'}」` // 单个条目名称
        : `选中的 ${items.length} 个条目`; // 多个条目描述
      const confirmMsg = `确定要彻底删除${targetLabel}吗？\n\n本次操作将永久移除：${totalDocs} 篇文档、${totalFolders} 个文件夹（共 ${totalCount} 项），删除后无法恢复！`; // 二次确认文案
      if (!(await showConfirm(confirmMsg))) return; // 取消操作不改变任何数据

      showMessage('删除中...', 'loading'); // 二次确认后显示进度，沿用已有的彻底删除结果提示。
      let totalPurged = 0; // 累计彻底删除节点总数
      for (const item of items) { // 第二步：逐项执行永久物理删除
        const res = await purgeTrashApi(item.id); // 调用彻底删除接口
        trashItems.value = res.trash; // 刷新回收站列表
        totalPurged += res.purgedIds.length; // 累加删除项数
      } // 遍历结束
      showMessage(`已彻底删除 ${totalPurged} 项`, 'success'); // 成功提示
    } catch (err) { // 异常处理
      showMessage(err instanceof Error ? err.message : '彻底删除失败', 'error'); // 错误提示
    } finally { // 结束忙碌态
      trashBusy.value = false; // 关闭忙碌态
    } // finally 结束
  } // 彻底删除函数结束

  return { trashItems, trashBusy, trashTopEntries, handleOpenTrashPage, handleRestoreTrashItems, handlePurgeTrashItems }; // 仅暴露装配和模板所需接口。
}
