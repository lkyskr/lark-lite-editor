<script setup lang="ts">
import {
  Search, // 搜索放大镜图标
  Plus, // 快捷新建任务图标
  FileText, // 云文档图标
  CheckSquare, // 任务模块图标
  ChevronsLeft, // 收起应用栏双箭头图标
  BarChart3, // 我的任务统计图标
} from 'lucide-vue-next'; // 引入 Lucide 图标库

defineProps<{ // 声明一级应用栏接收的属性
  activeModule: 'docs' | 'tasks'; // 当前激活的一级模块（回收站归属云文档选中态）
  compact: boolean; // 是否处于 68px 紧凑模式
  recentDocTitle: string; // 最近阅读的文档标题
}>(); // Props 结束

const emit = defineEmits<{ // 声明向上派发的导航事件
  (e: 'search'): void; // 触发当前模块搜索
  (e: 'create-task'): void; // 触发全局快捷新建任务
  (e: 'select-module', mod: 'docs' | 'tasks'): void; // 切换云文档或任务模块
  (e: 'toggle-compact'): void; // 切换宽栏/窄栏模式
  (e: 'open-recent-doc'): void; // 快捷返回上次阅读文档
  (e: 'open-task-stats'): void; // 快捷打开我的任务统计仪表盘
}>(); // Emits 结束
</script>

<template>
  <nav :class="['lark-app-rail', { 'is-compact': compact }]" aria-label="应用导航">
    <button
      type="button"
      class="rail-btn rail-tool-btn"
      title="搜索当前模块 (Ctrl+K)"
      @click="emit('search')"
    >
      <Search :size="18" class="rail-icon" />
      <span v-if="!compact" class="rail-wide-text">搜索　Ctrl+K</span>
    </button>

    <button
      type="button"
      class="rail-btn rail-tool-btn"
      title="新建任务"
      @click="emit('create-task')"
    >
      <Plus :size="18" class="rail-icon" />
      <span v-if="!compact" class="rail-wide-text">新建任务</span>
    </button>

    <div class="rail-module-list">
      <button
        type="button"
        :class="['rail-btn', { 'is-active': activeModule === 'docs' }]"
        :aria-pressed="activeModule === 'docs'"
        title="云文档"
        @click="emit('select-module', 'docs')"
      >
        <FileText :size="19" class="rail-icon" />
        <span class="rail-label">云文档</span>
      </button>

      <button
        type="button"
        :class="['rail-btn', { 'is-active': activeModule === 'tasks' }]"
        :aria-pressed="activeModule === 'tasks'"
        title="任务"
        @click="emit('select-module', 'tasks')"
      >
        <CheckSquare :size="19" class="rail-icon" />
        <span class="rail-label">任务</span>
      </button>
    </div>

    <div class="rail-footer">
      <button
        type="button"
        class="rail-btn rail-fold-btn"
        :aria-expanded="!compact"
        :aria-label="compact ? '展开应用栏' : '收起应用栏'"
        :title="compact ? '展开应用栏' : '收起应用栏'"
        @click="emit('toggle-compact')"
      >
        <ChevronsLeft :size="16" :class="['rail-icon', { 'is-rotated': compact }]" />
        <span v-if="!compact" class="rail-wide-text">收起应用栏</span>
      </button>

      <button
        type="button"
        class="rail-btn rail-recent-btn"
        :title="recentDocTitle || '最近文档'"
        @click="emit('open-recent-doc')"
      >
        <FileText :size="18" class="rail-icon rail-icon-blue" />
        <span v-if="!compact" class="rail-wide-text rail-ellipsis">{{ recentDocTitle || '最近文档' }}</span>
        <span v-else class="rail-label">最近</span>
      </button>

      <button
        type="button"
        class="rail-btn rail-stats-btn"
        title="我的任务统计"
        @click="emit('open-task-stats')"
      >
        <BarChart3 :size="18" class="rail-icon rail-icon-purple" />
        <span class="rail-label">{{ compact ? '统计' : '我的任务统计' }}</span>
      </button>
    </div>
  </nav>
</template>
