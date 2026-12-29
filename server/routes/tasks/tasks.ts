/** 任务与清单的 HTTP 请求与响应映射。 */
import { Router, type Request, type Response } from 'express'; // 使用独立路由，保留现有完整路径。
import { log } from '../../logger'; // 统一记录脱敏异常。
import {
  createTask, // 新建任务
  createTaskList, // 新建任务清单
  deleteTask, // 删除任务
  deleteTaskList, // 删除非默认清单并迁移任务
  listTaskLists, // 查询任务清单列表
  listTasks, // 查询任务列表（含提醒计划）
  updateTask, // 更新任务及提醒计划
  updateTaskList, // 更新任务清单
  type TaskMutationInput, // 任务写入入参类型
} from '../../services/tasks/tasks'; // 任务与清单所需的业务接口。

export const tasksRouter = Router(); // 由服务入口统一挂载。

/**
 * 获取全部任务清单接口
 */
tasksRouter.get('/api/task-lists', (_req: Request, res: Response) => { // 注册查询任务清单路由
  try { // 捕获异常
    res.json({ lists: listTaskLists() }); // 返回排序后的清单列表
  } catch (err) { // 异常处理
    log('error', '读取任务清单失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: '读取任务清单失败' }); // 返回 500
  } // 捕获结束
}); // 清单列表路由结束

/**
 * 新建任务清单接口
 */
tasksRouter.post('/api/task-lists', (req: Request, res: Response) => { // 注册新建任务清单路由
  try { // 捕获异常
    const body = (req.body ?? {}) as { name?: string; color?: string }; // 读取名称与颜色
    const list = createTaskList({ name: String(body.name ?? ''), color: body.color }); // 写入 SQLite
    res.status(201).json({ list }); // 返回新建清单
  } catch (err) { // 异常处理
    log('error', '新建任务清单失败', err); // 仅记录固定操作和错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '新建任务清单失败' }); // 返回校验错误
  } // 捕获结束
}); // 新建清单路由结束

/**
 * 更新任务清单名称、颜色或排序接口
 */
tasksRouter.put('/api/task-lists/:id', (req: Request, res: Response) => { // 注册更新任务清单路由
  try { // 捕获异常
    const id = String(req.params.id); // 读取清单 ID
    const body = (req.body ?? {}) as { name?: string; color?: string; sortOrder?: number; archived?: boolean }; // 读取补丁字段
    const list = updateTaskList(id, body); // 执行更新
    if (!list) { // 未找到返回 404
      res.status(404).json({ error: '任务清单不存在' }); // 返回 404
      return; // 终止处理
    } // 判空结束
    res.json({ list }); // 返回更新后的清单
  } catch (err) { // 异常处理
    log('error', '更新任务清单失败', err); // 仅记录固定操作和错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '更新任务清单失败' }); // 返回错误
  } // 捕获结束
}); // 更新清单路由结束

/**
 * 删除非默认任务清单并将名下任务迁移至默认清单接口
 */
tasksRouter.delete('/api/task-lists/:id', (req: Request, res: Response) => { // 注册删除任务清单路由
  try { // 捕获异常
    const id = String(req.params.id); // 读取清单 ID
    const result = deleteTaskList(id); // 事务迁移并删除
    res.json({ ok: true, ...result, lists: listTaskLists(), tasks: listTasks() }); // 返回迁移摘要与最新数据
  } catch (err) { // 异常处理
    log('error', '删除任务清单失败', err); // 仅记录固定操作和错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '删除任务清单失败' }); // 返回错误
  } // 捕获结束
}); // 删除清单路由结束

/**
 * 获取全部任务及提醒计划接口
 */
tasksRouter.get('/api/tasks', (_req: Request, res: Response) => { // 注册任务列表路由
  try { // 捕获异常
    res.json({ tasks: listTasks(), lists: listTaskLists() }); // 一次返回任务与清单数据
  } catch (err) { // 异常处理
    log('error', '读取任务列表失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: '读取任务列表失败' }); // 返回 500
  } // 捕获结束
}); // 任务列表路由结束

/**
 * 新建任务接口
 */
tasksRouter.post('/api/tasks', (req: Request, res: Response) => { // 注册新建任务路由
  try { // 捕获异常
    const body = (req.body ?? {}) as TaskMutationInput; // 解析任务入参
    const task = createTask(body); // 事务创建任务与提醒计划
    res.status(201).json({ task }); // 返回新建任务
  } catch (err) { // 异常处理
    log('error', '新建任务失败', err); // 仅记录固定操作和错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '新建任务失败' }); // 返回参数错误
  } // 捕获结束
}); // 新建任务路由结束

/**
 * 更新任务及提醒计划接口
 */
tasksRouter.put('/api/tasks/:id', (req: Request, res: Response) => { // 注册更新任务路由
  try { // 捕获异常
    const id = String(req.params.id); // 任务 ID
    const body = (req.body ?? {}) as TaskMutationInput; // 解析更新字段
    const task = updateTask(id, body); // 事务更新任务与提醒计划
    if (!task) { // 任务不存在返回 404
      res.status(404).json({ error: '任务不存在' }); // 返回 404
      return; // 终止处理
    } // 判空结束
    res.json({ task }); // 返回更新后的任务
  } catch (err) { // 异常处理
    log('error', '更新任务失败', err); // 仅记录固定操作和错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '更新任务失败' }); // 返回校验错误
  } // 捕获结束
}); // 更新任务路由结束

/**
 * 删除任务并取消关联提醒计划接口
 */
tasksRouter.delete('/api/tasks/:id', (req: Request, res: Response) => { // 注册删除任务路由
  try { // 捕获异常
    const id = String(req.params.id); // 任务 ID
    const removed = deleteTask(id); // 事务删除
    if (!removed) { // 不存在返回 404
      res.status(404).json({ error: '任务不存在' }); // 返回 404
      return; // 终止处理
    } // 判空结束
    res.json({ ok: true, id }); // 返回删除成功
  } catch (err) { // 异常处理
    log('error', '删除任务失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: '删除任务失败' }); // 返回 500
  } // 捕获结束
}); // 删除任务路由结束
