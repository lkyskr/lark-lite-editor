/** 任务提醒的 HTTP 请求与响应映射。 */
import { Router, type Request, type Response } from 'express'; // 使用独立路由，保留现有完整路径。
import { log } from '../../logger'; // 统一记录脱敏异常。
import {
  ackTaskReminderSent, // 确认任务提醒已发送
  claimDueTaskReminders, // 服务端原子领取到期提醒
  markTaskReminderRead, // 标记提醒用户已读
  releaseTaskReminderClaim, // 发送失败释放提醒租约
  snoozeTaskReminder, // 10 分钟后稍后提醒
} from '../../services/tasks/tasks'; // 任务提醒所需的业务接口。

export const remindersRouter = Router(); // 由服务入口统一挂载。

/**
 * 稍后提醒接口（默认 10 分钟后再提醒，仅移动通知时刻不改截止时间）
 */
remindersRouter.post('/api/tasks/:id/snooze', (req: Request, res: Response) => { // 注册稍后提醒路由
  try { // 捕获异常
    const id = String(req.params.id); // 任务 ID
    const minutes = Number((req.body as { minutes?: number } | undefined)?.minutes ?? 10); // 读取延迟分钟数
    const task = snoozeTaskReminder(id, { minutes }); // 更新提醒计划
    if (!task) { // 任务不存在返回 404
      res.status(404).json({ error: '任务不存在' }); // 返回 404
      return; // 终止处理
    } // 判空结束
    res.json({ task }); // 返回最新任务
  } catch (err) { // 异常处理
    log('error', '设置稍后提醒失败', err); // 仅记录固定操作和错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '设置稍后提醒失败' }); // 返回错误
  } // 捕获结束
}); // 稍后提醒路由结束

/**
 * 原子领取当前已到点的任务提醒接口（避免多标签并发重复发送）
 */
remindersRouter.post('/api/tasks/reminders/claim', (req: Request, res: Response) => { // 注册原子领取路由
  try { // 捕获异常
    const body = (req.body ?? {}) as { clientId?: string; leaseMs?: number }; // 读取客户端标识与租约
    const items = claimDueTaskReminders({ clientId: String(body.clientId ?? ''), leaseMs: body.leaseMs }); // 原子领取
    res.json({ items }); // 返回本次领取到的提醒数组
  } catch (err) { // 异常处理
    log('error', '领取任务提醒失败', err); // 仅记录固定操作和错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '领取任务提醒失败' }); // 返回错误
  } // 捕获结束
}); // 原子领取路由结束

/**
 * 确认已领取的提醒送达成功接口（不自动标记用户已读）
 */
remindersRouter.post('/api/tasks/reminders/ack', (req: Request, res: Response) => { // 注册确认发送路由
  try { // 捕获异常
    const body = (req.body ?? {}) as { taskId?: string; planVersion?: number; clientId?: string }; // 读取标识参数
    const ok = ackTaskReminderSent({ // 写入 sent_at
      taskId: String(body.taskId ?? ''), // 任务 ID
      planVersion: Number(body.planVersion ?? 0), // 计划版本
      clientId: String(body.clientId ?? ''), // 客户端标识
    }); // 调用结束
    res.json({ ok }); // 返回结果
  } catch (err) { // 异常处理
    log('error', '确认提醒发送失败', err); // 仅记录固定操作和错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '确认提醒发送失败' }); // 返回错误
  } // 捕获结束
}); // 确认发送路由结束

/**
 * 提醒发送失败释放租约接口（允许重试）
 */
remindersRouter.post('/api/tasks/reminders/release', (req: Request, res: Response) => { // 注册释放领取路由
  try { // 捕获异常
    const body = (req.body ?? {}) as { taskId?: string; planVersion?: number; clientId?: string }; // 读取标识参数
    const ok = releaseTaskReminderClaim({ // 释放租约
      taskId: String(body.taskId ?? ''), // 任务 ID
      planVersion: Number(body.planVersion ?? 0), // 计划版本
      clientId: String(body.clientId ?? ''), // 客户端标识
    }); // 调用结束
    res.json({ ok }); // 返回结果
  } catch (err) { // 异常处理
    log('error', '释放提醒租约失败', err); // 仅记录固定操作和错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '释放提醒租约失败' }); // 返回错误
  } // 捕获结束
}); // 释放领取路由结束

/**
 * 标记任务提醒已读接口（用户点击查看或关闭提醒后调用）
 */
remindersRouter.post('/api/tasks/reminders/read', (req: Request, res: Response) => { // 注册标记已读路由
  try { // 捕获异常
    const body = (req.body ?? {}) as { taskId?: string; planVersion?: number }; // 读取任务与版本
    const ok = markTaskReminderRead({ // 写入已读时间
      taskId: String(body.taskId ?? ''), // 任务 ID
      planVersion: Number(body.planVersion ?? 0), // 计划版本
    }); // 调用结束
    res.json({ ok }); // 返回结果
  } catch (err) { // 异常处理
    log('error', '标记提醒已读失败', err); // 仅记录固定操作和错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '标记提醒已读失败' }); // 返回错误
  } // 捕获结束
}); // 标记已读路由结束
