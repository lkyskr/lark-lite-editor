import { showMessage } from '../../utils/message'; // 引入统一胶囊，展示备份和回收站结果。
import { showConfirm } from '../../utils/dialog'; // 引入统一样式的异步弹窗，等待用户选择后继续原有操作。
import { ref, type Ref } from 'vue'; // 引入 Vue 组合式 API

import { createBackupApi, inspectBackupApi, listBackupsApi, restoreBackupApi, type BackupInspectItem } from '../../utils/api'; // 引入 SQLite API 客户端

import { useDocuments } from '../../features/documents/useDocuments'; // 组合文档与保存状态。

/** 备份创建与整库恢复。参数 workspace、isLoading、refreshTasksData、invalidate 由根组件注入，返回视图状态与操作。 */
export function useBackup(workspace: ReturnType<typeof useDocuments>, isLoading: Ref<boolean>, refreshTasksData: () => Promise<void>, invalidate: () => void) {
  const { documents, activeDocId, saveManager, serverUpdatedAtMap, loadedContentIds, syncServerVersions } = workspace; // 复用当前工作区文档与队列。
  const backupModalOpen = ref(false); // 控制备份与恢复弹窗开关（B02/B03）
  const backupList = ref<BackupInspectItem[]>([]); // 本地备份列表状态（B02/B03）
  const scheduleStatus = ref(''); // 打开或刷新备份窗口时获取的定时任务结果。

  /** 无参刷新备份列表和定时状态，返回完成的 Promise，异常交由各操作入口提示。 */
  async function refreshBackups(): Promise<void> {
    const data = await listBackupsApi(); // 获取同一次请求中的清单与任务状态。
    backupList.value = data.backups; // 更新可恢复的副本列表。
    scheduleStatus.value = data.scheduleStatus; // 显示实际周期、目录及最近的执行结果。
  }
  const backupBusy = ref(false); // 备份或恢复执行中状态
  /**
   * 打开备份与恢复弹窗并加载本地备份清单（B02/B03）
   */
  async function handleOpenBackupModal(): Promise<void> { // 定义打开备份弹窗函数
    backupModalOpen.value = true; // 打开弹窗
    backupBusy.value = true; // 开启加载态
    try { // 加载本地备份列表
      await refreshBackups(); // 打开窗口时同步定时状态。
    } catch (err) { // 异常处理
      showMessage(err instanceof Error ? err.message : '读取备份列表失败', 'error'); // 展示错误
    } finally { // 结束加载态
      backupBusy.value = false; // 关闭加载态
    } // finally 结束
  } // 打开备份弹窗结束

  /**
   * 一键创建包含 WAL 一致性快照、图片与清单的完整备份（B02）
   */
  async function handleCreateBackup(): Promise<void> { // 定义一键备份函数
    if (backupBusy.value) return; // 防重复点击
    backupBusy.value = true; // 开启忙碌态
    try { // 先冲刷当前待保存内容再备份
      await saveManager.flushAll(); // 冲刷未落盘修改
      const manifest = await createBackupApi(); // 触发后端一致性热备份
      await refreshBackups(); // 手动备份完成后刷新清单。
      showMessage(`备份成功：${manifest.backupId}（文档 ${manifest.documentCount} 篇，文件夹 ${manifest.folderCount} 个，图片 ${manifest.uploadFileCount} 张）`, 'success'); // 成功提示
    } catch (err) { // 异常处理
      showMessage(err instanceof Error ? err.message : '创建备份失败', 'error'); // 展示错误
    } finally { // 结束忙碌态
      backupBusy.value = false; // 关闭忙碌态
    } // finally 结束
  } // 一键备份结束

  /**
   * 恢复指定备份：先调用只读校验展示文档数与缺失图片，二次确认后再安全恢复（B03）
   */
  async function handleRestoreBackup(backupId: string): Promise<void> { // 定义备份恢复函数
    if (backupBusy.value) return; // 防重入
    backupBusy.value = true; // 开启忙碌态
    try { // 第一步：恢复前只读校验
      const check = await inspectBackupApi(backupId); // 请求后端校验
      if (!check.valid || !check.manifest) { // 损坏备份明确拒绝
        showMessage(`无法恢复该备份：${check.error || '备份文件已损坏'}`, 'error'); // 展示失败原因
        return; // 终止恢复
      } // 校验结束

      const missingText = check.manifest.missingUploads.length > 0 // 构造缺失图片告警文案
        ? `\n注意：检测到 ${check.manifest.missingUploads.length} 张引用图片缺失（${check.manifest.missingUploads.slice(0, 3).join('、')}）。` // 缺失告警
        : '\n所有引用图片均完整。'; // 图片完整提示
      const confirmMsg = `确定要从备份「${backupId}」恢复吗？\n校验通过：文档 ${check.manifest.documentCount} 篇、文件夹 ${check.manifest.folderCount} 个。${missingText}\n\n恢复前系统会自动为当前数据创建一份安全备份。`; // 二次确认文案
      if (!(await showConfirm(confirmMsg))) return; // 取消恢复

      await saveManager.flushAll(); // 等待在途写入，避免覆盖恢复结果。
      if (saveManager.hasAnyUnsavedChanges()) {
        showMessage('请先处理保存失败或版本冲突', 'error'); // 保留待提交内容。
        return;
      }
      isLoading.value = true; // 暂时卸载编辑器以阻止新输入。
      invalidate(); // 旧正文请求失效。
      const res = await restoreBackupApi(backupId); // 执行安全恢复
      saveManager.revive(res.docs.map((item) => item.id)); // 恢复同名节点的保存能力。
      loadedContentIds.clear(); // 重建完整正文缓存与服务端版本。
      serverUpdatedAtMap.clear();
      for (const item of res.docs) if (!item.isFolder) loadedContentIds.add(item.id); // 整库恢复返回完整正文。
      syncServerVersions(res.docs);
      documents.value = res.docs; // 替换文档列表
      const editable = res.docs.filter((d) => !d.isFolder); // 筛选可编辑文档
      if (editable.length > 0) activeDocId.value = editable[0].id; // 切换到首篇文档
      await refreshTasksData(); // 备份恢复后同步刷新任务与清单列表
      await refreshBackups(); // 恢复后刷新清单，包括刚生成的安全备份。
      showMessage(`恢复成功！当前库已自动留存安全备份：${res.safetyBackup.backupId}`, 'success'); // 反馈成功
    } catch (err) { // 异常处理
      showMessage(err instanceof Error ? err.message : '恢复备份失败', 'error'); // 展示错误
    } finally { // 结束忙碌态
      backupBusy.value = false; // 关闭忙碌态
      isLoading.value = false; // 恢复结束后重新显示工作区。
    } // finally 结束
  } // 备份恢复结束

  return { backupModalOpen, backupList, scheduleStatus, backupBusy, handleOpenBackupModal, handleCreateBackup, handleRestoreBackup }; // 仅暴露装配和模板所需接口。
}
