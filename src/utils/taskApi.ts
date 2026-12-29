import { request, readJson } from '../api/client'; // 共享 JSON 传输、错误解析与取消处理。
import type {
  ClaimedTaskReminderItem, // 已领取提醒载荷类型
  TaskItem, // 任务类型
  TaskListItem, // 清单类型
  TaskSavePayload, // 任务写入载荷类型
} from '../types/task'; // 引入任务前端类型

/**
 * 拉取全部任务与任务清单列表
 */
export async function fetchTasksBundleApi(): Promise<{ tasks: TaskItem[]; lists: TaskListItem[] }> { // 导出任务与清单拉取函数
  const res = await request('/api/tasks'); // 发起 GET 请求
  return (await readJson(res, '读取任务数据失败')) as { tasks: TaskItem[]; lists: TaskListItem[] }; // 解析返回数据
} // 拉取函数结束

/**
 * 新建任务清单
 */
export async function createTaskListApi(input: { name: string; color?: string }): Promise<TaskListItem> { // 导出新建清单函数
  const res = await request('/api/task-lists', { // 发起 POST 请求
    method: 'POST', // 请求方法
    body: JSON.stringify(input), // 序列化参数
  }); // 请求结束
  const data = (await readJson(res, '新建任务清单失败')) as { list: TaskListItem }; // 解析响应
  return data.list; // 返回新建清单
} // 新建清单结束

/**
 * 更新任务清单名称、颜色或排序
 */
export async function updateTaskListApi(
  id: string, // 清单 ID
  patch: Partial<Pick<TaskListItem, 'name' | 'color' | 'sortOrder' | 'archived'>>, // 补丁字段
): Promise<TaskListItem> { // 导出更新清单函数
  const res = await request(`/api/task-lists/${encodeURIComponent(id)}`, { // 发起 PUT 请求
    method: 'PUT', // 请求方法
    body: JSON.stringify(patch), // 序列化补丁
  }); // 请求结束
  const data = (await readJson(res, '更新任务清单失败')) as { list: TaskListItem }; // 解析响应
  return data.list; // 返回最新清单
} // 更新清单结束

/**
 * 删除非默认任务清单并迁移名下任务至默认清单
 */
export async function deleteTaskListApi(
  id: string, // 目标清单 ID
): Promise<{ movedCount: number; fallbackListId: string; lists: TaskListItem[]; tasks: TaskItem[] }> { // 导出删除清单函数
  const res = await request(`/api/task-lists/${encodeURIComponent(id)}`, { method: 'DELETE' }); // 发起 DELETE 请求
  return (await readJson(res, '删除任务清单失败')) as { movedCount: number; fallbackListId: string; lists: TaskListItem[]; tasks: TaskItem[] }; // 返回最新数据
} // 删除清单结束

/**
 * 新建任务
 */
export async function createTaskApi(payload: TaskSavePayload): Promise<TaskItem> { // 导出新建任务函数
  const res = await request('/api/tasks', { // 发起 POST 请求
    method: 'POST', // 请求方法
    body: JSON.stringify(payload), // 序列化任务载荷
  }); // 请求结束
  const data = (await readJson(res, '新建任务失败')) as { task: TaskItem }; // 解析响应
  return data.task; // 返回新建任务
} // 新建任务结束

/**
 * 更新指定任务及提醒计划
 */
export async function updateTaskApi(id: string, payload: TaskSavePayload): Promise<TaskItem> { // 导出更新任务函数
  const res = await request(`/api/tasks/${encodeURIComponent(id)}`, { // 发起 PUT 请求
    method: 'PUT', // 请求方法
    body: JSON.stringify(payload), // 序列化更新载荷
  }); // 请求结束
  const data = (await readJson(res, '更新任务失败')) as { task: TaskItem }; // 解析响应
  return data.task; // 返回最新任务
} // 更新任务结束

/**
 * 删除指定任务
 */
export async function deleteTaskApi(id: string): Promise<void> { // 导出删除任务函数
  const res = await request(`/api/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' }); // 发起 DELETE 请求
  await readJson(res, '删除任务失败'); // 删除成功后无需返回载荷。
} // 删除任务结束

/**
 * 稍后提醒（默认 10 分钟后再次通知，不改截止时间）
 */
export async function snoozeTaskApi(id: string, minutes = 10): Promise<TaskItem> { // 导出稍后提醒函数
  const res = await request(`/api/tasks/${encodeURIComponent(id)}/snooze`, { // 发起 POST 请求
    method: 'POST', // 请求方法
    body: JSON.stringify({ minutes }), // 传递延迟分钟数
  }); // 请求结束
  const data = (await readJson(res, '设置稍后提醒失败')) as { task: TaskItem }; // 解析响应
  return data.task; // 返回最新任务
} // 稍后提醒结束

/**
 * 原子领取当前到点的未完成任务提醒
 */
export async function claimTaskRemindersApi(clientId: string, leaseMs = 30_000): Promise<ClaimedTaskReminderItem[]> { // 导出领取提醒函数
  const res = await request('/api/tasks/reminders/claim', { // 发起 POST 请求
    method: 'POST', // 请求方法
    body: JSON.stringify({ clientId, leaseMs }), // 传入客户端标识与租约时长
  }); // 请求结束
  const data = (await readJson(res, '领取任务提醒失败')) as { items?: ClaimedTaskReminderItem[] }; // 解析载荷
  return data.items ?? []; // 返回领取数组
} // 领取提醒结束

/**
 * 确认已领取的提醒发送成功
 */
export async function ackTaskReminderApi(taskId: string, planVersion: number, clientId: string): Promise<void> { // 导出确认发送函数
  const response = await request('/api/tasks/reminders/ack', { // 发起 POST 请求
    method: 'POST', // 请求方法
    body: JSON.stringify({ taskId, planVersion, clientId }), // 传入任务、版本与客户端标识
  }); // 请求结束
  await readJson(response, '更新提醒状态失败'); // 不将 HTTP 失败当作成功确认。
} // 确认发送结束

/**
 * 发送失败时释放提醒领取租约
 */
export async function releaseTaskReminderApi(taskId: string, planVersion: number, clientId: string): Promise<void> { // 导出释放租约函数
  const response = await request('/api/tasks/reminders/release', { // 发起 POST 请求
    method: 'POST', // 请求方法
    body: JSON.stringify({ taskId, planVersion, clientId }), // 传入标识
  }); // 请求结束
  await readJson(response, '更新提醒状态失败'); // 不将 HTTP 失败当作成功确认。
} // 释放租约结束

/**
 * 标记指定任务提醒已被用户阅读或处理
 */
export async function markTaskReminderReadApi(taskId: string, planVersion: number): Promise<void> { // 导出标记已读函数
  const response = await request('/api/tasks/reminders/read', { // 发起 POST 请求
    method: 'POST', // 请求方法
    body: JSON.stringify({ taskId, planVersion }), // 传入任务与版本
  }); // 请求结束
  await readJson(response, '更新提醒状态失败'); // 不将 HTTP 失败当作成功确认。
} // 标记已读结束
