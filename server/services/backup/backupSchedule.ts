/** 管理进程级定时备份策略和最近一次结果，定时器由启动入口释放。 */
import { createScheduledBackup, resolveBackupRoot } from './backup'; // 复用一致性备份和轮换策略。
import { log } from '../../logger'; // 只输出脱敏后的执行结果。

const minutes = Number(process.env.LARK_BACKUP_MINUTES ?? 0); // 定时备份间隔，单位分钟，零表示不启动。
const keep = Number(process.env.LARK_BACKUP_KEEP ?? 7); // 每个资料库保留的有效定时副本数量。
export let scheduleStatus = '定时备份未启用'; // 当前进程最近一次运行结果，随备份列表返回。

/** 无参执行一次定时备份，更新状态并记录失败，不向外抛出异常，不返回值。 */
function runBackup(): void {
  const policy = `每 ${minutes} 分钟，保留 ${keep} 份，目录 ${resolveBackupRoot()}`; // 方便用户核对实际配置。
  try { // 定时任务失败不应中断编辑服务。
    const snapshot = createScheduledBackup(keep); // 同步执行，成功后才轮换旧副本。
    log('info', '定时备份成功'); // 标记本次轮换完成。
    scheduleStatus = `定时备份成功（${new Date(snapshot.createdAt).toLocaleString('zh-CN')}）。${policy}`; // 使用本地时间显示最近成功记录。
  } catch (error) { // error 可能来自文件系统、SQLite 或快照校验。
    const message = error instanceof Error ? error.message : String(error); // 提取错误信息供界面和日志使用。
    const reason = /ENOSPC|SQLITE_FULL|disk is full|disk full/i.test(message) ? '磁盘空间不足，请释放空间' : message; // 统一常见磁盘不足错误。
    scheduleStatus = `定时备份失败，${reason}。下个周期重试。${policy}`; // 不掩盖失败，也不停止下一轮。
    log('error', '定时备份失败', error); // 不输出带目录和原始异常的界面提示。
  }
}

/** 监听成功后调用一次，返回可清理的定时器。禁用或配置错误时返回空值。 */
export function startBackupSchedule(): ReturnType<typeof setInterval> | undefined {
  if (minutes === 0) return; // 默认不创建任何自动副本。
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 35791 || !Number.isSafeInteger(keep) || keep < 1) { // 防止计时器超出 32 位毫秒上限后高频触发。
    scheduleStatus = '定时备份未启动，请将 LARK_BACKUP_MINUTES 设为 1–35791 的整数，LARK_BACKUP_KEEP 设为正整数'; // 指明错误配置。
    log('warn', '定时备份间隔或保留数量无效'); // 禁用调度，编辑服务继续运行。
    return; // 不注册异常周期。
  }
  runBackup(); // 服务启动后立即执行，避免短时间使用始终没有副本。
  return setInterval(runBackup, minutes * 60_000); // 将分钟转换为毫秒，随服务定期运行。
}
