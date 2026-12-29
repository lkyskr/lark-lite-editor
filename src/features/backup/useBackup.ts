import { DRAFTS_STORAGE_KEY } from '../documents/draftStorage'; // 严格读取原始存储，损坏数据不能当成无草稿。
import { manageImagesApi } from '../../api/documentApi'; // 图片预览与确认清理。
import { showMessage } from '../../utils/ui/message'; // 引入统一胶囊，展示备份和回收站结果。
import { showConfirm } from '../../utils/ui/dialog'; // 引入统一样式的异步弹窗，等待用户选择后继续原有操作。
import { ref, type Ref } from 'vue'; // 引入 Vue 组合式 API

import { createBackupApi, inspectBackupApi, listBackupsApi, restoreBackupApi, type BackupInspectItem } from '../../api/documentApi'; // 引入 SQLite API 客户端

import { useDocuments } from '../documents/useDocuments'; // 组合文档与保存状态。

/** 备份创建与整库恢复。workspace 为文档会话，isLoading 控制编辑器挂载，refreshTasksData 同步任务，invalidate 隔离旧响应，isImporting 检查外部导入写入；返回状态与操作。 */
export function useBackup(workspace: ReturnType<typeof useDocuments>, isLoading: Ref<boolean>, refreshTasksData: () => Promise<void>, invalidate: () => void, isImporting: () => boolean = () => false) {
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
    if (isImporting()) {
      showMessage('请等待文件导入结束后再恢复备份', 'error'); // 在恢复锁生效前拒绝与导入交叉执行。
      return;
    }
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

  /** 无参检查当前浏览器和保存队列，存储不可用或有草稿时拒绝清理。 */
  function checkDrafts(): void {
    const raw = localStorage.getItem(DRAFTS_STORAGE_KEY); // 读取失败时由上层阻断操作。
    if (saveManager.hasAnyUnsavedChanges() || (raw !== null && raw.trim() !== '{}')) {
      throw new Error('请先处理所有本地草稿并保存文档'); // 未知状态按有引用处理。
    }
  }

  /** 预览可释放的字节和文件名，用户确认后再复核并清理，返回操作完成的 Promise。 */
  async function handleImageCleanup(): Promise<void> {
    if (backupBusy.value) return; // 禁止与恢复并行。
    backupBusy.value = true;
    try {
      checkDrafts();
      const { files } = await manageImagesApi(); // 首次只读扫描。
      if (!files?.length) {
        showMessage('没有可清理的图片', 'success');
        return;
      }
      const bytes = files.reduce((total, file) => total + file.bytes, 0); // 按磁盘字节数统计。
      const preview = files.map((file) => file.name).join('\n'); // 完整列出候选文件。
      if (!await showConfirm('当前库可清理 ' + files.length + ' 张图片，共 ' + bytes + ' 字节。清理前会创建完整备份。无法检查其他浏览器的草稿，请确认已保存其他窗口和浏览器中的全部编辑。\n' + preview)) return;
      checkDrafts(); // 用户确认期间可能新增草稿。
      const result = await manageImagesApi(files.map((file) => file.name)); // 只允许删除确认过的文件。
      showMessage('已移除 ' + result.count + ' 张图片，安全备份 ' + (result.backupId ?? '无需创建'), 'success');
      await refreshBackups(); // 更新可恢复副本列表。
    } catch (error) {
      showMessage(error instanceof Error ? error.message : '无法核对草稿，已停止清理', 'error');
    } finally {
      backupBusy.value = false; // 取消、失败和成功均解除操作锁。
    }
  }

  return { handleImageCleanup, backupModalOpen, backupList, scheduleStatus, backupBusy, handleOpenBackupModal, handleCreateBackup, handleRestoreBackup }; // 仅暴露装配和模板所需接口。
}
