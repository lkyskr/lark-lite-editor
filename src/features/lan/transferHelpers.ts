/** 局域网文件传输状态展示与语义配色辅助工具（供消息文件卡与文件中心复用）。 */
import type { LanFileTransfer, LanTransferStatus } from '@/types/lan'; // 引入传输任务与状态类型。
import { showMessage } from '@/utils/ui/message'; // 两处打开目录入口共用失败提示。

/** id 为已完成传输编号；调用受限桌面桥定位文件，无返回值，异常显示提示，不执行文件。 */
export async function openTransferDirectory(id: string): Promise<void> {
  try { // 宿主检查真实任务和磁盘文件，界面不传路径。
    if (!window.larkDesktop) { // 普通网页没有系统文件管理器能力。
      showMessage('请在桌面客户端中打开目录', 'info'); // 明确说明需要桌面宿主。
      return; // 不显示假成功。
    }
    const opened = await window.larkDesktop.revealTransfer(id); // 请求系统资源管理器定位文件。
    if (!opened) { // 任务无效或文件已移动、删除。
      showMessage('文件不存在或已移动，无法打开目录', 'error'); // 提示真实失败原因。
    }
  } catch { // IPC 或系统定位异常不影响聊天。
    showMessage('打开目录失败，请检查文件是否存在', 'error'); // 使用统一错误提示。
  }
}

/** 传输状态语义配色枚举。 */
export type TransferStatusTone = 'info' | 'warning' | 'success' | 'danger' | 'muted'; // 品牌蓝 / 琥珀 / 绿 / 红 / 中性灰。

/**
 * 判断发送端任务是否处于“已发送元信息、正等待接收方点击接收”阶段。
 * @param item 文件传输任务对象。
 * @returns 是否正在等待对方接收。
 */
export function isWaitingPeerAccept(item: LanFileTransfer): boolean {
  return item.direction === 'send' // 仅针对发出任务。
    && item.status === 'transferring' // 队列已就绪且允许投递。
    && item.transferredBytes === 0 // 尚未收到对方首片字节确认。
    && item.conversationId !== 'assistant:self'; // 排除本机文件传输助手。
}

/**
 * 将文件传输任务格式化为面向用户的清晰中文状态文案。
 * @param item 文件传输任务对象。
 * @returns 中文状态文本。
 */
export function formatTransferStatusLabel(item: LanFileTransfer): string {
  if (isWaitingPeerAccept(item)) { // 区分“等待对方同意”与“正在推送字节”，避免 0% 误解为卡死。
    return '等待对方接收'; // 明确告知下一步需对方点击接收。
  }
  const map: Record<LanTransferStatus, string> = { // 其余状态标准中文映射。
    pending_accept: '待接收', // 接收端待确认。
    transferring: '传输中', // 正在真实收发分片。
    paused: '已暂停', // 用户手动暂停。
    failed: '传输失败', // 校验或网络中断失败。
    waiting_online: '等待上线', // 对端离线自动冻结。
    cancelled: '已取消', // 本端或对端取消。
    rejected: '已拒绝', // 接收方明确拒收。
    completed: '已完成', // 已校验并落盘完成。
  };
  return map[item.status]; // 返回对应中文标签。
}

/**
 * 计算传输状态对应的界面语义配色。
 * @param item 文件传输任务对象。
 * @returns 语义配色标识。
 */
export function getTransferStatusTone(item: LanFileTransfer): TransferStatusTone {
  if (isWaitingPeerAccept(item)) { // 等待对方操作归入温和提示色。
    return 'warning'; // 琥珀色。
  }
  switch (item.status) { // 按终态与过程态分色。
    case 'completed':
      return 'success'; // 绿色完成态。
    case 'transferring':
      return 'info'; // 品牌蓝传输态。
    case 'pending_accept':
    case 'waiting_online':
    case 'paused':
      return 'warning'; // 琥珀等待/暂停态。
    case 'failed':
    case 'rejected':
      return 'danger'; // 红色失败/拒收态。
    case 'cancelled':
      return 'muted'; // 中性灰取消态。
  }
}
