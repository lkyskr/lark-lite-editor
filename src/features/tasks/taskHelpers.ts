import type {
  ClaimedTaskReminderItem, // 已领取提醒载荷类型
  SystemNotificationPayload, // 系统通知载荷类型
  TaskItem, // 任务项类型
  TaskListItem, // 清单项类型
  TaskReminderPreset, // 提醒预设类型
  TaskScopeKey, // 侧栏范围类型
  TaskStatusFilter, // 状态筛选类型
} from '@/types/task'; // 引入任务类型定义

/**
 * 具体时间任务的提醒选项列表
 */
export const TIMED_REMINDER_OPTIONS: Array<{ value: TaskReminderPreset; label: string; offsetMinutes: number }> = [ // 导出具体时间提醒选项
  { value: 'none', label: '不提醒', offsetMinutes: -1 }, // 默认不提醒
  { value: 'at_due', label: '截止时', offsetMinutes: 0 }, // 截止时刻
  { value: '5m', label: '提前 5 分钟', offsetMinutes: 5 }, // 提前 5 分钟
  { value: '15m', label: '提前 15 分钟', offsetMinutes: 15 }, // 提前 15 分钟
  { value: '30m', label: '提前 30 分钟', offsetMinutes: 30 }, // 提前 30 分钟
  { value: '1h', label: '提前 1 小时', offsetMinutes: 60 }, // 提前 1 小时
  { value: '2h', label: '提前 2 小时', offsetMinutes: 120 }, // 提前 2 小时
  { value: '1d', label: '提前 1 天', offsetMinutes: 1440 }, // 提前 1 天
  { value: '2d', label: '提前 2 天', offsetMinutes: 2880 }, // 提前 2 天
]; // 具体时间选项结束

/**
 * 全天任务的提醒选项列表（当天或前一天 09:00）
 */
export const ALL_DAY_REMINDER_OPTIONS: Array<{ value: TaskReminderPreset; label: string }> = [ // 导出全天提醒选项
  { value: 'none', label: '不提醒' }, // 默认不提醒
  { value: 'same_day_0900', label: '当天 09:00' }, // 当天上午九点
  { value: 'prev_day_0900', label: '前一天 09:00' }, // 前一天上午九点
]; // 全天选项结束

/**
 * 新建清单时可选的预设颜色池
 */
export const TASK_LIST_COLOR_PALETTE: string[] = [ // 导出清单色板
  '#4177f7', // 飞书蓝
  '#9366ed', // 紫罗兰
  '#1bb693', // 翡翠绿
  '#f49e34', // 琥珀橙
  '#ef6064', // 珊瑚红
  '#0ea5e9', // 天青蓝
]; // 色板结束

/**
 * 将 Date 对象转换为本地日历日字符串 YYYY-MM-DD
 */
export function formatLocalDateString(date: Date): string { // 导出本地日历日格式化函数
  const y = date.getFullYear(); // 本地年份
  const m = String(date.getMonth() + 1).padStart(2, '0'); // 本地两位月份
  const d = String(date.getDate()).padStart(2, '0'); // 本地两位日期
  return `${y}-${m}-${d}`; // 拼接 YYYY-MM-DD
} // 格式化结束

/**
 * 返回距基准时刻偏移 offsetDays 天后的本地日历日 YYYY-MM-DD
 */
export function getLocalDayString(offsetDays = 0, nowMs = Date.now()): string { // 导出相对本地日历日函数
  const d = new Date(nowMs); // 按基准时刻构造日期
  d.setDate(d.getDate() + offsetDays); // 偏移自然日
  return formatLocalDateString(d); // 返回日历日
} // 相对日期结束

/**
 * 将 UTC 毫秒时间戳转为本地 HH:mm 字符串
 */
export function formatLocalTimeString(ms: number): string { // 导出本地时分格式化函数
  const d = new Date(ms); // 构造本地日期
  const hh = String(d.getHours()).padStart(2, '0'); // 两位小时
  const mm = String(d.getMinutes()).padStart(2, '0'); // 两位分钟
  return `${hh}:${mm}`; // 返回 HH:mm
} // 时分格式化结束

/**
 * 将本地 YYYY-MM-DD 与可选 HH:mm 合并转换为 UTC 毫秒时间戳
 */
export function combineLocalDateAndTime(dateStr: string, timeStr = '09:00'): number | null { // 导出本地日期时间组合函数
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null; // 校验日期格式
  const [y, m, d] = dateStr.split('-').map(Number); // 拆分年月日
  const [hh, mm] = (timeStr || '09:00').split(':').map(Number); // 拆分时分
  const dt = new Date(y, m - 1, d, Number.isFinite(hh) ? hh : 0, Number.isFinite(mm) ? mm : 0, 0, 0); // 构造本地时刻
  return Number.isNaN(dt.getTime()) ? null : dt.getTime(); // 返回毫秒时间戳
} // 组合函数结束

/**
 * 获取本地日历日结束时刻（当天 23:59:59.999 的 UTC 毫秒，用于全天任务逾期判定）
 */
export function getLocalEndOfDayMs(dateStr: string): number { // 导出本地日末时刻函数
  const [y, m, d] = dateStr.split('-').map(Number); // 拆分年月日
  return new Date(y, m - 1, d, 23, 59, 59, 999).getTime(); // 返回本地日末毫秒
} // 日末时刻结束

/**
 * 判断任务是否已设置截止时间
 */
export function hasTaskDue(task: TaskItem): boolean { // 导出截止存在判断函数
  return task.isAllDay ? Boolean(task.dueDate) : task.dueAt !== null; // 区分全天与具体时间
} // 判断结束

/**
 * 判断任务是否已逾期（全天任务按本地截止日结束判定，具体时间按 dueAt 判定，已完成不计逾期）
 */
export function isTaskOverdue(task: TaskItem, nowMs = Date.now()): boolean { // 导出逾期判定函数
  if (task.completedAt !== null) return false; // 已完成任务不逾期
  if (task.isAllDay) { // 全天任务按本地日历日比较
    if (!task.dueDate) return false; // 未设置截止日不逾期
    return task.dueDate < getLocalDayString(0, nowMs); // 截止日早于本地今天即逾期
  } // 全天判断结束
  if (task.dueAt === null) return false; // 未设置具体截止时间不逾期
  return task.dueAt < nowMs; // 具体截止时刻早于当前即逾期
} // 逾期判定结束

/**
 * 判断任务是否在本地“今天”到期
 */
export function isTaskDueToday(task: TaskItem, nowMs = Date.now()): boolean { // 导出今日到期判定函数
  const today = getLocalDayString(0, nowMs); // 本地今日日历日
  if (task.isAllDay) return task.dueDate === today; // 全天直接比对日期串
  if (task.dueAt === null) return false; // 无截止时刻返回 false
  return formatLocalDateString(new Date(task.dueAt)) === today; // 比对截止时刻所在本地日
} // 今日判定结束

/**
 * 返回任务在默认列表中的截止分组编号（0:已逾期 1:今天未逾期 2:即将到期 3:未设置时间 4:已完成）
 */
export function getTaskDueBucket(task: TaskItem, nowMs = Date.now()): 0 | 1 | 2 | 3 | 4 { // 导出截止分组函数
  if (task.completedAt !== null) return 4; // 已完成组
  if (isTaskOverdue(task, nowMs)) return 0; // 已逾期组
  if (!hasTaskDue(task)) return 3; // 未设置时间组
  if (isTaskDueToday(task, nowMs)) return 1; // 今天组（仅含今天尚未逾期的任务）
  return 2; // 即将到期组
} // 分组函数结束

/**
 * 获取任务用于默认升序排序的截止比较键（已逾期优先、无截止时间排最后）
 */
export function getTaskSortDueMs(task: TaskItem): number { // 导出排序截止时间戳函数
  if (task.isAllDay) { // 全天任务取本地日末参与排序
    return task.dueDate ? getLocalEndOfDayMs(task.dueDate) : Number.MAX_SAFE_INTEGER; // 无日期排末尾
  } // 全天分支结束
  return task.dueAt !== null ? task.dueAt : Number.MAX_SAFE_INTEGER; // 无截止时刻排末尾
} // 排序键函数结束

/**
 * 提取所有已归档任务清单的编号集合（TASK-08）。
 * @param lists 全量任务清单列表。
 * @returns 已归档清单编号集合。
 */
export function buildArchivedListIdSet(lists?: TaskListItem[]): Set<string> {
  const archivedSet = new Set<string>(); // 存放已归档清单编号。
  if (!lists) { // 未传清单列表时返回空集合。
    return archivedSet; // 默认不排除任何清单。
  }
  for (const list of lists) { // 遍历全量清单。
    if (list.archived) { // 命中已归档标记。
      archivedSet.add(list.id); // 登记已归档清单编号。
    }
  }
  return archivedSet; // 返回集合。
}

/**
 * 判断任务是否归属本人负责（未指定负责人、标记「我」或等于本机姓名均视为本人，兼容旧任务 TASK-01 / TASK-03）。
 * @param task 任务实体。
 * @param selfName 可选本机用户姓名。
 * @returns 是否归本人负责。
 */
export function isTaskAssignedToMe(task: TaskItem, selfName?: string): boolean {
  const assignee = (task.assignee ?? '').trim(); // 读取负责人文本。
  if (!assignee || assignee === '我' || assignee === '本人') { // 未指定或显式本人均归本人。
    return true; // 兼容旧任务。
  }
  if (selfName && assignee === selfName.trim()) { // 等于当前本机姓名。
    return true; // 命中本人。
  }
  return false; // 归属其他同事。
}

/**
 * 判断任务是否匹配指定的侧栏导航范围（列表与仪表盘共用，常规范围统一排除已归档清单任务 TASK-08 / TASK-01）
 */
export function matchesTaskScope(
  task: TaskItem, // 待判定的任务对象。
  scope: TaskScopeKey, // 当前侧栏导航范围。
  nowMs = Date.now(), // 基准当前时间戳（毫秒）。
  archivedListIds?: ReadonlySet<string>, // 可选已归档清单编号集合。
  selfName?: string, // 可选本机用户姓名，用于「我负责的」精准过滤。
): boolean { // 导出范围匹配函数
  if (scope.startsWith('list:')) return task.listId === scope.slice(5); // 指定具体清单时允许查看（含点开已归档清单）。
  if (archivedListIds && archivedListIds.has(task.listId)) return false; // 常规范围（全部/我负责的/今天/逾期/已完成）统一排除已归档清单任务（TASK-08）。
  if (scope === 'all') return true; // 全部未归档任务（TASK-01）。
  if (scope === 'mine') return isTaskAssignedToMe(task, selfName); // 我负责的：按负责人判定，未指定默认归本人（TASK-01）。
  if (scope === 'today') return task.completedAt === null && isTaskDueToday(task, nowMs); // 今天到期：覆盖今天全部未完成任务
  if (scope === 'overdue') return isTaskOverdue(task, nowMs); // 已逾期：未完成且已超时
  if (scope === 'completed') return task.completedAt !== null; // 已完成：completedAt 非空
  return true; // 兜底匹配
} // 范围匹配结束

/**
 * 判断任务是否匹配列表状态筛选器
 */
export function matchesTaskStatusFilter(task: TaskItem, filter: TaskStatusFilter, nowMs = Date.now()): boolean { // 导出状态筛选函数
  if (filter === 'all') return true; // 全部状态
  if (filter === 'completed') return task.completedAt !== null; // 已完成
  if (filter === 'open') return task.completedAt === null; // 未完成
  if (filter === 'overdue') return isTaskOverdue(task, nowMs); // 已逾期
  return true; // 兜底
} // 状态筛选结束

/**
 * 将相对本地日期格式化为简短中文（今天 / 明天 / 昨天 / MM/DD）
 */
export function formatRelativeDateLabel(dateStr: string, nowMs = Date.now()): string { // 导出相对日期文案函数
  if (dateStr === getLocalDayString(0, nowMs)) return '今天'; // 今天
  if (dateStr === getLocalDayString(1, nowMs)) return '明天'; // 明天
  if (dateStr === getLocalDayString(-1, nowMs)) return '昨天'; // 昨天
  return dateStr.slice(5).replace('-', '/'); // 同年或跨年简短月/日
} // 相对日期文案结束

/**
 * 格式化任务的开始或截止时间供列表列展示
 */
export function formatTaskScheduleCell(
  params: { isAllDay: boolean; ms: number | null; dateStr: string | null }, // 时间参数
  nowMs = Date.now(), // 基准当前时间
): string { // 导出列表时间单元格格式化函数
  if (params.isAllDay) { // 全天任务展示相对日期
    if (!params.dateStr) return '—'; // 未设置占位
    return `${formatRelativeDateLabel(params.dateStr, nowMs)} 全天`; // 标明全天
  } // 全天结束
  if (params.ms === null) return '—'; // 未设置占位
  const dateStr = formatLocalDateString(new Date(params.ms)); // 提取本地日期
  return `${formatRelativeDateLabel(dateStr, nowMs)} ${formatLocalTimeString(params.ms)}`; // 拼接日期与时分
} // 列表时间格式化结束

/**
 * 格式化触发时刻为本地可读字符串（YYYY-MM-DD HH:mm）
 */
export function formatTriggerPreview(ms: number): string { // 导出提醒预览格式化函数
  const d = new Date(ms); // 构造本地日期
  return `${formatLocalDateString(d)} ${formatLocalTimeString(ms)}`; // 拼接年月日与时分
} // 预览格式化结束

/**
 * 获取提醒预设的中文展示文案
 */
export function getReminderPresetLabel(preset: TaskReminderPreset | null | undefined): string { // 导出提醒预设文案函数
  if (!preset || preset === 'none') return '—'; // 无提醒返回占位
  const timed = TIMED_REMINDER_OPTIONS.find((item) => item.value === preset); // 查找具体时间预设
  if (timed) return timed.label; // 命中返回
  const allDay = ALL_DAY_REMINDER_OPTIONS.find((item) => item.value === preset); // 查找全天预设
  return allDay ? allDay.label : '—'; // 命中返回或兜底
} // 预设文案结束

/**
 * 计算提醒触发时刻（UTC 毫秒），无提醒或无截止时间时返回 null
 */
export function computeReminderTriggerAt(params: {
  isAllDay: boolean; // 是否全天任务
  dueAt: number | null; // 具体截止时刻
  dueDate: string | null; // 全天截止日期
  preset: TaskReminderPreset; // 提醒预设
}): number | null { // 导出触发时刻计算函数
  if (params.preset === 'none') return null; // 不提醒
  if (params.isAllDay) { // 全天任务按本地 09:00 计算
    if (!params.dueDate) return null; // 未设置截止日
    const [y, m, d] = params.dueDate.split('-').map(Number); // 拆分日期
    const dt = new Date(y, m - 1, d, 9, 0, 0, 0); // 当天本地 09:00
    if (params.preset === 'prev_day_0900') dt.setDate(dt.getDate() - 1); // 前一天本地 09:00
    return dt.getTime(); // 返回毫秒
  } // 全天分支结束
  if (params.dueAt === null) return null; // 无具体截止时刻
  const opt = TIMED_REMINDER_OPTIONS.find((item) => item.value === params.preset); // 查找提前量
  if (!opt || opt.offsetMinutes < 0) return null; // 非法预设
  return params.dueAt - opt.offsetMinutes * 60_000; // 扣除提前分钟
} // 触发时刻计算结束

/**
 * 计算当前侧栏范围下的仪表盘统计指标（与列表共用范围筛选，忽略列表临时搜索与状态筛选）
 */
export function computeTaskDashboardStats(
  tasks: TaskItem[], // 全量任务数组
  lists: TaskListItem[], // 全量清单数组
  scope: TaskScopeKey, // 当前侧栏范围
  nowMs = Date.now(), // 基准时刻
  selfName?: string, // 可选本机姓名用于负责人过滤
): {
  total: number; // 全部任务数（已完成 + 未完成）
  completed: number; // 已完成数
  open: number; // 未完成数
  overdue: number; // 已逾期数（未完成且已超时）
  openNotOverdue: number; // 待办未逾期数（用于环图互斥分段）
  completionRate: number; // 完成率整数百分比
  listProgress: Array<{ list: TaskListItem; done: number; total: number }>; // 各非空清单完成进度
} { // 导出仪表盘统计计算函数
  const archivedListIds = buildArchivedListIdSet(lists); // 提取已归档清单集合（TASK-08）。
  const scoped = tasks.filter((t) => matchesTaskScope(t, scope, nowMs, archivedListIds, selfName)); // 复用侧栏范围筛选（常规范围排除已归档清单）。
  const total = scoped.length; // 总数
  const completed = scoped.filter((t) => t.completedAt !== null).length; // 已完成数
  const open = total - completed; // 未完成数
  const overdue = scoped.filter((t) => isTaskOverdue(t, nowMs)).length; // 已逾期数
  const openNotOverdue = Math.max(0, open - overdue); // 未逾期待办数
  const completionRate = total > 0 ? Math.round((completed * 100) / total) : 0; // 完成率取整

  const listProgress = lists // 统计每个非空清单的完成进度
    .filter((list) => scope.startsWith('list:') || !list.archived) // 常规范围仪表盘不展示已归档清单（TASK-08）。
    .map((list) => { // 遍历清单
      const items = scoped.filter((t) => t.listId === list.id); // 当前清单内任务
      const done = items.filter((t) => t.completedAt !== null).length; // 当前清单已完成数
      return { list, done, total: items.length }; // 组装条目
    }) // 映射结束
    .filter((entry) => entry.total > 0); // 仅展示当前范围内非空清单

  return { total, completed, open, overdue, openNotOverdue, completionRate, listProgress }; // 返回完整统计
} // 仪表盘统计结束

/**
 * 计算侧栏各入口的展示数字（除“已完成”显示完成数外，其余均显示未完成数；常规范围排除已归档清单 TASK-08）
 */
export function countTasksForScope(
  tasks: TaskItem[], // 全量任务数组。
  scope: TaskScopeKey, // 目标统计范围。
  nowMs = Date.now(), // 基准时间戳。
  lists?: TaskListItem[], // 可选清单列表用于排除已归档清单。
  selfName?: string, // 可选本机姓名用于负责人过滤。
): number { // 导出侧栏计数函数
  const archivedListIds = buildArchivedListIdSet(lists); // 提取已归档清单集合。
  return tasks.filter((task) => { // 遍历过滤
    if (!matchesTaskScope(task, scope, nowMs, archivedListIds, selfName)) return false; // 不属于该范围
    return scope === 'completed' ? true : task.completedAt === null; // 除已完成外仅统计未完成数
  }).length; // 返回匹配数量
} // 侧栏计数结束

/**
 * 将已领取的一条或多条到期提醒整理为统一的系统通知载荷（多条时聚合为一条防刷屏）
 * @param items 本次原子领取的提醒列表
 * @param nowMs 可选基准当前时刻（便于单元测试注入确定时间）
 * @returns 标准化系统通知载荷，空列表返回 null
 */
export function buildSystemNotificationPayload(
  items: ClaimedTaskReminderItem[], // 已领取的提醒列表
  nowMs = Date.now(), // 基准当前时刻
): SystemNotificationPayload | null { // 导出系统通知载荷构造函数
  if (items.length === 0) { // 无提醒项不构造通知
    return null; // 返回空
  }
  if (items.length === 1) { // 单条提醒展示具体任务标题与截止时间
    const first = items[0]; // 取出单条提醒
    const dueLabel = formatTaskScheduleCell( // 格式化截止时间文案
      {
        isAllDay: first.isAllDay, // 是否全天任务
        ms: first.dueAt, // 具体截止时刻
        dateStr: first.dueDate, // 全天截止日期
      },
      nowMs, // 传入基准时刻
    );
    const dueSuffix = dueLabel === '—' ? '已到提醒时间' : `${dueLabel} 截止`; // 拼接截止时间后缀
    return { // 返回单条通知载荷
      title: '任务提醒', // 通知标题
      body: `${first.taskTitle} · ${dueSuffix}`, // 通知正文
      tag: `lark-task-${first.taskId}-${first.planVersion}`, // 用任务 ID 与版本防重复堆叠
      taskId: first.taskId, // 绑定任务 ID 供点击定位
      planVersion: first.planVersion, // 绑定版本供同步已读
    };
  }
  const previewNames = items // 提取前三条任务标题作为聚合预览
    .slice(0, 3) // 最多展示三条
    .map((item) => item.taskTitle) // 取标题文本
    .join('、'); // 用顿号连接
  const moreSuffix = items.length > 3 ? ' 等' : ''; // 超过三条时补省略后缀
  return { // 返回批量聚合通知载荷
    title: `你有 ${items.length} 条任务提醒`, // 聚合标题
    body: `${previewNames}${moreSuffix}`, // 聚合正文
    tag: `lark-task-batch-${nowMs}`, // 批次去重标签
    taskId: items[0].taskId, // 点击时默认定位首条任务
    planVersion: items[0].planVersion, // 附带首条任务版本
  };
} // 载荷构造结束
