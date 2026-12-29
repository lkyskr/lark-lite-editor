<script setup lang="ts">
import {
  User, // 我负责的图标
  Calendar, // 今天到期图标
  AlertCircle, // 已逾期图标
  CheckCircle2, // 已完成图标
  Plus, // 新建清单图标
  Pencil, // 重命名清单图标
  Trash2, // 删除清单图标
  CheckSquare, // 任务品牌图标
} from 'lucide-vue-next'; // 引入 Lucide 图标
import type { TaskItem, TaskListItem, TaskScopeKey } from '../types/task'; // 引入任务类型
import { countTasksForScope } from '../utils/taskHelpers'; // 引入侧栏计数函数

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
  (e: 'delete-list', list: TaskListItem): void; // 删除任务清单
}>(); // Emits 结束

/**
 * 计算指定范围在侧栏显示的统计数字（除已完成外均为未完成数）
 */
function scopeCount(scope: TaskScopeKey): number { // 定义范围计数辅助函数
  return countTasksForScope(props.tasks, scope, props.nowMs); // 调用统一计数逻辑
} // 计数辅助结束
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
        v-for="list in lists"
        :key="list.id"
        :class="['task-nav-item-wrap', { 'is-active': activeScope === `list:${list.id}` }]"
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

        <div class="task-list-row-actions">
          <button
            type="button"
            class="task-list-mini-btn"
            title="重命名清单"
            @click.stop="emit('rename-list', list)"
          >
            <Pencil :size="12" />
          </button>
          <button
            v-if="!list.isDefault"
            type="button"
            class="task-list-mini-btn is-danger"
            title="删除清单（名下任务将移至默认清单）"
            @click.stop="emit('delete-list', list)"
          >
            <Trash2 :size="12" />
          </button>
        </div>
      </div>
    </div>
  </aside>
</template>
