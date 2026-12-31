import { chooseLocalFolderApi } from '@/api/lanApi'; // 与设置页共用系统文件夹选择器。
/** 局域网文件直传队列管理 Hook：与聊天文件卡片共用 transferId，统一处理发送、接收、暂停、取消、重试与收藏（阶段 D）。 */
import { computed, ref } from 'vue'; // 引入响应式与计算属性工具。
import {
  acceptAllLanTransfersApi,
  applyLanTransferActionApi,
  createLanTransferApi,
  fetchLanTransfersApi,
} from '@/api/lanApi'; // 引入文件传输领域 API。
import type { CreateLanTransferReqParams, LanConversation, LanFileTransfer } from '@/types/lan'; // 引入传输模型。
import { showConfirm } from '@/utils/ui/dialog'; // 引入统一样式确认与输入框。
import { showMessage } from '@/utils/ui/message'; // 引入轻量提示胶囊。
import { formatByteSize } from '@/features/documents/useDocumentExport'; // 复用文件大小格式化工具。

/**
 * 创建局域网文件直传队列状态管理器（被文件中心与消息文件卡共享 E2E-04）。
 * @param onAfterTransferCreated 创建传输任务后的回调（用于同步刷新当前聊天消息列表）。
 * @returns 传输任务列表、查找表与状态机操作方法。
 */
export function useLanTransfers(onAfterTransferCreated?: (conversationId: string) => void) {
  // 全量文件传输任务列表。
  const transferList = ref<LanFileTransfer[]>([]); // 按最近更新时间倒序。

  // 传输队列加载态。
  const transfersLoading = ref(false); // 拉取中标记。

  const transferSpeedMap = ref<Record<string, number>>({}); // 各任务当前速度，单位字节/秒，仅供两处界面展示，不写入数据库。
  const speedSamples = new Map<string, { bytes: number; time: number }>(); // bytes 为上次实际进度，time 为单调时钟毫秒，暂停或终态删除样本。

  /** list 为最新任务列表；按实际字节增量更新速度，无返回值，不改变任务状态。 */
  function updateTransferSpeeds(list: LanFileTransfer[]): void {
    const now = performance.now(); // 统一本轮采样时间，避免系统时钟校准影响速度。
    const speeds: Record<string, number> = {}; // 仅保留本轮仍在传输的任务，防止残留旧速度。
    const activeIds = new Set<string>(); // 本轮有效采样编号，用于清理删除或停止的任务。
    for (const item of list) { // item 为服务端提供的真实传输进度。
      if (item.status !== 'transferring') { // 暂停、离线及终态不沿用旧样本。
        continue; // 恢复后重新建立基线。
      }
      activeIds.add(item.id); // 登记当前有效任务。
      const previous = speedSamples.get(item.id); // 读取上次字节数和时间。
      speeds[item.id] = previous && now > previous.time && item.transferredBytes >= previous.bytes // 仅在时间前进且进度未回退时计算。
        ? Math.round((item.transferredBytes - previous.bytes) * 1000 / (now - previous.time)) // 字节增量除以毫秒差后转为字节/秒。
        : 0; // 首次或重试进度回退时显示零，绝不把历史字节当成瞬时速度。
      speedSamples.set(item.id, { bytes: item.transferredBytes, time: now }); // 保存下一轮采样基线。
    }
    for (const id of speedSamples.keys()) { // id 为历史采样编号。
      if (!activeIds.has(id)) { // 不再传输的任务无需继续占用采样内存。
        speedSamples.delete(id); // 清除样本，恢复后不会跨暂停时长计算速度。
      }
    }
    transferSpeedMap.value = speeds; // 同步聊天卡片与文件中心的速度。
  }

  // 按 transferId 建立快速查找表，供聊天气泡实时读取状态与进度（E2E-04）。
  const transferMap = computed<Record<string, LanFileTransfer>>(() => {
    const map: Record<string, LanFileTransfer> = {}; // 构建映射表。
    for (const item of transferList.value) { // 遍历任务。
      map[item.id] = item; // 登记任务。
    }
    return map; // 返回字典。
  });

  // 待接收任务总数。
  const pendingAcceptCount = computed<number>(() => {
    return transferList.value.filter((item) => item.status === 'pending_accept').length; // 统计待接收项。
  });

  /**
   * 替换单条传输任务到内存列表。
   * @param updated 最新任务实体。
   */
  function upsertLocalTransfer(updated: LanFileTransfer): void {
    if (updated.status !== 'transferring') { // 手动暂停或结束时立即清除速度，不等待下一轮刷新。
      speedSamples.delete(updated.id); // 丢弃旧进度基线。
      delete transferSpeedMap.value[updated.id]; // 立即隐藏实时速度。
    }
    const exists = transferList.value.some((item) => item.id === updated.id); // 检查是否已有记录。
    if (exists) { // 更新原记录，不新建重复项。
      transferList.value = transferList.value.map((item) => (item.id === updated.id ? updated : item)); // 替换。
    } else { // 插入顶部。
      transferList.value = [updated, ...transferList.value]; // 追加。
    }
  }

  /**
   * 拉取全部文件传输任务。
   */
  async function refreshTransfers(): Promise<void> {
    transfersLoading.value = true; // 开启加载态。
    try { // 拉取列表。
      const list = await fetchLanTransfersApi(); // 读取本机真实任务队列。
      updateTransferSpeeds(list); // 用相邻轮次字节差计算实际速度。
      transferList.value = list; // 同步任务队列。
    } catch (err) { // 调试记录不打扰主工作区。
      console.error('加载文件传输列表失败:', err); // 打印日志。
    } finally { // 释放加载态。
      transfersLoading.value = false; // 关闭加载。
    }
  }

  /**
   * 经用户确认后发送一个或多个文件，或发送一个文件夹任务（FILE-01 / FILE-02）。
   * @param paramsList 创建参数列表。
   * 每项 sourceToken 只能绑定一个任务，取消确认时释放。
   * @param skipConfirm 是否跳过确认弹窗（已在上层确认）。
   */
  async function createTransfersWithConfirm(
    paramsList: CreateLanTransferReqParams[], // 待发送任务参数列表。
    skipConfirm = false, // 是否跳过二次确认。
  ): Promise<LanFileTransfer[]> {
    if (paramsList.length === 0) { // 空列表忽略。
      return []; // 返回空。
    }
    if (paramsList.some((item) => !item.peerDeviceId && item.conversationId !== 'assistant:self')) { // item 为待确认任务，禁止向没有接收地址的群生成虚假记录。
      showMessage('请在私聊中选择接收人，或发送到文件传输助手', 'info'); // 提示可用范围。
      return []; // 不创建无源任务。
    }
    if (!skipConfirm) { // 发送前确认显示接收人、项目数、名称与总大小（FILE-01）。
      const totalBytes = paramsList.reduce((sum, item) => sum + item.totalBytes, 0); // 合计大小。
      const peerLabel = paramsList[0].peerName || '目标会话'; // 收件人名称。
      const previewNames = paramsList.map((item) => item.name + ' · ' + formatByteSize(item.totalBytes)).join('\n'); // 展示前 3 项名称。
      const confirmed = await showConfirm(
        `原文件在传输完成前请勿移动、删除或修改。\n确认向「${peerLabel}」发送 ${paramsList.length} 项（共 ${formatByteSize(totalBytes)}）吗？\n${previewNames}`,
      );
      if (!confirmed) { // 取消不产生任何任务（FILE-01）。
        await window.larkDesktop?.releaseSources(paramsList.map((item) => item.sourceToken || '')); // item 为本次确认授权，释放未使用令牌。
        return []; // 终止发送。
      }
    }
    const createdList: LanFileTransfer[] = []; // 收集成功创建的任务。
    for (const params of paramsList) { // 逐项创建独立任务记录。
      try { // 调用后端落库并生成聊天文件卡。
        const created = await createLanTransferApi(params); // 创建任务。
        upsertLocalTransfer(created); // 写入队列。
        createdList.push(created); // 收集结果。
      } catch (err) { // 单项失败提示原因。
        showMessage(err instanceof Error ? err.message : `发送 ${params.name} 失败`, 'error'); // 展示错误。
      }
    }
    if (createdList.length > 0) { // 通知消息模块刷新文件卡片。
      onAfterTransferCreated?.(paramsList[0].conversationId); // 触发聊天流刷新。
      showMessage(`已发起 ${createdList.length} 项文件传输`, 'success'); // 成功提示。
    }
    return createdList; // 返回新建任务集合。
  }

  /**
   * 接收待接收任务（使用默认保存目录 FILE-03）。
   * @param transferId 任务编号。
   */
  async function acceptTransfer(transferId: string): Promise<void> {
    try { // 执行接收。
      const updated = await applyLanTransferActionApi(transferId, 'accept'); // 默认保存路径接收。
      upsertLocalTransfer(updated); // 同步队列与聊天文件卡。
      showMessage(`开始接收：${updated.name}`, 'success'); // 提示。
    } catch (err) { // 异常处理。
      showMessage(err instanceof Error ? err.message : '接收文件失败', 'error'); // 提示错误。
    }
  }

  /**
   * 另存为接收待接收任务（自定义路径优先于默认保存目录 FILE-03 / SET-03）。
   * @param transfer 目标任务对象。
   */
  async function saveAsTransfer(transfer: LanFileTransfer): Promise<void> {
    try { // 选取保存目录，沿用发送方的文件名。
      const folder = await chooseLocalFolderApi(); // 仅接受系统选择器返回的真实目录。
      if (!folder) return; // 取消时保持待接收。
      const trimmed = folder.replace(/[\\/]$/, '') + '/' + transfer.name; // 服务端按本机路径规则处理分隔符。
      const updated = await applyLanTransferActionApi(transfer.id, 'accept', { savePath: trimmed }); // 应用另存为路径。
      upsertLocalTransfer(updated); // 同步状态。
      showMessage(`已按指定路径开始接收：${updated.savePath}`, 'success'); // 成功提示。
    } catch (err) { // 异常处理。
      showMessage(err instanceof Error ? err.message : '另存为失败', 'error'); // 提示错误。
    }
  }

  /**
   * 执行单条任务的通用状态动作（拒绝/暂停/继续/取消/重试/收藏 FILE-04 ~ FILE-08）。
   * @param transferId 任务编号。
   * @param action 状态机动作。
   */
  async function runTransferAction(
    transferId: string, // 任务 ID。
    action: 'reject' | 'pause' | 'resume' | 'cancel' | 'retry' | 'toggle_favorite', // 动作名称。
  ): Promise<void> {
    try { // 提交动作。
      const updated = await applyLanTransferActionApi(transferId, action); // 状态跃迁。
      upsertLocalTransfer(updated); // 实时同步队列与聊天文件卡。
    } catch (err) { // 异常处理。
      showMessage(err instanceof Error ? err.message : '更新传输状态失败', 'error'); // 提示原因。
    }
  }

  /**
   * 批量接收全部待接收任务（FILE-04）。
   */
  async function acceptAllPending(): Promise<void> {
    try { // 执行批量接收。
      const res = await acceptAllLanTransfersApi(); // 仅处理 pending_accept。
      transferList.value = res.transfers; // 更新全量列表。
      showMessage(res.acceptedCount > 0 ? `已批量接收 ${res.acceptedCount} 项文件` : '当前没有待接收文件', 'success'); // 提示结果。
    } catch (err) { // 异常处理。
      showMessage(err instanceof Error ? err.message : '批量接收失败', 'error'); // 提示错误。
    }
  }


  return {
    transferList, // 全量任务列表。
    transferMap, // 按 ID 查找表（聊天卡共享）。
    transferSpeedMap, // 按任务编号共享的实际字节/秒速率。
    transfersLoading, // 加载态。
    pendingAcceptCount, // 待接收数。
    refreshTransfers, // 拉取列表。
    /** conversation 为固定会话，items 为授权摘要，confirmed 表示已通过文件预览确认；返回创建任务，未确认入口仍使用通用确认。 */
    sendAuthorizedItems(conversation: LanConversation, items: DesktopAuthorizedItem[], confirmed = false): Promise<LanFileTransfer[]> {
      const paramsList = items.map((item): CreateLanTransferReqParams => ({ // item 为无路径授权摘要。
        conversationId: conversation.id, // 固定收件会话。
        peerDeviceId: conversation.peerDeviceId, // 本机记录的设备编号。
        sourceToken: item.sourceToken, // 服务端只信任令牌关联的元数据。
        name: item.name, // 仅用于确认展示。
        totalBytes: item.totalBytes, // 仅用于确认展示。
        isFolder: item.isFolder, // 区分文件夹展示。
        peerName: conversation.title, // 确认时显示接收人。
      }));
      return createTransfersWithConfirm(paramsList, confirmed); // 复用任务创建，文件预览已确认时不再重复弹窗。
    },
    createTransfersWithConfirm, // 确认后发送文件或文件夹。
    acceptTransfer, // 默认接收。
    saveAsTransfer, // 另存为接收。
    runTransferAction, // 拒绝/暂停/继续/取消/重试/收藏。
    acceptAllPending, // 批量接收。
  };
}
