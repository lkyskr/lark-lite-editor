<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'; // 引入 Vue 组合式 API
import {
  Bell, // 提醒中心铃铛图标
  Plus, // 新建任务加号图标
  ListTodo, // 列表页签图标
  PieChart, // 仪表盘页签图标
  PanelLeft, // 侧栏展开折叠图标
  Sun, // 浅色模式图标
  Moon, // 暗黑模式图标
} from 'lucide-vue-next'; // 引入 Lucide 图标库
import type {
  TaskGroupMode, // 分组模式类型
  TaskItem, // 任务类型
  TaskListItem, // 清单类型
  TaskScopeKey, // 侧栏范围类型
  TaskStatusFilter, // 状态筛选类型
  TaskSubTab, // 内部页签类型
} from '../types/task'; // 引入任务类型定义
import {
  computeTaskDashboardStats, // 仪表盘指标计算函数
  formatTaskScheduleCell, // 时间单元格格式化函数
  getReminderPresetLabel, // 提醒文案函数
  getTaskDueBucket, // 截止分组函数
  getTaskSortDueMs, // 默认排序截止时间函数
  isTaskOverdue, // 逾期判断函数
  matchesTaskScope, // 范围匹配函数
  matchesTaskStatusFilter, // 状态匹配函数
} from '../utils/taskHelpers'; // 引入任务业务辅助函数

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
  (e: 'open-create-modal'): void; // 打开新建任务弹窗
  (e: 'open-edit-modal', task: TaskItem): void; // 打开任务详情编辑弹窗
  (e: 'toggle-complete', payload: { task: TaskItem; completed: boolean }): void; // 勾选完成或重开任务
  (e: 'quick-create', title: string): void; // 列表底部回车快速建任务
}>(); // Emits 结束

const quickTitle = ref(''); // 行尾快捷新建输入框内容
const searchInputRef = ref<HTMLInputElement | null>(null); // 搜索输入框引用（供一级栏搜索按钮与 Ctrl+K 聚焦）

const listMap = computed(() => { // 构建清单 ID -> 清单对象查找表
  const map = new Map<string, TaskListItem>(); // 初始化映射
  for (const list of props.lists) map.set(list.id, list); // 填充清单
  return map; // 返回查找表
}); // listMap 结束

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

const scopedTasks = computed<TaskItem[]>(() => { // 列表与仪表盘共用的侧栏范围过滤结果
  return props.tasks.filter((t) => matchesTaskScope(t, props.scope, props.nowMs)); // 复用同一套范围逻辑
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
  const filtered = scopedTasks.value // 应用状态筛选与标题检索
    .filter((t) => matchesTaskStatusFilter(t, props.statusFilter, props.nowMs)) // 状态过滤
    .filter((t) => !keyword || t.title.toLowerCase().includes(keyword)) // 标题过滤
    .sort((a, b) => { // 默认按截止时间升序、已逾期优先、无截止排最后
      const aLate = isTaskOverdue(a, props.nowMs) ? 0 : 1; // 逾期优先权
      const bLate = isTaskOverdue(b, props.nowMs) ? 0 : 1; // 逾期优先权
      if (aLate !== bLate) return aLate - bLate; // 已逾期排在最前
      const diff = getTaskSortDueMs(a) - getTaskSortDueMs(b); // 截止时间升序
      if (diff !== 0) return diff; // 截止时间不同按升序
      return a.createdAt - b.createdAt; // 同截止时间按创建时间稳定排序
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
 * 格式化任务提醒列展示文案（仅未完成且有有效提醒时展示）
 */
function reminderCellText(task: TaskItem): string { // 定义提醒单元格文案函数
  if (task.completedAt !== null || !task.reminder || task.reminder.preset === 'none') return '—'; // 已完成或无提醒占位
  if (task.reminder.status === 'cancelled') return '—'; // 已取消占位
  return getReminderPresetLabel(task.reminder.preset); // 返回预设中文文案
} // 提醒文案结束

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
function handleQuickSubmit(event: KeyboardEvent): void { // 定义快捷建任务处理函数
  if (event.isComposing) return; // 避免中文输入法选词回车误提交
  const trimmed = quickTitle.value.trim(); // 清洗标题
  if (!trimmed) return; // 空标题忽略
  emit('quick-create', trimmed); // 派发快捷创建事件
  quickTitle.value = ''; // 清空输入框等待下一条
} // 快捷建任务结束

/**
 * 聚焦列表搜索框（若当前在仪表盘页签则先切回列表）
 */
async function focusSearch(): Promise<void> { // 定义外部聚焦搜索框方法
  if (props.activeTab !== 'list') { // 在仪表盘时先切回列表
    emit('update:activeTab', 'list'); // 切换页签
  } // 判断结束
  await nextTick(); // 等待搜索输入框挂载
  searchInputRef.value?.focus(); // 聚焦输入框
} // 聚焦方法结束

defineExpose({ focusSearch }); // 暴露给 App.vue 响应一级栏搜索按钮与 Ctrl+K
</script>

<template>
  <section class="tasks-workspace">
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

        <button type="button" class="tasks-primary-btn" @click="emit('open-create-modal')">
          <Plus :size="15" />
          <span>新建任务</span>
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
          <select
            :value="statusFilter"
            class="tasks-select"
            aria-label="任务状态"
            @change="emit('update:statusFilter', ($event.target as HTMLSelectElement).value as TaskStatusFilter)"
          >
            <option value="all">全部状态</option>
            <option value="completed">已完成</option>
            <option value="open">未完成</option>
            <option value="overdue">已逾期</option>
          </select>

          <select
            :value="groupMode"
            class="tasks-select"
            aria-label="分组方式"
            @change="emit('update:groupMode', ($event.target as HTMLSelectElement).value as TaskGroupMode)"
          >
            <option value="due">按截止时间分组</option>
            <option value="list">按清单分组</option>
            <option value="none">不分组</option>
          </select>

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
          <span>开始时间</span>
          <span>截止时间</span>
          <span class="tasks-head-bell"><Bell :size="13" /> 提醒</span>
          <span>所属清单</span>
        </div>

        <div v-if="groupedRows.length === 0" class="tasks-empty-row">没有符合条件的任务</div>

        <details v-for="group in groupedRows" :key="group.key" class="tasks-group" open>
          <summary class="tasks-group-summary">
            <span>{{ group.label }}</span>
            <small>{{ group.items.length }}</small>
          </summary>

          <article v-for="task in group.items" :key="task.id" class="tasks-row">
            <div class="tasks-title-cell">
              <input
                type="checkbox"
                class="tasks-checkbox"
                aria-label="切换完成状态"
                :checked="task.completedAt !== null"
                @change="emit('toggle-complete', { task, completed: ($event.target as HTMLInputElement).checked })"
              />
              <button type="button" class="tasks-title-btn" @click="emit('open-edit-modal', task)">
                <del v-if="task.completedAt !== null">{{ task.title }}</del>
                <span v-else>{{ task.title }}</span>
              </button>
            </div>

            <span class="tasks-cell-muted">
              {{ formatTaskScheduleCell({ isAllDay: task.isAllDay, ms: task.startAt, dateStr: task.startDate }, nowMs) }}
            </span>

            <button
              type="button"
              :class="['tasks-cell-btn', dueCellClass(task)]"
              @click="emit('open-edit-modal', task)"
            >
              {{ formatTaskScheduleCell({ isAllDay: task.isAllDay, ms: task.dueAt, dateStr: task.dueDate }, nowMs) }}
            </button>

            <button
              type="button"
              class="tasks-cell-btn tasks-cell-muted"
              @click="emit('open-edit-modal', task)"
            >
              <Bell v-if="reminderCellText(task) !== '—'" :size="13" class="tasks-inline-bell" />
              <span>{{ reminderCellText(task) }}</span>
            </button>

            <span class="tasks-list-cell">
              <span
                class="task-list-dot"
                :style="{ backgroundColor: listMap.get(task.listId)?.color ?? '#4177f7' }"
              />
              <span class="tasks-list-name">{{ listMap.get(task.listId)?.name ?? '默认清单' }}</span>
            </span>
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
  </section>
</template>
