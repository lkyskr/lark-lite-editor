/** 备份与恢复的 HTTP 请求与响应映射。 */
import { Router, type Request, type Response } from 'express'; // 使用独立路由，保留现有完整路径。
import { log } from '../../logger'; // 统一记录脱敏异常。
import {
  listDocuments, // 查询未删除文档列表
} from '../../db'; // 备份与恢复所需的业务接口。
import {
  createConsistentBackup, // 一键 WAL 一致性完整备份（B02）
  inspectBackup, // 恢复前校验备份（B03）
  listBackups, // 查询本地备份列表
  restoreFromBackup, // 自动备份当前库并安全恢复（B03）
} from '../../services/storage/backup'; // 备份与恢复所需的业务接口。
import { scheduleStatus } from '../../services/storage/backupSchedule'; // 每次查询读取调度器最新状态。
export const backupsRouter = Router(); // 由服务入口统一挂载。

/**
 * 获取本地备份列表接口（B02 / B03）
 */
backupsRouter.get('/api/backups', (_req: Request, res: Response) => { // 注册备份列表路由
  try { // 捕获异常
    const backups = listBackups(); // 读取并校验本地备份列表
    res.json({ backups, scheduleStatus }); // 同时返回备份清单和最近的自动任务状态。
  } catch (err) { // 异常处理
    log('error', '读取备份列表失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: '读取备份列表失败' }); // 返回 500
  } // 捕获结束
}); // 备份列表路由结束

/**
 * 一键创建 WAL 一致性完整备份（数据库快照 + 图片 + 清单 B02）接口
 */
backupsRouter.post('/api/backups', (_req: Request, res: Response) => { // 注册创建备份路由
  try { // 捕获异常
    const manifest = createConsistentBackup({ prefix: 'manual' }); // 执行一致性热备份
    log('info', '手动备份成功'); // 不写入清单或图片路径。
    res.status(201).json({ manifest }); // 返回备份清单
  } catch (err) { // 异常处理
    log('error', '创建备份失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: err instanceof Error ? err.message : '创建备份失败' }); // 返回错误
  } // 捕获结束
}); // 创建备份路由结束

/**
 * 恢复前校验指定备份完整性、文档数与缺失图片接口（B03）
 */
backupsRouter.get('/api/backups/:id/inspect', (req: Request, res: Response) => { // 注册备份校验路由
  try { // 捕获异常
    const backupId = String(req.params.id); // 读取备份标识
    const result = inspectBackup(backupId); // 执行只读校验
    res.json(result); // 返回校验详情
  } catch (err) { // 异常处理
    log('error', '校验备份失败', err); // 仅记录操作与安全错误分类。
    res.status(400).json({ valid: false, error: err instanceof Error ? err.message : '校验备份失败' }); // 返回 400
  } // 捕获结束
}); // 校验路由结束

/**
 * 执行备份恢复（校验通过后先自动备份当前库，再替换恢复 B03）接口
 */
backupsRouter.post('/api/backups/:id/restore', async (req: Request, res: Response) => { // 注册恢复路由
  try { // 捕获异常
    const backupId = String(req.params.id); // 读取备份标识
    const result = await restoreFromBackup(backupId); // 执行安全恢复
    log('info', '恢复备份成功'); // 表示恢复后完整性校验通过。
    res.json({ ok: true, ...result, docs: listDocuments() }); // 返回恢复摘要与最新文档列表
  } catch (err) { // 异常处理（含损坏备份拒绝）
    log('error', '恢复备份失败', err); // 仅记录操作与安全错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '恢复备份失败' }); // 返回 400 与原因
  } // 捕获结束
}); // 恢复路由结束
