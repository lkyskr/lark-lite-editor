/** 文件传输运行期通知；避免状态机依赖网络层，数据库恢复前可等待全部资源退出。 */
import { EventEmitter } from 'node:events'; // 状态改变后通知所属引擎。
export const transferEvents = new EventEmitter(); // 进程内唯一的状态通知源，不传递原文件路径。
export const FILE_PROTOCOL = 2; // 新文件拉流协议；与 UDP 发现版本相互独立。
/** 无参数；通知引擎重新检查任务并中断失效流，无返回值。 */
export function notifyTransfers(): void {
  transferEvents.emit('changed'); // 同步触发失效流检查，调度过程由引擎防重入。
}
