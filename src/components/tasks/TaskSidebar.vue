<script setup lang="ts">
import { computed, ref } from 'vue'; // 引入 Vue 组合式 API
import {
  User, // 我负责的图标
  Calendar, // 今天到期图标
  AlertCircle, // 已逾期图标
  CheckCircle2, // 已完成图标
  Plus, // 新建清单图标
  Pencil, // 重命名清单图标
  Archive, // 归档清单图标
  ArchiveRestore, // 取消归档图标
  MinusCircle, // 移除清单图标
  CheckSquare, // 任务品牌图标
  ChevronDown, // 归档分组展开箭头
} from 'lucide-vue-next'; // 引入 Lucide 图标
import ContextMenu, { type ContextMenuEntry } from '@/components/common/ContextMenu.vue'; // 引入全局通用右键菜单组件
import type { TaskItem, TaskListItem, TaskScopeKey } from '@/types/task'; // 引入任务类型
import { countTasksForScope } from '@/features/tasks/taskHelpers'; // 引入侧栏计数函数

const props = defineProps<{ // 声明任务侧栏接收的属性
  isOpen: boolean; // 模块目录是否展开
  tasks: TaskItem[]; // 全量任务数组
  lists: TaskListItem[]; // 全量清单数组
  activeScope: TaskScopeKey; // 当前激活侧栏范围
  nowMs: number; // 当前基准时间戳（用于跨点自动刷新计数）
}>(); // Props 结束

const emit = defineEmits<{ // 声明向上派发的侧栏事件
  (e: 'select-scope', scope: TaskScopeKey): void; // 切换任务范围
  (e: 'create-list'): void; // 新建任务清单
  (e: 'rename-list', list: TaskListItem): void; // 重命名任务清单
  (e: 'archive-list', payload: { list: TaskListItem; archived: boolean }): void; // 归档或取消归档清单
  (e: 'delete-list', list: TaskListItem): void; // 移除任务清单（任务迁入默认清单）
}>(); // Emits 结束

const contextMenu = ref<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null); // 右键菜单状态
const archivedExpanded = ref(false); // 已归档清单分组展开状态

const activeLists = computed<TaskListItem[]>(() => props.lists.filter((l) => !l.archived)); // 未归档的任务清单
const archivedLists = computed<TaskListItem[]>(() => props.lists.filter((l) => Boolean(l.archived))); // 已归档的任务清单

/**
 * 计算指定范围在侧栏显示的统计数字（除已完成外均为未完成数）
 */
function scopeCount(scope: TaskScopeKey): number { // 定义范围计数辅助函数
  return countTasksForScope(props.tasks, scope, props.nowMs, props.lists); // 调用统一计数逻辑并排除已归档清单（TASK-08）
} // 计数辅助结束

/**
 * 在任务清单项上右键弹出飞书风格操作菜单（重命名、归档/取消归档、移除）
 */
function handleListContextMenu(event: MouseEvent, list: TaskListItem): void { // 定义清单右键处理函数
  event.preventDefault(); // 阻止浏览器默认菜单
  event.stopPropagation(); // 阻止冒泡

  const items: ContextMenuEntry[] = [ // 按截图结构组装右键菜单
    {
      id: 'rename-list', // 重命名操作
      label: '重命名', // 文案
      icon: Pencil, // 铅笔图标
      onClick: () => emit('rename-list', list), // 触发重命名
    },
    { type: 'divider', id: 'div-1' }, // 分割线
    {
      id: 'archive-list', // 归档/取消归档操作
      label: list.archived ? '取消归档' : '归档', // 动态文案
      icon: list.archived ? ArchiveRestore : Archive, // 归档图标
      onClick: () => emit('archive-list', { list, archived: !list.archived }), // 切换归档态
    },
    {
      id: 'remove-list', // 移除清单操作
      label: list.isDefault ? '移除（默认清单不可移除）' : '移除', // 明确提示默认清单保护
      icon: MinusCircle, // 圆圈减号图标（复刻截图）
      danger: !list.isDefault, // 可移除项标红
      disabled: list.isDefault, // 默认清单禁用移除
      onClick: () => emit('delete-list', list), // 触发删除并迁移任务
    },
  ]; // 菜单项结束

  contextMenu.value = { x: event.clientX, y: event.clientY, items }; // 在鼠标处弹出菜单
} // 右键处理结束
</script>

<template>
  <aside v-if="isOpen" class="task-sidebar">
    <div class="task-sidebar-head">
      <div class="task-sidebar-brand">
        <span class="task-brand-badge"><CheckSquare :size="16" /></span>
        <span>任务</span>
      </div>
    </div>

    <div class="task-sidebar-scroll">
      <button
        type="button"
        :class="['task-nav-btn', { 'is-active': activeScope === 'all' }]"
        @click="emit('select-scope', 'all')"
      >
        <User :size="16" class="task-nav-icon" />
        <span class="task-nav-label">全部任务</span>
        <em class="task-nav-count">{{ scopeCount('all') }}</em>
      </button>

      <button
        type="button"
        :class="['task-nav-btn', { 'is-active': activeScope === 'mine' }]"
        @click="emit('select-scope', 'mine')"
      >
        <User :size="16" class="task-nav-icon" />
        <span class="task-nav-label">我负责的</span>
        <em class="task-nav-count">{{ scopeCount('mine') }}</em>
      </button>

      <div class="task-sidebar-section">快速访问</div>

      <button
        type="button"
        :class="['task-nav-btn', { 'is-active': activeScope === 'today' }]"
        @click="emit('select-scope', 'today')"
      >
        <Calendar :size="16" class="task-nav-icon" />
        <span class="task-nav-label">今天到期</span>
        <em class="task-nav-count">{{ scopeCount('today') }}</em>
      </button>

      <button
        type="button"
        :class="['task-nav-btn', { 'is-active': activeScope === 'overdue' }]"
        @click="emit('select-scope', 'overdue')"
      >
        <AlertCircle :size="16" class="task-nav-icon" />
        <span class="task-nav-label">已逾期</span>
        <em class="task-nav-count">{{ scopeCount('overdue') }}</em>
      </button>

      <button
        type="button"
        :class="['task-nav-btn', { 'is-active': activeScope === 'completed' }]"
        @click="emit('select-scope', 'completed')"
      >
        <CheckCircle2 :size="16" class="task-nav-icon" />
        <span class="task-nav-label">已完成</span>
        <em class="task-nav-count">{{ scopeCount('completed') }}</em>
      </button>

      <div class="task-sidebar-section task-sidebar-section-row">
        <span>任务清单</span>
        <button type="button" class="task-section-add-btn" title="新建清单" @click="emit('create-list')">
          <Plus :size="14" />
        </button>
      </div>

      <div
        v-for="list in activeLists"
        :key="list.id"
        class="task-nav-item-wrap"
        @contextmenu="handleListContextMenu($event, list)"
      >
        <button
          type="button"
          :class="['task-nav-btn', { 'is-active': activeScope === `list:${list.id}` }]"
          @click="emit('select-scope', `list:${list.id}`)"
        >
          <span class="task-list-dot" :style="{ backgroundColor: list.color }" />
          <span class="task-nav-label">{{ list.name }}</span>
          <em class="task-nav-count">{{ scopeCount(`list:${list.id}`) }}</em>
        </button>
      </div>

      <!-- 已归档清单折叠分组（仅当存在归档清单时显示，右键可取消归档或移除） -->
      <template v-if="archivedLists.length > 0">
        <button
          type="button"
          class="task-sidebar-section task-archived-toggle"
          @click="archivedExpanded = !archivedExpanded"
        >
          <ChevronDown :size="13" :class="['task-archived-chevron', { 'is-collapsed': !archivedExpanded }]" />
          <span>已归档清单（{{ archivedLists.length }}）</span>
        </button>

        <template v-if="archivedExpanded">
          <div
            v-for="list in archivedLists"
            :key="list.id"
            class="task-nav-item-wrap is-archived"
            @contextmenu="handleListContextMenu($event, list)"
          >
            <button
              type="button"
              :class="['task-nav-btn', { 'is-active': activeScope === `list:${list.id}` }]"
              @click="emit('select-scope', `list:${list.id}`)"
            >
              <span class="task-list-dot" :style="{ backgroundColor: list.color }" />
              <span class="task-nav-label">{{ list.name }}</span>
              <em class="task-nav-count">{{ scopeCount(`list:${list.id}`) }}</em>
            </button>
          </div>
        </template>
      </template>
    </div>

    <ContextMenu
      v-if="contextMenu"
      :x="contextMenu.x"
      :y="contextMenu.y"
      :items="contextMenu.items"
      @close="contextMenu = null"
    />
  </aside>
</template>
