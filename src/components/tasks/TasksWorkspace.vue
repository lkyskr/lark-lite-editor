<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'; // 引入 Vue 组合式 API
import {
  Bell, // 提醒铃铛图标
  Plus, // 新建任务加号图标
  ListTodo, // 列表页签图标
  PieChart, // 仪表盘页签图标
  PanelLeft, // 侧栏展开折叠图标
  Sun, // 浅色模式图标
  Moon, // 暗黑模式图标
  X, // 清除单列时间叉号图标
  Trash2, // 行内悬停删除任务图标
  ArrowUpDown, // 创建时间排序指示图标
  Calendar, // 列头时间图标
  Clock, // 列头开始时间图标
  Tag, // 列头清单图标
  ListChecks, // 状态筛选按钮图标
  Layers, // 分组方式按钮图标
} from 'lucide-vue-next'; // 引入 Lucide 图标库
import LarkSelect from '@/components/common/LarkSelect.vue'; // 引入全局统一下拉框组件
import TaskSchedulePopover from './modals/TaskSchedulePopover.vue'; // 引入单元格悬浮日历时间选择器
import TaskListPopover from './modals/TaskListPopover.vue'; // 引入单元格悬浮所属清单选择器
import type {
  TaskGroupMode, // 分组模式类型
  TaskItem, // 任务类型
  TaskListItem, // 清单类型
  TaskSavePayload, // 任务保存载荷类型
  TaskScopeKey, // 侧栏范围类型
  TaskStatusFilter, // 状态筛选类型
  TaskSubTab, // 内部页签类型
} from '@/types/task'; // 引入任务类型定义
import {
  buildArchivedListIdSet, // 提取已归档清单编号集合（TASK-08）
  computeTaskDashboardStats, // 仪表盘指标计算函数
  formatTaskScheduleCell, // 时间单元格格式化函数
  getTaskDueBucket, // 截止分组函数
  getTaskSortDueMs, // 默认排序截止时间函数
  isTaskOverdue, // 逾期判断函数
  matchesTaskScope, // 范围匹配函数
  matchesTaskStatusFilter, // 状态匹配函数
} from '@/features/tasks/taskHelpers'; // 引入任务业务辅助函数

const props = defineProps<{ // 声明任务主工作区接收的属性
  tasks: TaskItem[]; // 全量任务数组
  lists: TaskListItem[]; // 全量任务清单数组
  scope: TaskScopeKey; // 当前选中的侧栏范围
  activeTab: TaskSubTab; // 当前选中的内部页签（列表/仪表盘）
  statusFilter: TaskStatusFilter; // 当前状态筛选值
  groupMode: TaskGroupMode; // 当前分组模式
  searchQuery: string; // 当前搜索关键词
  nowMs: number; // 当前基准时间戳（跨点自动刷新）
  unreadReminderCount: number; // 未读提醒条数
  sidebarOpen: boolean; // 模块目录展开状态
  theme: 'light' | 'dark'; // 当前浅色/暗黑主题
}>(); // Props 结束

const emit = defineEmits<{ // 声明向上派发的交互事件
  (e: 'update:activeTab', tab: TaskSubTab): void; // 切换列表/仪表盘
  (e: 'update:statusFilter', filter: TaskStatusFilter): void; // 切换状态筛选
  (e: 'update:groupMode', mode: TaskGroupMode): void; // 切换分组模式
  (e: 'update:searchQuery', q: string): void; // 更新搜索关键词
  (e: 'toggle-sidebar'): void; // 展开/收起模块目录
  (e: 'toggle-theme'): void; // 切换明暗主题
  (e: 'open-reminder-center'): void; // 打开提醒中心
  (e: 'update-task', payload: { taskId: string; data: TaskSavePayload }): void; // 行内直接修改标题、时间、提醒或清单
  (e: 'create-and-assign-list', payload: { taskId: string; name: string }): void; // 清单浮层内新建清单并直接分配
  (e: 'delete-task', taskId: string): void; // 行内删除任务
  (e: 'toggle-complete', payload: { task: TaskItem; completed: boolean }): void; // 勾选完成或重开任务
  (e: 'quick-create', title: string): void; // 顶部新增行或底部回车快速建任务
}>(); // Emits 结束

const quickTitle = ref(''); // 行尾快捷新建输入框内容
const searchInputRef = ref<HTMLInputElement | null>(null); // 搜索输入框引用
const inlineCreateOpen = ref(false); // 点击“新建任务”按钮后顶部是否显示新增输入行
const inlineCreateTitle = ref(''); // 顶部新增行标题输入内容
const inlineCreateInputRef = ref<HTMLInputElement | null>(null); // 顶部新增行输入框引用
const editingTitleTaskId = ref<string | null>(null); // 当前正在行内编辑标题的任务 ID
const editingTitleValue = ref(''); // 行内标题编辑草稿
const createdSortOrder = ref<'none' | 'desc' | 'asc'>('none'); // 点击“创建时间”表头切换的排序方向
const highlightedTaskId = ref<string | null>(null); // 提醒定位时短暂高亮的任务 ID

const STATUS_FILTER_OPTIONS: Array<{ value: TaskStatusFilter; label: string }> = [ // 状态筛选下拉选项
  { value: 'open', label: '未完成' }, // 未完成
  { value: 'completed', label: '已完成' }, // 已完成
  { value: 'overdue', label: '已逾期' }, // 已逾期
  { value: 'all', label: '全部任务' }, // 全部任务
]; // 状态选项结束

const GROUP_MODE_OPTIONS: Array<{ value: TaskGroupMode; label: string }> = [ // 分组方式下拉选项
  { value: 'due', label: '按截止时间分组' }, // 按截止时间
  { value: 'list', label: '按清单分组' }, // 按清单
  { value: 'none', label: '不分组' }, // 不分组
]; // 分组选项结束

const schedulePopover = ref<{
  taskId: string; // 当前打开时间浮层的任务 ID
  field: 'start' | 'due'; // 点击的是开始时间还是截止时间列
  rect: { left: number; top: number; bottom: number; width: number }; // 锚点坐标
} | null>(null); // 单元格时间/提醒悬浮选择器状态

const listPopover = ref<{
  taskId: string; // 当前打开清单浮层的任务 ID
  rect: { left: number; top: number; bottom: number; width: number }; // 锚点坐标
} | null>(null); // 单元格所属清单悬浮选择器状态

const createdInfoPopover = ref<{
  taskId: string; // 点击创建时间单元格的任务 ID
  createdAt: number; // 创建时间戳
  updatedAt: number; // 最后更新时间戳
  rect: { left: number; top: number; bottom: number }; // 锚点坐标
} | null>(null); // 创建时间完整详情浮层状态

const listMap = computed(() => { // 构建清单 ID -> 清单对象查找表
  const map = new Map<string, TaskListItem>(); // 初始化映射
  for (const list of props.lists) map.set(list.id, list); // 填充清单
  return map; // 返回查找表
}); // listMap 结束

const taskMap = computed(() => { // 构建任务 ID -> 任务对象查找表
  const map = new Map<string, TaskItem>(); // 初始化映射
  for (const t of props.tasks) map.set(t.id, t); // 填充任务
  return map; // 返回查找表
}); // taskMap 结束

const activeScheduleTask = computed<TaskItem | null>(() => { // 当前时间浮层对应的最新任务对象
  return schedulePopover.value ? (taskMap.value.get(schedulePopover.value.taskId) ?? null) : null; // 实时同步最新数据
}); // activeScheduleTask 结束

const activeListTask = computed<TaskItem | null>(() => { // 当前清单浮层对应的最新任务对象
  return listPopover.value ? (taskMap.value.get(listPopover.value.taskId) ?? null) : null; // 实时同步最新数据
}); // activeListTask 结束

const scopeHeading = computed<string>(() => { // 计算当前侧栏范围的主标题
  if (props.scope === 'mine') return '我负责的'; // 个人全部
  if (props.scope === 'today') return '今天到期'; // 今日到期
  if (props.scope === 'overdue') return '已逾期'; // 已逾期
  if (props.scope === 'completed') return '已完成'; // 已完成
  if (props.scope.startsWith('list:')) { // 清单范围
    return listMap.value.get(props.scope.slice(5))?.name ?? '任务清单'; // 清单名称
  } // 清单判断结束
  return '我负责的'; // 兜底标题
}); // scopeHeading 结束

const archivedListIdSet = computed<Set<string>>(() => { // 提取已归档清单编号集合供常规范围排除（TASK-08）
  return buildArchivedListIdSet(props.lists); // 计算已归档清单集合
});

const scopedTasks = computed<TaskItem[]>(() => { // 列表与仪表盘共用的侧栏范围过滤结果
  return props.tasks.filter((t) => matchesTaskScope(t, props.scope, props.nowMs, archivedListIdSet.value)); // 复用同一套范围逻辑（排除已归档清单）
}); // scopedTasks 结束

const dashboardStats = computed(() => { // 计算仪表盘指标（忽略列表临时搜索与状态筛选）
  return computeTaskDashboardStats(props.tasks, props.lists, props.scope, props.nowMs); // 计算统计
}); // dashboardStats 结束

const donutRingStyle = computed<Record<string, string>>(() => { // 计算三段互斥环图的 conic-gradient 百分比
  const { total, completed, overdue } = dashboardStats.value; // 解构统计数
  if (total === 0) return { '--done': '0%', '--open': '0%' }; // 空集全零
  const donePct = (completed * 100) / total; // 已完成终点百分比
  const openEndPct = ((total - overdue) * 100) / total; // 待办未逾期终点百分比
  return { '--done': `${donePct}%`, '--open': `${openEndPct}%` }; // 返回 CSS 变量
}); // donutRingStyle 结束

const groupedRows = computed<Array<{ key: string; label: string; items: TaskItem[] }>>(() => { // 计算列表页过滤、排序与分组后的行数据
  const keyword = props.searchQuery.trim().toLowerCase(); // 清洗搜索关键词
  const filtered = scopedTasks.value // 应用状态筛选与标题/说明/负责人检索（TASK-05）
    .filter((t) => matchesTaskStatusFilter(t, props.statusFilter, props.nowMs)) // 状态过滤
    .filter((t) => { // 同时匹配标题、说明与负责人（TASK-05）
      if (!keyword) return true;
      return (
        t.title.toLowerCase().includes(keyword)
        || (t.description ?? '').toLowerCase().includes(keyword)
        || (t.assignee ?? '').toLowerCase().includes(keyword)
      );
    })
    .sort((a, b) => { // 支持按创建时间排序，按截止时间时未完成优先、逾期优先（TASK-05）
      if (createdSortOrder.value === 'desc') return b.createdAt - a.createdAt; // 最新创建在前
      if (createdSortOrder.value === 'asc') return a.createdAt - b.createdAt; // 最早创建在前
      const aDone = a.completedAt !== null ? 1 : 0; // 未完成优先于已完成（TASK-05）
      const bDone = b.completedAt !== null ? 1 : 0; // 未完成优先于已完成
      if (aDone !== bDone) return aDone - bDone; // 未完成排前
      const aLate = isTaskOverdue(a, props.nowMs) ? 0 : 1; // 逾期优先权
      const bLate = isTaskOverdue(b, props.nowMs) ? 0 : 1; // 逾期优先权
      if (aLate !== bLate) return aLate - bLate; // 已逾期排在最前
      const diff = getTaskSortDueMs(a) - getTaskSortDueMs(b); // 截止时间升序
      if (diff !== 0) return diff; // 截止时间不同按升序
      return b.createdAt - a.createdAt; // 同截止时间按最新创建在前
    }); // 排序结束

  if (props.groupMode === 'none') { // 不分组模式
    return filtered.length ? [{ key: 'all', label: '全部任务', items: filtered }] : []; // 非空返回单组
  } // 不分组结束

  if (props.groupMode === 'list') { // 按清单分组模式
    return props.lists // 按清单顺序组装
      .map((list) => ({ // 过滤对应清单任务
        key: list.id, // 分组键
        label: list.name, // 清单名
        items: filtered.filter((t) => t.listId === list.id), // 命中任务
      })) // 映射结束
      .filter((group) => group.items.length > 0); // 隐藏空组
  } // 清单分组结束

  const dueLabels = ['已逾期', '今天', '即将到期', '未设置时间', '已完成']; // 按截止时间五组标题
  return dueLabels // 按固定顺序分桶
    .map((label, bucketIdx) => ({ // 过滤对应分桶
      key: `bucket_${bucketIdx}`, // 分桶键
      label, // 分组标题
      items: filtered.filter((t) => getTaskDueBucket(t, props.nowMs) === bucketIdx), // 命中任务
    })) // 映射结束
    .filter((group) => group.items.length > 0); // 隐藏空组
}); // groupedRows 结束

/**
 * 判断任务截止单元格的语义高亮类（未完成逾期红色，今天未逾期蓝色）
 */
function dueCellClass(task: TaskItem): string { // 定义截止单元格样式类函数
  if (isTaskOverdue(task, props.nowMs)) return 'is-late'; // 逾期红字
  if (getTaskDueBucket(task, props.nowMs) === 1) return 'is-today'; // 今日待办蓝字
  return ''; // 普通色
} // 样式类函数结束

/**
 * 判断任务当前是否存在有效待触发提醒（用于截止时间旁显示铃铛图标）
 */
function hasActiveReminder(task: TaskItem): boolean { // 定义有效提醒判断函数
  return task.completedAt === null && Boolean(task.reminder) && task.reminder?.preset !== 'none' && task.reminder?.status !== 'cancelled'; // 排除已完成与已取消
} // 判断结束

/**
 * 格式化创建时间列为简短中文日期时间（如 2026年12月29日 20:46）
 */
function formatCreatedShort(ms: number): string { // 定义创建时间简短格式化函数
  const d = new Date(ms); // 构造本地日期
  const hh = String(d.getHours()).padStart(2, '0'); // 两位小时
  const mm = String(d.getMinutes()).padStart(2, '0'); // 两位分钟
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}`; // 返回年月日时分
} // 格式化结束

/**
 * 格式化完整精确时间戳供点击创建时间单元格展示
 */
function formatCreatedFull(ms: number): string { // 定义精确时间格式化函数
  const d = new Date(ms); // 构造本地日期
  const pad = (n: number) => String(n).padStart(2, '0'); // 两位补零
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; // 返回精确到秒
} // 精确格式化结束

/**
 * 点击“创建时间”表头循环切换排序方式（默认 -> 最新创建在前 -> 最早创建在前）
 */
function handleToggleCreatedSort(): void { // 定义创建时间排序切换函数
  if (createdSortOrder.value === 'none') createdSortOrder.value = 'desc'; // 首次点击最新在前
  else if (createdSortOrder.value === 'desc') createdSortOrder.value = 'asc'; // 二次点击最早在前
  else createdSortOrder.value = 'none'; // 三次恢复默认排序
} // 排序切换结束

/**
 * 点击“新建任务”按钮，在列表顶部展开行内新建输入行并自动聚焦（不弹窗）
 */
async function handleOpenInlineCreate(): Promise<void> { // 定义展开行内新建函数
  closeAllPopovers(); // 先关闭其他单元格浮层
  inlineCreateOpen.value = true; // 展示顶部新增行
  inlineCreateTitle.value = ''; // 重置输入
  await nextTick(); // 等待输入框挂载
  inlineCreateInputRef.value?.focus(); // 自动聚焦输入
} // 展开新建结束

/**
 * 提交顶部新增行（回车或失焦有内容时立即写入任务）
 */
function commitInlineCreate(keepOpen = false): void { // 定义提交行内新建函数
  const trimmed = inlineCreateTitle.value.trim(); // 清洗标题
  if (trimmed) { // 有内容则新建任务
    emit('quick-create', trimmed); // 派发新建事件
    inlineCreateTitle.value = ''; // 清空输入
  } // 判断结束
  if (!keepOpen) inlineCreateOpen.value = false; // 非连续输入时收起新增行
} // 提交新建结束

/**
 * 启动指定任务的行内标题编辑（蓝色焦点框直接修改，不弹窗）
 */
async function startEditTitle(task: TaskItem): Promise<void> { // 定义启动行内标题编辑函数
  closeAllPopovers(); // 关闭浮层
  editingTitleTaskId.value = task.id; // 锁定编辑任务 ID
  editingTitleValue.value = task.title; // 填充原标题
  await nextTick(); // 等待输入框渲染
  const input = document.querySelector<HTMLInputElement>('.tasks-inline-title-input'); // 定位激活输入框
  input?.focus(); // 聚焦
  input?.select(); // 全选方便直接改写
} // 启动编辑结束

/**
 * 提交行内标题修改
 */
function commitEditTitle(task: TaskItem): void { // 定义提交行内标题函数
  if (editingTitleTaskId.value !== task.id) return; // 非当前编辑项跳过
  const trimmed = editingTitleValue.value.trim(); // 清洗标题
  editingTitleTaskId.value = null; // 退出编辑态
  if (trimmed && trimmed !== task.title) { // 有实质修改时落盘
    emit('update-task', { taskId: task.id, data: { title: trimmed } }); // 派发更新
  } // 变更判断结束
} // 提交标题结束

/**
 * 打开开始时间或截止时间的单元格悬浮日历选择器
 */
function openSchedulePopover(task: TaskItem, field: 'start' | 'due', event: MouseEvent): void { // 定义打开时间浮层函数
  const el = event.currentTarget as HTMLElement | null; // 读取点击单元格
  if (!el) return; // 防空
  const rect = el.getBoundingClientRect(); // 获取视口坐标
  editingTitleTaskId.value = null; // 退出标题编辑
  listPopover.value = null; // 关闭清单浮层
  createdInfoPopover.value = null; // 关闭创建时间浮层
  schedulePopover.value = { // 打开日历选择器
    taskId: task.id, // 任务 ID
    field, // 初始聚焦字段
    rect: { left: rect.left, top: rect.top, bottom: rect.bottom, width: rect.width }, // 锚点坐标
  }; // 状态更新结束
} // 打开时间浮层结束

/**
 * 直接点击开始/截止单元格右侧的叉号清除该时间字段
 */
function clearSingleDateField(task: TaskItem, field: 'start' | 'due'): void { // 定义单列快速清除函数
  if (field === 'start') { // 清除开始时间
    emit('update-task', { taskId: task.id, data: { startAt: null, startDate: null } }); // 提交清除
  } else { // 清除截止时间并同步清除提醒
    emit('update-task', { taskId: task.id, data: { dueAt: null, dueDate: null, reminderPreset: 'none', reminderTriggerAt: null } }); // 提交清除
  } // 分支结束
} // 单列清除结束

/**
 * 打开所属清单的单元格悬浮选择器
 */
function openListPopover(task: TaskItem, event: MouseEvent): void { // 定义打开清单浮层函数
  const el = event.currentTarget as HTMLElement | null; // 读取单元格元素
  if (!el) return; // 防空
  const rect = el.getBoundingClientRect(); // 获取坐标
  editingTitleTaskId.value = null; // 退出标题编辑
  schedulePopover.value = null; // 关闭时间浮层
  createdInfoPopover.value = null; // 关闭创建时间浮层
  listPopover.value = { // 打开清单浮层
    taskId: task.id, // 任务 ID
    rect: { left: rect.left, top: rect.top, bottom: rect.bottom, width: rect.width }, // 锚点坐标
  }; // 状态更新结束
} // 打开清单浮层结束

/**
 * 点击创建时间单元格，展开紧凑浮层显示精确创建与更新时间
 */
function openCreatedInfoPopover(task: TaskItem, event: MouseEvent): void { // 定义打开创建时间详情函数
  const el = event.currentTarget as HTMLElement | null; // 读取单元格元素
  if (!el) return; // 防空
  const rect = el.getBoundingClientRect(); // 读取坐标
  schedulePopover.value = null; // 关闭时间浮层
  listPopover.value = null; // 关闭清单浮层
  if (createdInfoPopover.value?.taskId === task.id) { // 再次点击同一行则收起
    createdInfoPopover.value = null; // 收起
    return; // 结束
  } // 切换结束
  createdInfoPopover.value = { // 展开创建时间详情
    taskId: task.id, // 任务 ID
    createdAt: task.createdAt, // 创建时间
    updatedAt: task.updatedAt, // 更新时间
    rect: { left: rect.left, top: rect.top, bottom: rect.bottom }, // 锚点坐标
  }; // 状态更新结束
} // 打开创建时间详情结束

/**
 * 关闭所有单元格内联浮层
 */
function closeAllPopovers(): void { // 定义关闭全部浮层函数
  schedulePopover.value = null; // 关闭时间浮层
  listPopover.value = null; // 关闭清单浮层
  createdInfoPopover.value = null; // 关闭创建时间浮层
} // 关闭结束

/**
 * 在仪表盘点击指标卡时清除搜索并携带对应状态筛选返回列表视图
 */
function handleDrilldown(filter: TaskStatusFilter): void { // 定义指标下钻函数
  emit('update:searchQuery', ''); // 清除搜索条件
  emit('update:statusFilter', filter); // 设置目标状态筛选
  emit('update:activeTab', 'list'); // 切回列表页签
} // 下钻结束

/**
 * 列表底部输入框按回车快速新建任务
 */
function handleQuickSubmit(event: KeyboardEvent): void { // 定义底部快捷建任务函数
  if (event.isComposing) return; // 避免输入法选词误提交
  const trimmed = quickTitle.value.trim(); // 清洗标题
  if (!trimmed) return; // 空标题忽略
  emit('quick-create', trimmed); // 派发快捷创建事件
  quickTitle.value = ''; // 清空输入框
} // 底部建任务结束

/**
 * 聚焦列表搜索框（若当前在仪表盘页签则先切回列表）
 */
async function focusSearch(): Promise<void> { // 定义外部聚焦搜索框方法
  if (props.activeTab !== 'list') emit('update:activeTab', 'list'); // 切回列表
  await nextTick(); // 等待输入框挂载
  searchInputRef.value?.focus(); // 聚焦搜索框
} // 聚焦结束

/**
 * 滚动定位并高亮指定任务行（供提醒弹窗/提醒中心点击“查看任务”调用）
 */
async function focusTaskRow(taskId: string): Promise<void> { // 定义任务行定位高亮方法
  if (props.activeTab !== 'list') emit('update:activeTab', 'list'); // 确保在列表页签
  highlightedTaskId.value = taskId; // 设置高亮行
  await nextTick(); // 等待列表渲染
  const rowEl = document.querySelector<HTMLElement>(`[data-task-row-id="${taskId}"]`); // 查找任务行 DOM
  rowEl?.scrollIntoView({ behavior: 'smooth', block: 'center' }); // 平滑滚动至视口中央
  window.setTimeout(() => { // 2.5 秒后自然淡出高亮
    if (highlightedTaskId.value === taskId) highlightedTaskId.value = null; // 取消高亮
  }, 2500); // 定时器结束
} // 定位高亮结束

defineExpose({ focusSearch, focusTaskRow }); // 暴露给 App.vue 调用
</script>

<template>
  <section class="tasks-workspace" @click="createdInfoPopover = null">
    <header class="tasks-header">
      <div class="tasks-header-left">
        <button
          type="button"
          :class="['topbar-icon-btn', { 'is-active': sidebarOpen }]"
          :title="sidebarOpen ? '收起任务目录' : '展开任务目录'"
          @click="emit('toggle-sidebar')"
        >
          <PanelLeft :size="16" />
        </button>
        <h2 class="tasks-heading">{{ scopeHeading }}</h2>
      </div>

      <div class="tasks-header-right">
        <button
          type="button"
          class="topbar-icon-btn"
          :title="theme === 'light' ? '切换到暗黑模式' : '切换到浅色模式'"
          @click="emit('toggle-theme')"
        >
          <Moon v-if="theme === 'light'" :size="16" />
          <Sun v-else :size="16" />
        </button>

        <button type="button" class="tasks-ghost-btn" @click="emit('open-reminder-center')">
          <Bell :size="15" />
          <span>提醒中心</span>
          <span v-if="unreadReminderCount > 0" class="tasks-unread-badge">{{ unreadReminderCount }}</span>
        </button>
      </div>
    </header>

    <nav class="tasks-subtabs" aria-label="任务视图切换">
      <button
        type="button"
        :class="['tasks-subtab-btn', { 'is-chosen': activeTab === 'list' }]"
        @click="emit('update:activeTab', 'list')"
      >
        <ListTodo :size="15" />
        <span>列表</span>
      </button>
      <button
        type="button"
        :class="['tasks-subtab-btn', { 'is-chosen': activeTab === 'dashboard' }]"
        @click="emit('update:activeTab', 'dashboard')"
      >
        <PieChart :size="15" />
        <span>仪表盘</span>
      </button>
    </nav>

    <div :class="['tasks-panel', { 'is-stats': activeTab === 'dashboard' }]">
      <template v-if="activeTab === 'dashboard'">
        <div class="tasks-stats-grid">
          <button type="button" class="tasks-kpi-card" style="--kpi-ink: var(--text-primary)" @click="handleDrilldown('all')">
            <span class="tasks-kpi-label">全部任务</span>
            <strong class="tasks-kpi-value">{{ dashboardStats.total }}</strong>
          </button>
          <button type="button" class="tasks-kpi-card" style="--kpi-ink: #159a62" @click="handleDrilldown('completed')">
            <span class="tasks-kpi-label">已完成</span>
            <strong class="tasks-kpi-value">{{ dashboardStats.completed }}</strong>
          </button>
          <button type="button" class="tasks-kpi-card" style="--kpi-ink: #d48508" @click="handleDrilldown('open')">
            <span class="tasks-kpi-label">未完成</span>
            <strong class="tasks-kpi-value">{{ dashboardStats.open }}</strong>
          </button>
          <button type="button" class="tasks-kpi-card" style="--kpi-ink: #df454c" @click="handleDrilldown('overdue')">
            <span class="tasks-kpi-label">已逾期</span>
            <strong class="tasks-kpi-value">{{ dashboardStats.overdue }}</strong>
          </button>

          <div class="tasks-chart-card">
            <h3>清单完成进度</h3>
            <div v-if="dashboardStats.listProgress.length === 0" class="tasks-empty-muted">当前范围暂无任务</div>
            <div v-else class="tasks-progress-list">
              <div v-for="entry in dashboardStats.listProgress" :key="entry.list.id" class="tasks-progress-row">
                <div class="tasks-progress-meta">
                  <span class="task-list-dot" :style="{ backgroundColor: entry.list.color }" />
                  <span class="tasks-progress-name">{{ entry.list.name }}</span>
                  <em class="tasks-progress-ratio">{{ entry.done }} / {{ entry.total }}</em>
                </div>
                <progress class="tasks-progress-bar" :max="entry.total" :value="entry.done" />
              </div>
            </div>
          </div>

          <div class="tasks-chart-card">
            <h3>任务状态分布</h3>
            <template v-if="dashboardStats.total > 0">
              <div class="tasks-donut-ring" :style="donutRingStyle">
                <span>{{ dashboardStats.completionRate }}%</span>
              </div>
              <div class="tasks-donut-legend">
                <span>完成率 · 已完成 {{ dashboardStats.completed }}</span>
                <span>待办未逾期 {{ dashboardStats.openNotOverdue }}</span>
                <span>已逾期 {{ dashboardStats.overdue }}</span>
              </div>
            </template>
            <div v-else class="tasks-empty-muted">当前范围暂无任务</div>
          </div>
        </div>
      </template>

      <template v-else>
        <div class="tasks-toolbar">
          <button type="button" class="tasks-primary-btn" @click="handleOpenInlineCreate">
            <Plus :size="15" />
            <span>新建任务</span>
          </button>

          <!-- 状态筛选全局统一下拉框 -->
          <LarkSelect
            :model-value="statusFilter"
            :options="STATUS_FILTER_OPTIONS"
            variant="pill"
            :active="statusFilter !== 'all'"
            aria-label="任务状态"
            @update:model-value="emit('update:statusFilter', $event as TaskStatusFilter)"
          >
            <template #icon><ListChecks :size="15" /></template>
          </LarkSelect>

          <!-- 分组方式全局统一下拉框 -->
          <LarkSelect
            :model-value="groupMode"
            :options="GROUP_MODE_OPTIONS"
            variant="pill"
            :active="groupMode !== 'due'"
            aria-label="分组方式"
            @update:model-value="emit('update:groupMode', $event as TaskGroupMode)"
          >
            <template #icon><Layers :size="15" /></template>
          </LarkSelect>

          <input
            ref="searchInputRef"
            :value="searchQuery"
            type="search"
            class="tasks-search-input"
            placeholder="搜索任务"
            @input="emit('update:searchQuery', ($event.target as HTMLInputElement).value)"
          />
        </div>

        <div class="tasks-table-head">
          <span>任务标题</span>
          <span class="tasks-head-col"><Clock :size="13" /> 开始时间</span>
          <span class="tasks-head-col"><Calendar :size="13" /> 截止时间</span>
          <span class="tasks-head-col"><Tag :size="13" /> 所属清单</span>
          <button
            type="button"
            :class="['tasks-head-sort-btn', { 'is-sorted': createdSortOrder !== 'none' }]"
            title="点击按创建时间排序"
            @click="handleToggleCreatedSort"
          >
            <Calendar :size="13" />
            <span>创建时间</span>
            <ArrowUpDown :size="12" />
            <span v-if="createdSortOrder !== 'none'" class="tasks-sort-badge">
              {{ createdSortOrder === 'desc' ? '新→旧' : '旧→新' }}
            </span>
          </button>
          <span class="tasks-head-action-col" />
        </div>

        <!-- 点击“新建任务”按钮后在列表顶部直接展开的新增行（不弹窗） -->
        <article v-if="inlineCreateOpen" class="tasks-row tasks-inline-create-row">
          <div class="tasks-title-cell is-editing">
            <span class="tasks-checkbox-placeholder" />
            <input
              ref="inlineCreateInputRef"
              v-model="inlineCreateTitle"
              type="text"
              class="tasks-inline-title-input"
              maxlength="100"
              placeholder="输入任务标题后按回车保存，Esc 取消"
              @keydown.enter.prevent="(e) => !e.isComposing && commitInlineCreate(false)"
              @keydown.escape.prevent="inlineCreateOpen = false; inlineCreateTitle = ''"
              @blur="commitInlineCreate(false)"
            />
          </div>
          <span class="tasks-cell-muted">—</span>
          <span class="tasks-cell-muted">—</span>
          <span class="tasks-cell-muted">默认清单</span>
          <span class="tasks-cell-muted">刚刚</span>
          <span />
        </article>

        <div v-if="groupedRows.length === 0 && !inlineCreateOpen" class="tasks-empty-row">没有符合条件的任务</div>

        <details v-for="group in groupedRows" :key="group.key" class="tasks-group" open>
          <summary class="tasks-group-summary">
            <span>{{ group.label }}</span>
            <small>{{ group.items.length }}</small>
          </summary>

          <article
            v-for="task in group.items"
            :key="task.id"
            :data-task-row-id="task.id"
            :class="['tasks-row', { 'is-highlighted': highlightedTaskId === task.id }]"
          >
            <!-- 任务标题列：点击直接行内编辑 -->
            <div :class="['tasks-title-cell', { 'is-editing': editingTitleTaskId === task.id }]">
              <input
                type="checkbox"
                class="tasks-checkbox"
                aria-label="切换完成状态"
                :checked="task.completedAt !== null"
                @change="emit('toggle-complete', { task, completed: ($event.target as HTMLInputElement).checked })"
              />
              <input
                v-if="editingTitleTaskId === task.id"
                v-model="editingTitleValue"
                type="text"
                class="tasks-inline-title-input"
                maxlength="100"
                @keydown.enter.prevent="(e) => !e.isComposing && commitEditTitle(task)"
                @keydown.escape.prevent="editingTitleTaskId = null"
                @blur="commitEditTitle(task)"
              />
              <button v-else type="button" class="tasks-title-btn" @click="startEditTitle(task)">
                <del v-if="task.completedAt !== null">{{ task.title }}</del>
                <span v-else>{{ task.title }}</span>
              </button>
            </div>

            <!-- 开始时间列：点击展开单元格日历浮层，悬浮可一键清除 -->
            <div
              :class="[
                'tasks-editable-cell',
                { 'is-cell-active': schedulePopover?.taskId === task.id && schedulePopover?.field === 'start' },
              ]"
              @click.stop="openSchedulePopover(task, 'start', $event)"
            >
              <span class="tasks-cell-text">
                {{ formatTaskScheduleCell({ isAllDay: task.isAllDay, ms: task.startAt, dateStr: task.startDate }, nowMs) }}
              </span>
              <button
                v-if="task.startAt !== null || task.startDate"
                type="button"
                class="tasks-cell-clear-btn"
                title="清除开始时间"
                @click.stop="clearSingleDateField(task, 'start')"
              >
                <X :size="12" />
              </button>
            </div>

            <!-- 截止时间列（附带提醒铃铛）：点击展开单元格日历与提醒浮层 -->
            <div
              :class="[
                'tasks-editable-cell',
                dueCellClass(task),
                { 'is-cell-active': schedulePopover?.taskId === task.id && schedulePopover?.field === 'due' },
              ]"
              @click.stop="openSchedulePopover(task, 'due', $event)"
            >
              <span class="tasks-cell-text">
                {{ formatTaskScheduleCell({ isAllDay: task.isAllDay, ms: task.dueAt, dateStr: task.dueDate }, nowMs) }}
              </span>
              <Bell v-if="hasActiveReminder(task)" :size="13" class="tasks-inline-bell" title="已设置到期提醒" />
              <button
                v-if="task.dueAt !== null || task.dueDate"
                type="button"
                class="tasks-cell-clear-btn"
                title="清除截止时间与提醒"
                @click.stop="clearSingleDateField(task, 'due')"
              >
                <X :size="12" />
              </button>
            </div>

            <!-- 所属清单列：点击展开单元格搜索/新建清单浮层 -->
            <div
              :class="[
                'tasks-editable-cell',
                { 'is-cell-active': listPopover?.taskId === task.id },
              ]"
              @click.stop="openListPopover(task, $event)"
            >
              <span class="tasks-list-pill">
                <span
                  class="task-list-dot"
                  :style="{ backgroundColor: listMap.get(task.listId)?.color ?? '#4177f7' }"
                />
                <span class="tasks-list-name">{{ listMap.get(task.listId)?.name ?? '默认清单' }}</span>
              </span>
            </div>

            <!-- 创建时间列：点击展示精确创建与更新时刻 -->
            <button
              type="button"
              class="tasks-created-cell"
              :title="`创建于 ${formatCreatedFull(task.createdAt)}`"
              @click.stop="openCreatedInfoPopover(task, $event)"
            >
              {{ formatCreatedShort(task.createdAt) }}
            </button>

            <!-- 行尾悬停删除按钮 -->
            <button
              type="button"
              class="tasks-row-delete-btn"
              title="删除任务"
              @click.stop="emit('delete-task', task.id)"
            >
              <Trash2 :size="14" />
            </button>
          </article>
        </details>

        <div class="tasks-quick-add">
          <Plus :size="16" class="tasks-quick-plus" />
          <input
            v-model="quickTitle"
            type="text"
            class="tasks-quick-input"
            maxlength="100"
            placeholder="新建任务，输入标题后按回车"
            @keydown.enter="handleQuickSubmit"
          />
        </div>
      </template>
    </div>

    <!-- 单元格悬浮日历 + 具体时间 + 到期提醒选择器 -->
    <TaskSchedulePopover
      v-if="schedulePopover && activeScheduleTask"
      :task="activeScheduleTask"
      :anchor-rect="schedulePopover.rect"
      :initial-field="schedulePopover.field"
      @close="schedulePopover = null"
      @save="emit('update-task', $event)"
    />

    <!-- 单元格悬浮所属清单搜索/新建选择器 -->
    <TaskListPopover
      v-if="listPopover && activeListTask"
      :task-id="activeListTask.id"
      :current-list-id="activeListTask.listId"
      :lists="lists"
      :anchor-rect="listPopover.rect"
      @close="listPopover = null"
      @select="emit('update-task', { taskId: $event.taskId, data: { listId: $event.listId } })"
      @create-and-select="emit('create-and-assign-list', $event)"
    />

    <!-- 点击创建时间单元格展示精确时间戳浮层 -->
    <div
      v-if="createdInfoPopover"
      class="task-inline-popover task-created-popover"
      :style="{
        left: `${Math.min(createdInfoPopover.rect.left, 900)}px`,
        top: `${createdInfoPopover.rect.bottom + 6}px`,
      }"
      @click.stop
    >
      <div class="task-created-row">
        <span>创建时间</span>
        <strong>{{ formatCreatedFull(createdInfoPopover.createdAt) }}</strong>
      </div>
      <div class="task-created-row">
        <span>最近更新</span>
        <strong>{{ formatCreatedFull(createdInfoPopover.updatedAt) }}</strong>
      </div>
    </div>
  </section>
</template>
