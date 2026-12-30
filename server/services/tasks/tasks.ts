import type { DatabaseSync } from 'node:sqlite'; // 引入原生 SQLite 连接类型
import { getDb, runInTransaction } from '../../db/connection'; // 直接依赖连接层，避免任务迁移反向加载数据库入口。

/**
 * 任务清单数据库记录模型
 */
export interface DbTaskList { // 导出任务清单接口
  id: string; // 清单全局唯一标识
  name: string; // 清单展示名称
  color: string; // 清单色点十六进制颜色值
  sortOrder: number; // 清单排序序号（越小越靠前）
  isDefault: boolean; // 是否为默认清单（删除其他清单时任务迁入此处）
  archived: boolean; // 是否已归档（归档后收起至已归档清单区）
  createdAt: number; // 创建时间戳（UTC 毫秒）
  updatedAt: number; // 更新时间戳（UTC 毫秒）
} // 任务清单接口结束

/**
 * 提醒提前量预设枚举（全天任务与具体时间任务共用）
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
 * 提醒计划状态枚举
 */
export type TaskReminderStatus = 'pending' | 'claimed' | 'sent' | 'cancelled' | 'read'; // 导出提醒状态联合类型

/**
 * 任务提醒计划数据库记录模型
 */
export interface DbTaskReminder { // 导出任务提醒计划接口
  taskId: string; // 关联任务 ID（首期每任务一条计划）
  preset: TaskReminderPreset; // 提醒提前量预设标识
  offsetMinutes: number; // 提前分钟数（全天预设为 0）
  nextTriggerAt: number; // 下次触发时刻（UTC 毫秒）
  planVersion: number; // 计划版本号（改期或稍后提醒时递增）
  status: TaskReminderStatus; // 当前发送与已读状态
  claimedBy: string | null; // 当前原子领取该提醒的客户端标识
  claimExpiresAt: number | null; // 领取租约过期时刻（UTC 毫秒）
  sentAt: number | null; // 通知实际发送时刻（UTC 毫秒）
  readAt: number | null; // 用户明确已读或处理时刻（UTC 毫秒）
  updatedAt: number; // 计划最近更新时刻（UTC 毫秒）
} // 提醒计划接口结束

/**
 * 任务数据库记录模型（内嵌当前提醒计划）
 */
export interface DbTask { // 导出任务记录接口
  id: string; // 任务全局唯一标识
  title: string; // 任务标题
  description: string; // 任务详细说明（TASK-03）
  assignee: string; // 任务负责人（TASK-01 / TASK-03，空串默认归本人）
  listId: string; // 所属清单 ID
  isAllDay: boolean; // 是否为全天任务（true 用本地日历日，false 用 UTC 毫秒）
  startAt: number | null; // 具体开始时刻（UTC 毫秒）
  dueAt: number | null; // 具体截止时刻（UTC 毫秒）
  startDate: string | null; // 全天开始日期（本地 YYYY-MM-DD）
  dueDate: string | null; // 全天截止日期（本地 YYYY-MM-DD）
  completedAt: number | null; // 完成时刻（null 表示未完成待办）
  sourceDocId: string | null; // 可空来源文档 ID（便于后续正文转任务关联）
  createdAt: number; // 创建时间戳（UTC 毫秒）
  updatedAt: number; // 更新时间戳（UTC 毫秒）
  reminder: DbTaskReminder | null; // 当前关联的提醒计划（无提醒时为 null）
} // 任务记录接口结束

/**
 * 原子领取后返回给客户端的到期提醒载荷
 */
export interface ClaimedTaskReminder { // 导出已领取提醒载荷接口
  taskId: string; // 任务 ID
  planVersion: number; // 计划版本号（与 taskId 共同标识一次提醒）
  taskTitle: string; // 任务标题
  listId: string; // 所属清单 ID
  isAllDay: boolean; // 是否全天任务
  dueAt: number | null; // 具体截止时刻
  dueDate: string | null; // 全天截止日期
  preset: TaskReminderPreset; // 提醒预设
  nextTriggerAt: number; // 计划触发时刻
  claimedBy: string; // 领取客户端标识
} // 已领取提醒载荷接口结束

/**
 * 创建或更新任务时的输入参数模型
 */
export interface TaskMutationInput { // 导出任务写入入参接口
  title?: string; // 任务标题
  description?: string; // 任务说明（TASK-03）
  assignee?: string; // 任务负责人（TASK-03）
  listId?: string; // 目标清单 ID
  isAllDay?: boolean; // 是否全天任务
  startAt?: number | null; // 具体开始时刻（UTC 毫秒）
  dueAt?: number | null; // 具体截止时刻（UTC 毫秒）
  startDate?: string | null; // 全天开始日期（YYYY-MM-DD）
  dueDate?: string | null; // 全天截止日期（YYYY-MM-DD）
  completed?: boolean; // 是否标记完成（true 写入 completedAt，false 置空）
  sourceDocId?: string | null; // 来源文档 ID
  reminderPreset?: TaskReminderPreset; // 提醒预设（'none' 表示清除提醒）
  reminderTriggerAt?: number | null; // 客户端按本地时区换算的下次触发 UTC 毫秒（全天或具体时间均适用）
  now?: number; // 可选当前时间戳（主要供单元测试注入确定时间）
} // 任务写入入参接口结束

/**
 * 允许的提醒提前量到分钟数的映射表
 */
const PRESET_OFFSET_MAP: Record<TaskReminderPreset, number> = { // 定义预设提前分钟映射
  none: -1, // 不提醒
  at_due: 0, // 截止时
  '5m': 5, // 提前 5 分钟
  '15m': 15, // 提前 15 分钟
  '30m': 30, // 提前 30 分钟
  '1h': 60, // 提前 1 小时
  '2h': 120, // 提前 2 小时
  '1d': 1440, // 提前 1 天
  '2d': 2880, // 提前 2 天
  same_day_0900: 0, // 全天当天 09:00（由触发时间戳决定）
  prev_day_0900: 1440, // 全天前一天 09:00（由触发时间戳决定）
}; // 映射结束

/**
 * 默认内置的四个初始任务清单配置（与原型保持一致）
 */
const DEFAULT_SEED_LISTS: Array<{ id: string; name: string; color: string; sortOrder: number; isDefault: number }> = [ // 定义默认清单种子数组
  { id: 'tlist_product', name: '产品迭代', color: '#4177f7', sortOrder: 0, isDefault: 1 }, // 默认清单：产品迭代
  { id: 'tlist_project', name: '项目跟进', color: '#9366ed', sortOrder: 1, isDefault: 0 }, // 清单二：项目跟进
  { id: 'tlist_daily', name: '每日任务', color: '#1bb693', sortOrder: 2, isDefault: 0 }, // 清单三：每日任务
  { id: 'tlist_personal', name: '个人计划', color: '#f49e34', sortOrder: 3, isDefault: 0 }, // 清单四：个人计划
]; // 种子数组结束

/**
 * 生成任务模块内部唯一 ID（按前缀区分清单与任务）
 */
function generateTaskEntityId(prefix: 'tlist' | 'task'): string { // 定义唯一 ID 生成函数
  const ts = Date.now().toString(36); // 毫秒时间戳转 36 进制
  const rand = Math.random().toString(36).slice(2, 8); // 6 位随机后缀
  return `${prefix}_${ts}_${rand}`; // 拼接返回唯一标识
} // 生成函数结束

/**
 * 校验本地日历日字符串格式是否为 YYYY-MM-DD
 */
function isValidCalendarDate(value: string | null | undefined): value is string { // 定义日历日格式校验函数
  if (!value || typeof value !== 'string') return false; // 非字符串或空串直接无效
  return /^\d{4}-\d{2}-\d{2}$/.test(value); // 校验标准 YYYY-MM-DD 格式
} // 校验结束

/**
 * 校验提醒预设枚举值是否合法
 */
function normalizeReminderPreset(value: unknown): TaskReminderPreset { // 定义预设归一化函数
  const raw = String(value ?? 'none') as TaskReminderPreset; // 转为字符串
  return Object.prototype.hasOwnProperty.call(PRESET_OFFSET_MAP, raw) ? raw : 'none'; // 非法值回退为不提醒
} // 归一化结束

/**
 * 将数据库行映射为标准 DbTaskList 对象
 */
function mapTaskListRow(row: Record<string, unknown>): DbTaskList { // 定义清单行映射函数
  return { // 返回标准化清单对象
    id: String(row.id ?? ''), // 清单 ID
    name: String(row.name ?? '未命名清单'), // 清单名称
    color: String(row.color ?? '#4177f7'), // 清单颜色
    sortOrder: Number(row.sort_order ?? 0), // 排序序号
    isDefault: Number(row.is_default ?? 0) === 1, // 是否默认清单
    archived: Number(row.archived ?? 0) === 1, // 是否已归档
    createdAt: Number(row.created_at ?? Date.now()), // 创建时间
    updatedAt: Number(row.updated_at ?? Date.now()), // 更新时间
  }; // 映射结束
} // 清单行映射结束

/**
 * 将数据库行映射为标准 DbTaskReminder 对象
 */
function mapTaskReminderRow(row: Record<string, unknown>): DbTaskReminder { // 定义提醒行映射函数
  const rawStatus = String(row.status ?? 'pending'); // 提取状态字符串
  const status: TaskReminderStatus = // 规范化提醒状态枚举
    rawStatus === 'claimed' || rawStatus === 'sent' || rawStatus === 'cancelled' || rawStatus === 'read'
      ? rawStatus // 合法状态直接采用
      : 'pending'; // 默认待触发
  return { // 返回标准化提醒计划对象
    taskId: String(row.task_id ?? ''), // 关联任务 ID
    preset: normalizeReminderPreset(row.preset), // 提醒预设
    offsetMinutes: Number(row.offset_minutes ?? 0), // 提前分钟数
    nextTriggerAt: Number(row.next_trigger_at ?? 0), // 下次触发时刻
    planVersion: Number(row.plan_version ?? 1), // 计划版本
    status, // 当前状态
    claimedBy: row.claimed_by ? String(row.claimed_by) : null, // 领取者
    claimExpiresAt: row.claim_expires_at !== null && row.claim_expires_at !== undefined ? Number(row.claim_expires_at) : null, // 租约过期时间
    sentAt: row.sent_at !== null && row.sent_at !== undefined ? Number(row.sent_at) : null, // 发送时间
    readAt: row.read_at !== null && row.read_at !== undefined ? Number(row.read_at) : null, // 已读时间
    updatedAt: Number(row.updated_at ?? Date.now()), // 更新时间
  }; // 映射结束
} // 提醒行映射结束

/**
 * 将数据库任务行与可选提醒行合并映射为标准 DbTask 对象
 */
function mapTaskRow(row: Record<string, unknown>, reminder: DbTaskReminder | null): DbTask { // 定义任务行映射函数
  return { // 返回标准化任务对象
    id: String(row.id ?? ''), // 任务 ID
    title: String(row.title ?? ''), // 任务标题
    description: String(row.description ?? ''), // 任务说明（兼容旧库默认空串）
    assignee: String(row.assignee ?? ''), // 任务负责人（兼容旧库默认空串归本人）
    listId: String(row.list_id ?? ''), // 所属清单 ID
    isAllDay: Number(row.is_all_day ?? 0) === 1, // 是否全天
    startAt: row.start_at !== null && row.start_at !== undefined ? Number(row.start_at) : null, // 具体开始时刻
    dueAt: row.due_at !== null && row.due_at !== undefined ? Number(row.due_at) : null, // 具体截止时刻
    startDate: row.start_date ? String(row.start_date) : null, // 全天开始日期
    dueDate: row.due_date ? String(row.due_date) : null, // 全天截止日期
    completedAt: row.completed_at !== null && row.completed_at !== undefined ? Number(row.completed_at) : null, // 完成时刻
    sourceDocId: row.source_doc_id ? String(row.source_doc_id) : null, // 来源文档 ID
    createdAt: Number(row.created_at ?? Date.now()), // 创建时间
    updatedAt: Number(row.updated_at ?? Date.now()), // 更新时间
    reminder, // 关联提醒计划
  }; // 映射结束
} // 任务行映射结束

/**
 * 在数据库迁移事务内创建任务清单表、任务表与提醒计划表（兼容旧库无缝升级）
 */
export function migrateTaskSchema(db: DatabaseSync): void { // 导出任务表结构迁移函数
  db.exec(`
    CREATE TABLE IF NOT EXISTS task_lists (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#4177f7',
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_default INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      list_id TEXT NOT NULL,
      is_all_day INTEGER NOT NULL DEFAULT 0,
      start_at INTEGER DEFAULT NULL,
      due_at INTEGER DEFAULT NULL,
      start_date TEXT DEFAULT NULL,
      due_date TEXT DEFAULT NULL,
      completed_at INTEGER DEFAULT NULL,
      source_doc_id TEXT DEFAULT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tasks_list ON tasks (list_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_completed ON tasks (completed_at);
    CREATE INDEX IF NOT EXISTS idx_tasks_due_at ON tasks (due_at);
    CREATE INDEX IF NOT EXISTS idx_tasks_due_date ON tasks (due_date);
    CREATE TABLE IF NOT EXISTS task_reminders (
      task_id TEXT PRIMARY KEY,
      preset TEXT NOT NULL DEFAULT 'none',
      offset_minutes INTEGER NOT NULL DEFAULT 0,
      next_trigger_at INTEGER NOT NULL,
      plan_version INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'pending',
      claimed_by TEXT DEFAULT NULL,
      claim_expires_at INTEGER DEFAULT NULL,
      sent_at INTEGER DEFAULT NULL,
      read_at INTEGER DEFAULT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_task_reminders_due ON task_reminders (status, next_trigger_at);
  `); // 建表与索引创建结束
  const listCols = db.prepare('PRAGMA table_info(task_lists)').all() as Array<Record<string, unknown>>; // 检查旧版任务清单表字段
  if (!listCols.some((c) => String(c.name ?? '') === 'archived')) { // 缺失 archived 列时自动补齐
    db.exec('ALTER TABLE task_lists ADD COLUMN archived INTEGER NOT NULL DEFAULT 0'); // 增量添加归档列
  } // 字段检查结束
  const taskCols = db.prepare('PRAGMA table_info(tasks)').all() as Array<Record<string, unknown>>; // 检查旧版任务表字段（TASK-03 兼容旧任务）
  if (!taskCols.some((c) => String(c.name ?? '') === 'description')) { // 缺失 description 列时自动补齐
    db.exec("ALTER TABLE tasks ADD COLUMN description TEXT NOT NULL DEFAULT ''"); // 增量添加说明列
  }
  if (!taskCols.some((c) => String(c.name ?? '') === 'assignee')) { // 缺失 assignee 列时自动补齐
    db.exec("ALTER TABLE tasks ADD COLUMN assignee TEXT NOT NULL DEFAULT ''"); // 增量添加负责人列
  }
} // 表结构迁移结束

/**
 * 当任务清单表为空时写入默认清单（保证始终存在一个默认清单承载迁入任务）
 */
export function seedDefaultTaskListsIfEmpty(): void { // 导出默认清单种子函数
  const db = getDb(); // 获取复用连接
  const row = db.prepare('SELECT COUNT(*) AS total FROM task_lists').get() as Record<string, unknown> | undefined; // 查询现有清单数
  if (Number(row?.total ?? 0) > 0) return; // 已有清单时跳过，避免重复写入

  const now = Date.now(); // 获取统一初始化时间戳
  runInTransaction((tx) => { // 放入事务保证初始清单原子创建
    const stmt = tx.prepare( // 预编译插入语句
      'INSERT INTO task_lists (id, name, color, sort_order, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ); // 预编译结束
    for (const item of DEFAULT_SEED_LISTS) { // 遍历写入内置清单
      stmt.run(item.id, item.name, item.color, item.sortOrder, item.isDefault, now, now); // 执行插入
    } // 循环结束
  }); // 事务结束
} // 种子函数结束

/**
 * 获取当前默认任务清单（不存在时自动选取首条清单作为兜底）
 */
function resolveDefaultTaskList(db: DatabaseSync): DbTaskList { // 定义默认清单解析函数
  const defaultRow = db.prepare( // 优先查找标记为默认的清单
    'SELECT id, name, color, sort_order, is_default, archived, created_at, updated_at FROM task_lists WHERE is_default = 1 ORDER BY sort_order ASC, created_at ASC LIMIT 1',
  ).get() as Record<string, unknown> | undefined; // 查询默认清单
  if (defaultRow) return mapTaskListRow(defaultRow); // 命中直接返回

  const firstRow = db.prepare( // 兜底查找排序最靠前的清单
    'SELECT id, name, color, sort_order, is_default, archived, created_at, updated_at FROM task_lists ORDER BY sort_order ASC, created_at ASC LIMIT 1',
  ).get() as Record<string, unknown> | undefined; // 查询首条清单
  if (firstRow) return mapTaskListRow(firstRow); // 存在则返回

  const now = Date.now(); // 若清单表意外为空则重建默认清单
  const fallback = DEFAULT_SEED_LISTS[0]; // 读取默认模板
  db.prepare( // 写入兜底默认清单
    'INSERT INTO task_lists (id, name, color, sort_order, is_default, archived, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
  ).run(fallback.id, fallback.name, fallback.color, 0, 1, now, now); // 执行插入
  return { // 返回新建兜底清单
    id: fallback.id, // ID
    name: fallback.name, // 名称
    color: fallback.color, // 颜色
    sortOrder: 0, // 排序
    isDefault: true, // 默认标记
    archived: false, // 未归档
    createdAt: now, // 创建时间
    updatedAt: now, // 更新时间
  }; // 返回结束
} // 默认清单解析结束

/**
 * 查询全部任务清单（按 sort_order 升序、创建时间升序）
 */
export function listTaskLists(): DbTaskList[] { // 导出查询清单列表函数
  const db = getDb(); // 获取复用连接
  const rows = db.prepare( // 执行排序查询
    'SELECT id, name, color, sort_order, is_default, archived, created_at, updated_at FROM task_lists ORDER BY sort_order ASC, created_at ASC',
  ).all() as Array<Record<string, unknown>>; // 读取全部行
  return rows.map(mapTaskListRow); // 映射返回
} // 查询清单结束

/**
 * 校验任务清单名称在全局范围内不重名（忽略首尾空白与大小写 TASK-07）。
 * @param db 当前使用的 SQLite 同步连接。
 * @param name 已去除首尾空白的清单名称。
 * @param excludeId 可选排除的自身清单编号（重命名时使用）。
 */
function assertUniqueTaskListName(db: DatabaseSync, name: string, excludeId?: string): void {
  const duplicateRow = db.prepare( // 查询是否存在同名清单。
    'SELECT id FROM task_lists WHERE LOWER(TRIM(name)) = LOWER(?) AND id != ? LIMIT 1',
  ).get(name, excludeId ?? '') as Record<string, unknown> | undefined; // 执行查重查询。
  if (duplicateRow) { // 命中重名时拦截。
    throw new Error(`已存在名为「${name}」的任务清单`); // 抛出友好重名错误。
  }
}

/**
 * 新建一个任务清单
 */
export function createTaskList(input: { name: string; color?: string }): DbTaskList { // 导出新建清单函数
  const name = input.name.trim(); // 去除首尾空白
  if (!name) throw new Error('请输入清单名称'); // 拦截空名称
  if (name.length > 40) throw new Error('清单名称不能超过 40 个字符'); // 限制长度
  const color = input.color && /^#[0-9a-fA-F]{6}$/.test(input.color) ? input.color : '#4177f7'; // 校验颜色格式

  return runInTransaction((db) => { // 事务内计算排序并写入
    assertUniqueTaskListName(db, name); // 统一服务端重名校验（TASK-07）。
    const maxRow = db.prepare('SELECT MAX(sort_order) AS max_order FROM task_lists').get() as Record<string, unknown> | undefined; // 查询最大排序值
    const nextOrder = maxRow?.max_order !== null && maxRow?.max_order !== undefined ? Number(maxRow.max_order) + 1 : 0; // 计算下一排序位
    const now = Date.now(); // 当前时间
    const list: DbTaskList = { // 组装新清单对象
      id: generateTaskEntityId('tlist'), // 生成唯一 ID
      name, // 清单名称
      color, // 标记颜色
      sortOrder: nextOrder, // 排序序号
      isDefault: false, // 新建清单为普通清单
      archived: false, // 默认未归档
      createdAt: now, // 创建时间
      updatedAt: now, // 更新时间
    }; // 对象结束
    db.prepare( // 执行插入
      'INSERT INTO task_lists (id, name, color, sort_order, is_default, archived, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
    ).run(list.id, list.name, list.color, list.sortOrder, 0, list.createdAt, list.updatedAt); // 插入结束
    return list; // 返回新建清单
  }); // 事务结束
} // 新建清单结束

/**
 * 更新指定任务清单的名称、颜色、排序或归档状态
 */
export function updateTaskList(
  id: string, // 目标清单 ID
  patch: Partial<Pick<DbTaskList, 'name' | 'color' | 'sortOrder' | 'archived'>>, // 待更新字段
): DbTaskList | null { // 导出更新清单函数
  const db = getDb(); // 获取连接
  const row = db.prepare( // 查询原记录
    'SELECT id, name, color, sort_order, is_default, archived, created_at, updated_at FROM task_lists WHERE id = ?',
  ).get(id) as Record<string, unknown> | undefined; // 执行查询
  if (!row) return null; // 不存在返回 null

  const existing = mapTaskListRow(row); // 映射旧记录
  const nextName = patch.name !== undefined ? patch.name.trim() : existing.name; // 计算新名称
  if (!nextName) throw new Error('清单名称不能为空'); // 拦截空名称
  if (nextName.length > 40) throw new Error('清单名称不能超过 40 个字符'); // 限制长度
  if (patch.name !== undefined) { // 重命名时统一校验全局不重名（TASK-07）。
    assertUniqueTaskListName(db, nextName, id); // 排除自身后查重。
  }
  const nextColor = patch.color !== undefined && /^#[0-9a-fA-F]{6}$/.test(patch.color) ? patch.color : existing.color; // 校验颜色
  const nextOrder = typeof patch.sortOrder === 'number' && Number.isFinite(patch.sortOrder) ? patch.sortOrder : existing.sortOrder; // 校验排序
  const nextArchived = patch.archived !== undefined ? Boolean(patch.archived) : existing.archived; // 归档标记
  const updatedAt = Math.max(Date.now(), existing.updatedAt + 1); // 严格递增更新时间

  db.prepare('UPDATE task_lists SET name = ?, color = ?, sort_order = ?, archived = ?, updated_at = ? WHERE id = ?').run(
    nextName, // 名称
    nextColor, // 颜色
    nextOrder, // 排序
    nextArchived ? 1 : 0, // 归档状态
    updatedAt, // 更新时间
    id, // 清单 ID
  ); // 执行更新
  return { ...existing, name: nextName, color: nextColor, sortOrder: nextOrder, archived: nextArchived, updatedAt }; // 返回最新清单
} // 更新清单结束

/**
 * 删除指定非默认任务清单，并在同一事务中将其下全部任务迁移至默认清单
 */
export function deleteTaskList(id: string): { deletedId: string; movedCount: number; fallbackListId: string } { // 导出删除清单函数
  return runInTransaction((db) => { // 迁移任务与删除清单纳入原子事务
    const targetRow = db.prepare( // 查询目标清单
      'SELECT id, name, color, sort_order, is_default, created_at, updated_at FROM task_lists WHERE id = ?',
    ).get(id) as Record<string, unknown> | undefined; // 执行查询
    if (!targetRow) throw new Error('未找到指定的任务清单'); // 校验存在
    const target = mapTaskListRow(targetRow); // 映射对象
    if (target.isDefault) throw new Error('默认清单不能删除'); // 禁止删除默认清单

    const fallback = resolveDefaultTaskList(db); // 解析默认清单
    if (fallback.id === id) throw new Error('至少保留一个默认任务清单'); // 防止删除唯一清单

    const now = Date.now(); // 当前时间
    const moveRes = db.prepare('UPDATE tasks SET list_id = ?, updated_at = ? WHERE list_id = ?').run(
      fallback.id, // 目标默认清单 ID
      now, // 更新时间
      id, // 被删清单 ID
    ); // 执行任务迁移
    db.prepare('DELETE FROM task_lists WHERE id = ?').run(id); // 物理删除该清单
    return { // 返回删除与迁移结果
      deletedId: id, // 已删清单 ID
      movedCount: Number(moveRes.changes ?? 0), // 迁移的任务数量
      fallbackListId: fallback.id, // 接收任务的默认清单 ID
    }; // 返回结束
  }); // 事务结束
} // 删除清单结束

/**
 * 查询全部任务及其当前提醒计划
 */
export function listTasks(): DbTask[] { // 导出任务列表查询函数
  const db = getDb(); // 获取连接
  const taskRows = db.prepare( // 读取全部任务
    'SELECT id, title, description, assignee, list_id, is_all_day, start_at, due_at, start_date, due_date, completed_at, source_doc_id, created_at, updated_at FROM tasks ORDER BY created_at DESC',
  ).all() as Array<Record<string, unknown>>; // 执行查询
  const reminderRows = db.prepare( // 读取全部提醒计划
    'SELECT task_id, preset, offset_minutes, next_trigger_at, plan_version, status, claimed_by, claim_expires_at, sent_at, read_at, updated_at FROM task_reminders',
  ).all() as Array<Record<string, unknown>>; // 执行查询

  const reminderMap = new Map<string, DbTaskReminder>(); // 构建 taskId -> 提醒计划映射表
  for (const r of reminderRows) { // 填充映射
    const mapped = mapTaskReminderRow(r); // 映射提醒行
    reminderMap.set(mapped.taskId, mapped); // 写入映射
  } // 填充结束

  return taskRows.map((row) => { // 合并组装任务对象
    const id = String(row.id ?? ''); // 提取任务 ID
    return mapTaskRow(row, reminderMap.get(id) ?? null); // 映射并返回
  }); // 合并结束
} // 任务列表查询结束

/**
 * 按任务 ID 查询单个任务及提醒计划
 */
export function getTaskById(id: string): DbTask | null { // 导出单任务查询函数
  const db = getDb(); // 获取连接
  const row = db.prepare( // 查询任务行
    'SELECT id, title, description, assignee, list_id, is_all_day, start_at, due_at, start_date, due_date, completed_at, source_doc_id, created_at, updated_at FROM tasks WHERE id = ?',
  ).get(id) as Record<string, unknown> | undefined; // 执行查询
  if (!row) return null; // 不存在返回 null

  const remRow = db.prepare( // 查询关联提醒行
    'SELECT task_id, preset, offset_minutes, next_trigger_at, plan_version, status, claimed_by, claim_expires_at, sent_at, read_at, updated_at FROM task_reminders WHERE task_id = ?',
  ).get(id) as Record<string, unknown> | undefined; // 执行查询
  return mapTaskRow(row, remRow ? mapTaskReminderRow(remRow) : null); // 合并返回
} // 单任务查询结束

/**
 * 计算具体时间任务或全天任务的提醒触发时刻（UTC 毫秒）
 */
function resolveTriggerAt(params: {
  isAllDay: boolean; // 是否全天任务
  dueAt: number | null; // 具体截止时刻
  dueDate: string | null; // 全天截止日期
  preset: TaskReminderPreset; // 提醒预设
  explicitTriggerAt?: number | null; // 客户端按本地时区算好的触发时刻
}): number | null { // 定义触发时刻计算函数
  if (params.preset === 'none') return null; // 不提醒返回 null
  if (params.isAllDay) { // 全天任务依赖本地日历日 09:00
    if (!params.dueDate) return null; // 无截止日期时无法设置提醒
    if (typeof params.explicitTriggerAt === 'number' && Number.isFinite(params.explicitTriggerAt)) { // 优先采用客户端按本地时区计算的 09:00 时刻
      return Math.floor(params.explicitTriggerAt); // 取整返回
    } // 客户端时刻判断结束
    const [y, m, d] = params.dueDate.split('-').map(Number); // 按服务器本地时区兜底解析
    const dt = new Date(y, m - 1, d, 9, 0, 0, 0); // 构造当天 09:00
    if (params.preset === 'prev_day_0900') dt.setDate(dt.getDate() - 1); // 前一天 09:00
    return dt.getTime(); // 返回毫秒时间戳
  } // 全天分支结束

  if (params.dueAt === null) return null; // 具体时间任务无截止时刻时无法设置提醒
  const offset = PRESET_OFFSET_MAP[params.preset]; // 查找提前分钟数
  if (offset < 0) return null; // 无效偏移返回 null
  return params.dueAt - offset * 60_000; // 从截止时刻扣除提前量
} // 触发时刻计算结束

/**
 * 校验并规范化任务的起止时间字段（同时拦截倒置区间）
 */
function validateSchedule(params: {
  isAllDay: boolean; // 是否全天
  startAt: number | null; // 具体开始时刻
  dueAt: number | null; // 具体截止时刻
  startDate: string | null; // 全天开始日
  dueDate: string | null; // 全天截止日
}): { isAllDay: boolean; startAt: number | null; dueAt: number | null; startDate: string | null; dueDate: string | null } { // 定义时间字段校验函数
  if (params.isAllDay) { // 全天任务只保留本地日历日
    const startDate = params.startDate ? params.startDate.trim() : null; // 清洗开始日
    const dueDate = params.dueDate ? params.dueDate.trim() : null; // 清洗截止日
    if (startDate && !isValidCalendarDate(startDate)) throw new Error('开始日期格式无效'); // 校验开始日
    if (dueDate && !isValidCalendarDate(dueDate)) throw new Error('截止日期格式无效'); // 校验截止日
    if (startDate && dueDate && startDate > dueDate) throw new Error('截止日期不能早于开始日期'); // 拦截倒置区间
    return { isAllDay: true, startAt: null, dueAt: null, startDate, dueDate }; // 返回规范全天字段
  } // 全天分支结束

  const startAt = typeof params.startAt === 'number' && Number.isFinite(params.startAt) ? Math.floor(params.startAt) : null; // 清洗开始时刻
  const dueAt = typeof params.dueAt === 'number' && Number.isFinite(params.dueAt) ? Math.floor(params.dueAt) : null; // 清洗截止时刻
  if (startAt !== null && dueAt !== null && startAt > dueAt) { // 拦截倒置区间
    throw new Error('截止时间不能早于开始时间'); // 抛出明确错误
  } // 区间检查结束
  return { isAllDay: false, startAt, dueAt, startDate: null, dueDate: null }; // 返回规范具体时间字段
} // 校验函数结束

/**
 * 在事务内写入或替换指定任务的提醒计划
 */
function upsertReminderInTx(
  db: DatabaseSync, // 事务内数据库连接
  params: {
    taskId: string; // 任务 ID
    preset: TaskReminderPreset; // 提醒预设
    nextTriggerAt: number; // 下次触发时刻
    prevVersion: number; // 旧计划版本号
    now: number; // 当前时间戳
  },
): DbTaskReminder { // 定义提醒写入辅助函数
  const nextVersion = params.prevVersion + 1; // 递增计划版本，使旧通知自然失效
  const offsetMinutes = Math.max(0, PRESET_OFFSET_MAP[params.preset] ?? 0); // 读取提前分钟数
  db.prepare( // 存在则替换，不存在则插入
    `INSERT INTO task_reminders (task_id, preset, offset_minutes, next_trigger_at, plan_version, status, claimed_by, claim_expires_at, sent_at, read_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'pending', NULL, NULL, NULL, NULL, ?)
     ON CONFLICT(task_id) DO UPDATE SET
       preset = excluded.preset,
       offset_minutes = excluded.offset_minutes,
       next_trigger_at = excluded.next_trigger_at,
       plan_version = excluded.plan_version,
       status = 'pending',
       claimed_by = NULL,
       claim_expires_at = NULL,
       sent_at = NULL,
       read_at = NULL,
       updated_at = excluded.updated_at`,
  ).run(params.taskId, params.preset, offsetMinutes, params.nextTriggerAt, nextVersion, params.now); // 执行写入

  return { // 返回新提醒计划对象
    taskId: params.taskId, // 任务 ID
    preset: params.preset, // 预设
    offsetMinutes, // 提前分钟
    nextTriggerAt: params.nextTriggerAt, // 触发时刻
    planVersion: nextVersion, // 计划版本
    status: 'pending', // 待触发
    claimedBy: null, // 未领取
    claimExpiresAt: null, // 无租约
    sentAt: null, // 未发送
    readAt: null, // 未读
    updatedAt: params.now, // 更新时间
  }; // 返回结束
} // 提醒写入结束

/**
 * 新建任务并在同一事务内按需创建提醒计划
 */
export function createTask(input: TaskMutationInput): DbTask { // 导出新建任务函数
  const title = String(input.title ?? '').trim(); // 清洗标题
  if (!title) throw new Error('请输入任务标题'); // 拦截纯空白标题
  if (title.length > 100) throw new Error('任务标题不能超过 100 个字符'); // 限制标题长度

  return runInTransaction((db) => { // 放入单个原子事务
    const now = input.now ?? Date.now(); // 当前时间
    let targetListId = input.listId?.trim() || ''; // 读取目标清单 ID
    if (targetListId) { // 校验清单是否存在
      const exists = db.prepare('SELECT id FROM task_lists WHERE id = ?').get(targetListId); // 查询清单
      if (!exists) targetListId = ''; // 不存在时回退默认清单
    } // 校验结束
    if (!targetListId) targetListId = resolveDefaultTaskList(db).id; // 使用默认清单

    const schedule = validateSchedule({ // 校验并规范起止时间
      isAllDay: Boolean(input.isAllDay), // 全天标记
      startAt: input.startAt ?? null, // 开始时刻
      dueAt: input.dueAt ?? null, // 截止时刻
      startDate: input.startDate ?? null, // 开始日
      dueDate: input.dueDate ?? null, // 截止日
    }); // 校验结束

    const preset = normalizeReminderPreset(input.reminderPreset); // 规范化提醒预设
    const hasDue = schedule.isAllDay ? Boolean(schedule.dueDate) : schedule.dueAt !== null; // 判断是否有截止时间
    let triggerAt: number | null = null; // 计算触发时刻
    if (preset !== 'none') { // 开启提醒时严格校验截止时间与未来时刻
      if (!hasDue) throw new Error('请先选择截止时间再设置提醒'); // 无截止拦截
      triggerAt = resolveTriggerAt({ // 计算实际通知时刻
        isAllDay: schedule.isAllDay, // 全天标记
        dueAt: schedule.dueAt, // 截止时刻
        dueDate: schedule.dueDate, // 截止日
        preset, // 预设
        explicitTriggerAt: input.reminderTriggerAt, // 本地换算时刻
      }); // 计算结束
      if (triggerAt === null || triggerAt <= now) { // 拦截过去的触发时刻
        throw new Error('请选择未来的提醒时间，或改为不提醒'); // 抛出错误
      } // 未来校验结束
    } // 提醒校验结束

    const id = generateTaskEntityId('task'); // 生成任务 ID
    const description = String(input.description ?? '').trim().slice(0, 2000); // 规范化任务说明（TASK-03）
    const assignee = String(input.assignee ?? '').trim().slice(0, 40); // 规范化负责人（空串归本人 TASK-03）
    const completedAt = input.completed ? now : null; // 初始完成时间
    const sourceDocId = input.sourceDocId?.trim() || null; // 可空来源文档 ID

    db.prepare( // 插入任务主表
      `INSERT INTO tasks (id, title, description, assignee, list_id, is_all_day, start_at, due_at, start_date, due_date, completed_at, source_doc_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, // 任务 ID
      title, // 标题
      description, // 任务说明
      assignee, // 负责人
      targetListId, // 清单 ID
      schedule.isAllDay ? 1 : 0, // 全天标记
      schedule.startAt, // 开始时刻
      schedule.dueAt, // 截止时刻
      schedule.startDate, // 开始日
      schedule.dueDate, // 截止日
      completedAt, // 完成时间
      sourceDocId, // 来源文档
      now, // 创建时间
      now, // 更新时间
    ); // 插入结束

    let reminder: DbTaskReminder | null = null; // 默认无提醒
    if (preset !== 'none' && triggerAt !== null && completedAt === null) { // 未完成且设置提醒时写入计划
      reminder = upsertReminderInTx(db, { // 写入提醒计划
        taskId: id, // 任务 ID
        preset, // 预设
        nextTriggerAt: triggerAt, // 触发时刻
        prevVersion: 0, // 初始版本 0 -> 1
        now, // 当前时间
      }); // 写入结束
    } // 提醒分支结束

    return { // 返回完整新建任务
      id, // ID
      title, // 标题
      description, // 任务说明
      assignee, // 负责人
      listId: targetListId, // 清单 ID
      isAllDay: schedule.isAllDay, // 全天标记
      startAt: schedule.startAt, // 开始时刻
      dueAt: schedule.dueAt, // 截止时刻
      startDate: schedule.startDate, // 开始日
      dueDate: schedule.dueDate, // 截止日
      completedAt, // 完成时间
      sourceDocId, // 来源文档
      createdAt: now, // 创建时间
      updatedAt: now, // 更新时间
      reminder, // 提醒计划
    }; // 返回结束
  }); // 事务结束
} // 新建任务结束

/**
 * 更新任务并在同一事务内维护提醒计划（含改期替换、清除截止同步清提醒、完成取消与重开按条件恢复）
 */
export function updateTask(id: string, input: TaskMutationInput): DbTask | null { // 导出更新任务函数
  return runInTransaction((db) => { // 放入单个原子事务
    const existingRow = db.prepare( // 查询原任务记录
      'SELECT id, title, description, assignee, list_id, is_all_day, start_at, due_at, start_date, due_date, completed_at, source_doc_id, created_at, updated_at FROM tasks WHERE id = ?',
    ).get(id) as Record<string, unknown> | undefined; // 执行查询
    if (!existingRow) return null; // 任务不存在返回 null

    const existingRemRow = db.prepare( // 查询原提醒计划
      'SELECT task_id, preset, offset_minutes, next_trigger_at, plan_version, status, claimed_by, claim_expires_at, sent_at, read_at, updated_at FROM task_reminders WHERE task_id = ?',
    ).get(id) as Record<string, unknown> | undefined; // 执行查询
    const existingReminder = existingRemRow ? mapTaskReminderRow(existingRemRow) : null; // 映射旧提醒
    const existing = mapTaskRow(existingRow, existingReminder); // 映射旧任务

    const now = input.now ?? Date.now(); // 当前时间戳
    const nextTitle = input.title !== undefined ? input.title.trim() : existing.title; // 计算新标题
    if (!nextTitle) throw new Error('请输入任务标题'); // 拦截空标题
    if (nextTitle.length > 100) throw new Error('任务标题不能超过 100 个字符'); // 限制长度

    let nextListId = existing.listId; // 默认保留清单
    if (input.listId !== undefined) { // 修改清单时校验目标存在
      const listExists = db.prepare('SELECT id FROM task_lists WHERE id = ?').get(input.listId); // 查询清单
      if (!listExists) throw new Error('所选任务清单不存在'); // 拦截非法清单
      nextListId = input.listId; // 应用新清单
    } // 清单校验结束

    const nextIsAllDay = input.isAllDay !== undefined ? Boolean(input.isAllDay) : existing.isAllDay; // 计算全天标记
    const schedule = validateSchedule({ // 校验并规范起止时间
      isAllDay: nextIsAllDay, // 全天标记
      startAt: input.startAt !== undefined ? input.startAt : (nextIsAllDay ? null : existing.startAt), // 开始时刻
      dueAt: input.dueAt !== undefined ? input.dueAt : (nextIsAllDay ? null : existing.dueAt), // 截止时刻
      startDate: input.startDate !== undefined ? input.startDate : (nextIsAllDay ? existing.startDate : null), // 开始日
      dueDate: input.dueDate !== undefined ? input.dueDate : (nextIsAllDay ? existing.dueDate : null), // 截止日
    }); // 时间校验结束

    const wasCompleted = existing.completedAt !== null; // 原完成态
    const nextCompleted = input.completed !== undefined ? Boolean(input.completed) : wasCompleted; // 目标完成态
    const nextDescription = input.description !== undefined ? String(input.description).trim().slice(0, 2000) : existing.description; // 更新或保留说明
    const nextAssignee = input.assignee !== undefined ? String(input.assignee).trim().slice(0, 40) : existing.assignee; // 更新或保留负责人
    const nextCompletedAt = nextCompleted ? (existing.completedAt ?? now) : null; // 计算完成时间戳
    const nextSourceDocId = input.sourceDocId !== undefined ? (input.sourceDocId?.trim() || null) : existing.sourceDocId; // 来源文档
    const nextUpdatedAt = Math.max(now, existing.updatedAt + 1); // 严格递增更新时间

    db.prepare( // 更新任务主表
      `UPDATE tasks
       SET title = ?, description = ?, assignee = ?, list_id = ?, is_all_day = ?, start_at = ?, due_at = ?, start_date = ?, due_date = ?, completed_at = ?, source_doc_id = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      nextTitle, // 标题
      nextDescription, // 任务说明
      nextAssignee, // 负责人
      nextListId, // 清单 ID
      schedule.isAllDay ? 1 : 0, // 全天标记
      schedule.startAt, // 开始时刻
      schedule.dueAt, // 截止时刻
      schedule.startDate, // 开始日
      schedule.dueDate, // 截止日
      nextCompletedAt, // 完成时间
      nextSourceDocId, // 来源文档
      nextUpdatedAt, // 更新时间
      id, // 任务 ID
    ); // 主表更新结束

    const hasDue = schedule.isAllDay ? Boolean(schedule.dueDate) : schedule.dueAt !== null; // 判断是否仍有截止时间
    const dueChanged = // 判断截止日期或时刻或全天模式是否变化
      schedule.isAllDay !== existing.isAllDay ||
      schedule.dueAt !== existing.dueAt ||
      schedule.dueDate !== existing.dueDate; // 变化判定结束
    const presetProvided = input.reminderPreset !== undefined; // 是否显式传入提醒预设
    const nextPreset: TaskReminderPreset = presetProvided // 计算目标预设
      ? normalizeReminderPreset(input.reminderPreset) // 使用传入值
      : (existingReminder?.preset ?? 'none'); // 保留原有预设
    const presetChanged = presetProvided && nextPreset !== (existingReminder?.preset ?? 'none'); // 预设是否变更

    let nextReminder: DbTaskReminder | null = existingReminder; // 初始化目标提醒

    if (!hasDue || nextPreset === 'none') { // 清除截止时间或显式改为不提醒时同步删除提醒计划
      if (existingReminder) { // 存在旧计划时删除
        db.prepare('DELETE FROM task_reminders WHERE task_id = ?').run(id); // 删除计划
      } // 删除结束
      nextReminder = null; // 置空提醒
    } else if (dueChanged || presetChanged || (presetProvided && input.reminderTriggerAt !== undefined)) { // 改期或修改提醒时事务内替换计划
      const triggerAt = resolveTriggerAt({ // 重新计算触发时刻
        isAllDay: schedule.isAllDay, // 全天标记
        dueAt: schedule.dueAt, // 截止时刻
        dueDate: schedule.dueDate, // 截止日
        preset: nextPreset, // 目标预设
        explicitTriggerAt: input.reminderTriggerAt, // 本地换算时刻
      }); // 计算结束
      if (triggerAt === null || triggerAt <= now) { // 拦截过去的触发时间
        throw new Error('请选择未来的提醒时间，或改为不提醒'); // 回滚事务并报错
      } // 未来校验结束
      nextReminder = upsertReminderInTx(db, { // 替换提醒计划并递增版本
        taskId: id, // 任务 ID
        preset: nextPreset, // 预设
        nextTriggerAt: triggerAt, // 新触发时刻
        prevVersion: existingReminder?.planVersion ?? 0, // 递增旧版本号
        now, // 当前时间
      }); // 替换结束
      if (nextCompletedAt !== null) { // 若同时标记完成则取消计划
        db.prepare("UPDATE task_reminders SET status = 'cancelled', updated_at = ? WHERE task_id = ?").run(now, id); // 标记已取消
        nextReminder = { ...nextReminder, status: 'cancelled', updatedAt: now }; // 同步返回对象
      } // 完成取消结束
    } else if (!wasCompleted && nextCompleted && existingReminder) { // 任务从未完成变为完成：取消待触发计划
      if (existingReminder.status === 'pending' || existingReminder.status === 'claimed') { // 仅取消尚未发送的计划
        db.prepare( // 更新为取消态并清空领取信息
          "UPDATE task_reminders SET status = 'cancelled', claimed_by = NULL, claim_expires_at = NULL, updated_at = ? WHERE task_id = ?",
        ).run(now, id); // 执行取消
        nextReminder = { // 同步返回对象
          ...existingReminder, // 保留旧字段
          status: 'cancelled', // 已取消
          claimedBy: null, // 清空领取者
          claimExpiresAt: null, // 清空租约
          updatedAt: now, // 更新时间
        }; // 对象结束
      } // 待触发判断结束
    } else if (wasCompleted && !nextCompleted && existingReminder) { // 重新打开任务：仅恢复尚未触发且仍在未来的提醒
      if (existingReminder.status === 'cancelled' && existingReminder.sentAt === null && existingReminder.nextTriggerAt > now) { // 满足恢复条件
        const nextVersion = existingReminder.planVersion + 1; // 递增版本标识新调度周期
        db.prepare( // 恢复为 pending 待触发
          "UPDATE task_reminders SET status = 'pending', plan_version = ?, claimed_by = NULL, claim_expires_at = NULL, updated_at = ? WHERE task_id = ?",
        ).run(nextVersion, now, id); // 执行恢复
        nextReminder = { // 同步返回对象
          ...existingReminder, // 保留旧字段
          planVersion: nextVersion, // 新版本
          status: 'pending', // 恢复待触发
          claimedBy: null, // 清空领取者
          claimExpiresAt: null, // 清空租约
          updatedAt: now, // 更新时间
        }; // 对象结束
      } // 恢复条件判断结束
    } // 提醒联动结束

    return { // 返回更新后的完整任务对象
      id, // 任务 ID
      title: nextTitle, // 标题
      description: nextDescription, // 任务说明
      assignee: nextAssignee, // 任务负责人
      listId: nextListId, // 清单 ID
      isAllDay: schedule.isAllDay, // 全天标记
      startAt: schedule.startAt, // 开始时刻
      dueAt: schedule.dueAt, // 截止时刻
      startDate: schedule.startDate, // 开始日
      dueDate: schedule.dueDate, // 截止日
      completedAt: nextCompletedAt, // 完成时间
      sourceDocId: nextSourceDocId, // 来源文档
      createdAt: existing.createdAt, // 创建时间
      updatedAt: nextUpdatedAt, // 更新时间
      reminder: nextReminder, // 提醒计划
    }; // 返回结束
  }); // 事务结束
} // 更新任务结束

/**
 * 事务内删除任务并同步移除其提醒计划
 */
export function deleteTask(id: string): boolean { // 导出删除任务函数
  return runInTransaction((db) => { // 放入单个原子事务
    db.prepare('DELETE FROM task_reminders WHERE task_id = ?').run(id); // 先删除关联提醒计划
    const res = db.prepare('DELETE FROM tasks WHERE id = ?').run(id); // 删除任务主记录
    return Number(res.changes ?? 0) > 0; // 返回是否实际删除了记录
  }); // 事务结束
} // 删除任务结束

/**
 * 稍后提醒（默认 10 分钟后再提醒）：只移动下一次通知时刻并递增版本，绝不修改任务截止时间
 */
export function snoozeTaskReminder(
  taskId: string, // 目标任务 ID
  options?: { minutes?: number; now?: number }, // 可选延迟分钟数与当前时间戳
): DbTask | null { // 导出稍后提醒函数
  const minutes = options?.minutes ?? 10; // 默认 10 分钟
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 1440) { // 校验合理延迟范围
    throw new Error('稍后提醒分钟数需在 1 到 1440 之间'); // 抛出异常
  } // 校验结束

  return runInTransaction((db) => { // 放入原子事务
    const taskRow = db.prepare( // 查询任务主记录
      'SELECT id, title, list_id, is_all_day, start_at, due_at, start_date, due_date, completed_at, source_doc_id, created_at, updated_at FROM tasks WHERE id = ?',
    ).get(taskId) as Record<string, unknown> | undefined; // 执行查询
    if (!taskRow) return null; // 不存在返回 null
    if (taskRow.completed_at !== null && taskRow.completed_at !== undefined) { // 已完成任务不允许再提醒
      throw new Error('已完成的任务无需再提醒'); // 抛出异常
    } // 完成校验结束

    const remRow = db.prepare( // 查询已有提醒计划
      'SELECT task_id, preset, offset_minutes, next_trigger_at, plan_version, status, claimed_by, claim_expires_at, sent_at, read_at, updated_at FROM task_reminders WHERE task_id = ?',
    ).get(taskId) as Record<string, unknown> | undefined; // 执行查询
    const oldRem = remRow ? mapTaskReminderRow(remRow) : null; // 映射旧提醒
    const now = options?.now ?? Date.now(); // 当前时间
    const nextTriggerAt = now + Math.round(minutes) * 60_000; // 计算延后触发时刻

    const reminder = upsertReminderInTx(db, { // 替换触发时刻并递增版本，不触碰任务 due 字段
      taskId, // 任务 ID
      preset: oldRem?.preset ?? 'at_due', // 保留原预设标识
      nextTriggerAt, // 延后触发时刻
      prevVersion: oldRem?.planVersion ?? 0, // 递增版本号
      now, // 当前时间
    }); // 替换结束
    return mapTaskRow(taskRow, reminder); // 返回完整任务对象（截止时间保持不变）
  }); // 事务结束
} // 稍后提醒结束

/**
 * 服务端原子领取当前已到点的未完成任务提醒（避免多标签页或重启并发重复发送）
 */
export function claimDueTaskReminders(params: {
  clientId: string; // 领取客户端唯一标识
  now?: number; // 可选当前时刻（测试注入）
  leaseMs?: number; // 领取租约有效期（默认 30 秒，超时未确认可被重试）
}): ClaimedTaskReminder[] { // 导出原子领取函数
  const clientId = params.clientId.trim(); // 清洗客户端标识
  if (!clientId) throw new Error('缺少 clientId'); // 拦截空客户端标识
  const now = params.now ?? Date.now(); // 当前时刻
  const leaseMs = Math.max(5_000, params.leaseMs ?? 30_000); // 默认 30 秒租约
  const leaseUntil = now + leaseMs; // 租约到期时刻

  return runInTransaction((db) => { // 使用 BEGIN IMMEDIATE 写锁事务保证原子领取
    const dueRows = db.prepare( // 查询已到点、任务未完成、且待发或租约已过期的提醒
      `SELECT r.task_id, r.preset, r.next_trigger_at, r.plan_version,
              t.title AS task_title, t.list_id, t.is_all_day, t.due_at, t.due_date
       FROM task_reminders r
       INNER JOIN tasks t ON t.id = r.task_id
       WHERE t.completed_at IS NULL
         AND r.next_trigger_at <= ?
         AND (r.status = 'pending' OR (r.status = 'claimed' AND r.claim_expires_at IS NOT NULL AND r.claim_expires_at <= ?))
       ORDER BY r.next_trigger_at ASC`,
    ).all(now, now) as Array<Record<string, unknown>>; // 读取全部可领取提醒

    if (dueRows.length === 0) return []; // 无到点提醒直接返回空数组

    const claimStmt = db.prepare( // 预编译原子领取更新语句
      "UPDATE task_reminders SET status = 'claimed', claimed_by = ?, claim_expires_at = ?, updated_at = ? WHERE task_id = ? AND plan_version = ?",
    ); // 预编译结束

    const claimed: ClaimedTaskReminder[] = []; // 收集本次成功领取的提醒
    for (const row of dueRows) { // 遍历写入领取标记
      const taskId = String(row.task_id ?? ''); // 任务 ID
      const planVersion = Number(row.plan_version ?? 1); // 计划版本
      const res = claimStmt.run(clientId, leaseUntil, now, taskId, planVersion); // 更新领取状态
      if (Number(res.changes ?? 0) > 0) { // 确认更新生效后加入返回列表
        claimed.push({ // 组装已领取载荷
          taskId, // 任务 ID
          planVersion, // 计划版本
          taskTitle: String(row.task_title ?? ''), // 任务标题
          listId: String(row.list_id ?? ''), // 清单 ID
          isAllDay: Number(row.is_all_day ?? 0) === 1, // 全天标记
          dueAt: row.due_at !== null && row.due_at !== undefined ? Number(row.due_at) : null, // 截止时刻
          dueDate: row.due_date ? String(row.due_date) : null, // 截止日期
          preset: normalizeReminderPreset(row.preset), // 提醒预设
          nextTriggerAt: Number(row.next_trigger_at ?? now), // 计划触发时刻
          claimedBy: clientId, // 领取者
        }); // 推入结束
      } // 生效判断结束
    } // 循环结束
    return claimed; // 返回领取结果
  }); // 事务结束
} // 原子领取结束

/**
 * 确认已领取的提醒成功送达（写入 sent_at，但不自动标记用户已读）
 */
export function ackTaskReminderSent(params: {
  taskId: string; // 任务 ID
  planVersion: number; // 计划版本
  clientId: string; // 领取客户端标识
  now?: number; // 可选当前时刻
}): boolean { // 导出确认发送函数
  const db = getDb(); // 获取连接
  const now = params.now ?? Date.now(); // 当前时间
  const res = db.prepare( // 仅当任务、版本与领取者一致时标记为已发送
    "UPDATE task_reminders SET status = 'sent', sent_at = ?, claim_expires_at = NULL, updated_at = ? WHERE task_id = ? AND plan_version = ? AND status = 'claimed' AND claimed_by = ?",
  ).run(now, now, params.taskId, params.planVersion, params.clientId); // 执行更新
  return Number(res.changes ?? 0) > 0; // 返回是否成功确认
} // 确认发送结束

/**
 * 发送失败时释放已领取的提醒，允许立即或下个周期重试
 */
export function releaseTaskReminderClaim(params: {
  taskId: string; // 任务 ID
  planVersion: number; // 计划版本
  clientId: string; // 领取客户端标识
  now?: number; // 可选当前时刻
}): boolean { // 导出释放领取函数
  const db = getDb(); // 获取连接
  const now = params.now ?? Date.now(); // 当前时间
  const res = db.prepare( // 仅释放本客户端持有的租约
    "UPDATE task_reminders SET status = 'pending', claimed_by = NULL, claim_expires_at = NULL, updated_at = ? WHERE task_id = ? AND plan_version = ? AND status = 'claimed' AND claimed_by = ?",
  ).run(now, params.taskId, params.planVersion, params.clientId); // 执行释放
  return Number(res.changes ?? 0) > 0; // 返回是否释放成功
} // 释放领取结束

/**
 * 标记指定任务及版本的提醒已被用户阅读或处理（与系统发送状态解耦）
 */
export function markTaskReminderRead(params: {
  taskId: string; // 任务 ID
  planVersion: number; // 计划版本
  now?: number; // 可选当前时刻
}): boolean { // 导出标记已读函数
  const db = getDb(); // 获取连接
  const now = params.now ?? Date.now(); // 当前时间
  const res = db.prepare( // 记录用户已读时间并将已发送状态推进为 read
    "UPDATE task_reminders SET read_at = ?, status = CASE WHEN status IN ('sent', 'claimed') THEN 'read' ELSE status END, updated_at = ? WHERE task_id = ? AND plan_version = ?",
  ).run(now, now, params.taskId, params.planVersion); // 执行更新
  return Number(res.changes ?? 0) > 0; // 返回是否更新成功
} // 标记已读结束
