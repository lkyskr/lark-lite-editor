/**
 * 任务清单前端数据结构
 */
export interface TaskListItem { // 导出任务清单接口
  id: string; // 清单唯一标识
  name: string; // 清单名称
  color: string; // 十六进制色点值
  sortOrder: number; // 排序序号
  isDefault: boolean; // 是否为默认清单
  archived?: boolean; // 是否已归档
  createdAt: number; // 创建时间戳（毫秒）
  updatedAt: number; // 更新时间戳（毫秒）
} // 清单接口结束

/**
 * 提醒提前量预设标识联合类型
 */
export type TaskReminderPreset =
  | 'none' // 不提醒
  | 'at_due' // 截止时
  | '5m' // 提前 5 分钟
  | '15m' // 提前 15 分钟
  | '30m' // 提前 30 分钟
  | '1h' // 提前 1 小时
  | '2h' // 提前 2 小时
  | '1d' // 提前 1 天
  | '2d' // 提前 2 天
  | 'same_day_0900' // 全天任务：当天 09:00
  | 'prev_day_0900'; // 全天任务：前一天 09:00

/**
 * 任务提醒计划前端数据结构
 */
export interface TaskReminderItem { // 导出任务提醒计划接口
  taskId: string; // 关联任务 ID
  preset: TaskReminderPreset; // 提醒预设
  offsetMinutes: number; // 提前分钟数
  nextTriggerAt: number; // 下次触发时刻（UTC 毫秒）
  planVersion: number; // 计划版本号
  status: 'pending' | 'claimed' | 'sent' | 'cancelled' | 'read'; // 提醒状态
  claimedBy: string | null; // 领取者标识
  claimExpiresAt: number | null; // 租约过期时刻
  sentAt: number | null; // 系统发送时刻
  readAt: number | null; // 用户已读时刻
  updatedAt: number; // 更新时刻
} // 提醒计划接口结束

/**
 * 任务项前端数据结构
 */
export interface TaskItem { // 导出任务项接口
  id: string; // 任务唯一标识
  title: string; // 任务标题
  description?: string; // 任务详细说明（TASK-03 / TASK-05，兼容旧任务默认空串）
  assignee?: string; // 任务负责人（TASK-01 / TASK-03，空串按本人计算）
  listId: string; // 所属清单 ID
  isAllDay: boolean; // 是否为全天任务
  startAt: number | null; // 具体开始时刻（UTC 毫秒）
  dueAt: number | null; // 具体截止时刻（UTC 毫秒）
  startDate: string | null; // 全天开始日期（YYYY-MM-DD）
  dueDate: string | null; // 全天截止日期（YYYY-MM-DD）
  completedAt: number | null; // 完成时间戳（null 表示未完成）
  sourceDocId: string | null; // 来源文档 ID
  createdAt: number; // 创建时间戳
  updatedAt: number; // 更新时间戳
  reminder: TaskReminderItem | null; // 关联提醒计划
} // 任务项接口结束

/**
 * 服务端原子领取返回的到期提醒载荷
 */
export interface ClaimedTaskReminderItem { // 导出已领取提醒载荷接口
  taskId: string; // 任务 ID
  planVersion: number; // 计划版本
  taskTitle: string; // 任务标题
  listId: string; // 清单 ID
  isAllDay: boolean; // 是否全天
  dueAt: number | null; // 具体截止时刻
  dueDate: string | null; // 全天截止日期
  preset: TaskReminderPreset; // 提醒预设
  nextTriggerAt: number; // 计划触发时刻
  claimedBy: string; // 领取客户端标识
} // 已领取提醒载荷结束

/**
 * 创建或更新任务时的表单提交载荷
 */
export interface TaskSavePayload { // 导出任务提交载荷接口
  title?: string; // 标题
  description?: string; // 任务详细说明（TASK-03）
  assignee?: string; // 任务负责人（TASK-03）
  listId?: string; // 所属清单 ID
  isAllDay?: boolean; // 是否全天
  startAt?: number | null; // 具体开始时刻
  dueAt?: number | null; // 具体截止时刻
  startDate?: string | null; // 全天开始日期
  dueDate?: string | null; // 全天截止日期
  completed?: boolean; // 是否完成
  sourceDocId?: string | null; // 来源文档 ID
  reminderPreset?: TaskReminderPreset; // 提醒预设
  reminderTriggerAt?: number | null; // 本地时区换算后的触发 UTC 毫秒
} // 提交载荷结束

/**
 * 侧栏导航范围标识（全部任务 / 我负责的 / 快捷范围 / 清单 ID TASK-01）
 */
export type TaskScopeKey = 'all' | 'mine' | 'today' | 'overdue' | 'completed' | `list:${string}`; // 导出侧栏范围联合类型

/**
 * 列表页状态筛选枚举
 */
export type TaskStatusFilter = 'all' | 'completed' | 'open' | 'overdue'; // 导出状态筛选联合类型

/**
 * 列表页分组模式枚举
 */
export type TaskGroupMode = 'due' | 'list' | 'none'; // 导出分组模式联合类型

/**
 * 任务模块内部页签枚举（首期仅包含列表与仪表盘）
 */
export type TaskSubTab = 'list' | 'dashboard'; // 导出任务子页签联合类型

/**
 * 提醒中心记录项结构（保留本次会话收到的提醒供查看与处理）
 */
export interface ReminderInboxItem { // 导出提醒中心记录接口
  key: string; // 唯一键（taskId:planVersion）
  taskId: string; // 任务 ID
  planVersion: number; // 计划版本
  taskTitle: string; // 任务标题
  isAllDay: boolean; // 是否全天
  dueAt: number | null; // 具体截止时刻
  dueDate: string | null; // 全天截止日期
  triggeredAt: number; // 实际触发时刻
  read: boolean; // 用户是否已读
} // 提醒中心记录接口结束

/**
 * 派发到操作系统通知中心的统一通知载荷结构
 */
export interface SystemNotificationPayload { // 导出系统通知统一载荷接口
  title: string; // 系统通知主标题
  body: string; // 系统通知正文说明
  tag: string; // 浏览器 Notification 去重标识
  taskId?: string; // 可选关联任务 ID（点击通知后定位任务）
  planVersion?: number; // 可选关联提醒计划版本号（点击通知后同步已读）
} // 系统通知载荷接口结束
