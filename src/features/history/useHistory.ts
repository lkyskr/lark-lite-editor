import { showPrompt, showConfirm, showAlert } from '../../utils/dialog'; // 引入统一样式的异步弹窗，等待用户选择后继续原有操作。
import { ref, type Ref } from 'vue'; // 引入 Vue 组合式 API

import type { DocItem, DocVersionItem } from '../../types/document'; // 引入类型定义
import { type VersionSummary, createManualVersionApi, fetchDocVersionsApi, restoreDocVersionApi } from '../../utils/api'; // 引入 SQLite API 客户端

import { useDocuments } from '../../features/documents/useDocuments'; // 组合文档与保存状态。

/** 版本列表与还原。参数 workspace、activeDoc、moreMenuOpen 由根组件注入，返回视图状态与操作。 */
export function useHistory(workspace: ReturnType<typeof useDocuments>, activeDoc: Readonly<Ref<DocItem | undefined>>, moreMenuOpen: Ref<boolean>) {
  const { documents, saveManager, serverUpdatedAtMap, loadedContentIds } = workspace; // 复用当前工作区文档与队列。
  const historyOpen = ref(false); // 控制全屏历史记录视图开关（M03）
  const historyVersions = ref<VersionSummary[]>([]); // 当前文档的历史版本列表（M03）
  const historyLoading = ref(false); // 历史记录加载态
  const hasOlder = ref(false); // 服务端是否还有更早记录。
  /** 从末条时间向前加载摘要，重复请求或切换文档后不追加。 */
  async function loadOlder(): Promise<void> {
    const current = historyVersions.value; // 保存原数组以识别刷新。
    const last = current[current.length - 1]; // 末条记录为分页游标。
    if (!last || historyLoading.value || !hasOlder.value) return;
    historyLoading.value = true; // 禁止并发翻页。
    try {
      const page = await fetchDocVersionsApi(last.docId, last.createdAt);
      if (current !== historyVersions.value) return; // 已刷新时忽略旧页。
      historyVersions.value = [...current, ...page.versions];
      hasOlder.value = page.hasMore; // 最后一页隐藏按钮。
    } catch {
      await showAlert('历史记录加载失败，请重试'); // 保留当前列表。
    } finally {
      historyLoading.value = false; // 解除翻页锁。
    }
  }
  const historyRestoring = ref(false); // 历史版本还原执行态
  /**
   * 打开当前文档的全屏历史记录视图（先冲刷未落盘修改再拉取最新时间轴 M03）
   */
  async function handleOpenHistoryViewer(): Promise<void> { // 定义打开历史记录函数
    const doc = activeDoc.value; // 当前文档
    if (!doc) return; // 无文档退出
    moreMenuOpen.value = false; // 关闭更多菜单
    historyOpen.value = true; // 打开全屏历史记录视图
    historyLoading.value = true; // 开启加载态
    try { // 先冲刷当前未保存修改，保证历史记录包含最新内容
      await saveManager.flush(doc.id);
      if (saveManager.getSnapshot(doc.id).hasPendingChanges) throw new Error('请先处理未保存的修改'); // 冲刷待保存修改
      const page = await fetchDocVersionsApi(doc.id); // 首次只读取摘要。
      if (activeDoc.value?.id !== doc.id) return; // 防止旧文档覆盖当前时间轴。
      historyVersions.value = page.versions;
      hasOlder.value = page.hasMore;
    } catch (err) { // 异常处理
      console.error('加载历史记录失败:', err); // 打印日志
      historyVersions.value = []; // 兜底空数组
    } finally { // 结束加载态
      historyLoading.value = false; // 关闭加载态
    } // finally 结束
  } // 打开历史记录结束

  /**
   * 手动将当前文档另存为命名版本（M03）
   */
  async function handleSaveManualVersion(): Promise<void> { // 定义另存为版本函数
    const doc = activeDoc.value; // 当前文档
    if (!doc) return; // 无文档退出
    moreMenuOpen.value = false; // 关闭更多菜单
    const defaultName = `版本 ${new Date().toLocaleString('zh-CN', { hour12: false })}`; // 默认建议版本名
    const name = await showPrompt('请输入版本名称（例如：初稿定稿、评审前备份）：', defaultName); // 弹出命名输入框
    if (name === null) return; // 取消退出
    try { // 先冲刷当前修改再打命名版本标签
      await saveManager.flush(doc.id);
      if (saveManager.getSnapshot(doc.id).hasPendingChanges) throw new Error('请先处理未保存的修改'); // 冲刷待保存修改
      const res = await createManualVersionApi(doc.id, name.trim() || defaultName); // 创建手动命名版本
      hasOlder.value = res.hasMore; // 同步首屏分页状态。
      historyVersions.value = res.versions; // 刷新历史记录时间轴
      await showAlert(`已另存为版本「${res.version.versionName}」`); // 成功提示
    } catch (err) { // 异常处理
      await showAlert(err instanceof Error ? err.message : '另存为版本失败'); // 失败提示
    } // 捕获结束
  } // 另存为版本结束

  /**
   * 还原指定历史版本：恢复前后端自动保留当前版本快照，避免二次误操作（M03）
   */
  async function handleRestoreHistoryVersion(version: DocVersionItem): Promise<void> { // 定义版本还原函数
    const doc = activeDoc.value; // 当前文档
    if (!doc || historyRestoring.value) return; // 防重入
    const label = version.versionName ? `命名版本「${version.versionName}」` : '该历史记录'; // 展示文案
    const confirmed = await showConfirm(`确定要将文档还原至${label}吗？\n\n系统会在还原前自动保存当前最新版本到历史记录中，随时可以再次找回。`); // 二次确认
    if (!confirmed) return; // 取消退出

    historyRestoring.value = true; // 开启还原态
    try { // 调用后端原子还原接口
      await saveManager.flush(doc.id);
      if (saveManager.getSnapshot(doc.id).hasPendingChanges) throw new Error('请先处理未保存的修改'); // 先确保当前最新状态落盘
      const res = await restoreDocVersionApi(doc.id, version.id); // 执行原子还原
      serverUpdatedAtMap.set(res.doc.id, res.doc.updatedAt); // 同步最新服务端版本号
      loadedContentIds.add(res.doc.id); // 标记正文已加载
      documents.value = documents.value.map((item) => (item.id === res.doc.id ? res.doc : item)); // 更新内存文档触发编辑器刷新
      hasOlder.value = res.hasMore; // 同步首屏分页状态。
      historyVersions.value = res.versions; // 刷新时间轴（含刚自动保存的恢复前快照）
      historyOpen.value = false; // 返回文档编辑界面查看还原结果
    } catch (err) { // 异常处理
      await showAlert(err instanceof Error ? err.message : '还原历史记录失败'); // 报错提示
    } finally { // 结束还原态
      historyRestoring.value = false; // 关闭还原态
    } // finally 结束
  } // 版本还原函数结束

  return { hasOlder, loadOlder, historyOpen, historyVersions, historyLoading, historyRestoring, handleOpenHistoryViewer, handleSaveManualVersion, handleRestoreHistoryVersion }; // 仅暴露装配和模板所需接口。
}
