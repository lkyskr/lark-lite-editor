<script setup lang="ts">
import {
  FileText, // 云文档与已打开文档图标
  CheckSquare, // 任务模块图标
  ChevronsLeft, // 宽窄切换双箭头图标
  BarChart3, // 我的任务统计图标
  X, // 悬浮关闭单条文档记录图标
  ArrowDown, // 批量关闭历史栏图标
} from 'lucide-vue-next'; // 引入 Lucide 图标库

/**
 * 一级应用栏历史区展示的已打开文档条目结构
 */
export interface RailOpenedDoc { // 导出已打开文档条目接口
  id: string; // 文档唯一标识
  title: string; // 文档标题
} // 接口定义结束

defineProps<{ // 声明一级应用栏接收的属性
  activeModule: 'docs' | 'tasks'; // 当前激活的一级模块（回收站归属云文档选中态）
  activeDocId: string; // 当前正在编辑的文档 ID（用于高亮对应历史项）
  isTaskStatsActive: boolean; // 当前是否正处于“我的任务统计”仪表盘
  compact: boolean; // 是否处于 68px 紧凑模式
  openedDocs: RailOpenedDoc[]; // 所有已打开过的文档列表
}>(); // Props 结束

const emit = defineEmits<{ // 声明向上派发的导航事件
  (e: 'select-module', mod: 'docs' | 'tasks'): void; // 切换云文档或任务模块
  (e: 'toggle-compact'): void; // 切换宽栏/窄栏模式
  (e: 'open-doc', docId: string): void; // 点击历史项打开对应文档
  (e: 'close-doc', docId: string): void; // 点击悬浮关闭按钮移除单条已打开文档
  (e: 'close-all-docs'): void; // 点击分隔线右侧“↓关闭”清空全部已打开文档记录
  (e: 'open-task-stats'): void; // 快捷打开我的任务统计仪表盘
}>(); // Emits 结束
</script>

<template>
  <nav :class="['lark-app-rail', { 'is-compact': compact }]" aria-label="应用导航">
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
        :class="['rail-btn', { 'is-active': activeModule === 'tasks' && !isTaskStatsActive }]"
        :aria-pressed="activeModule === 'tasks' && !isTaskStatsActive"
        title="任务"
        @click="emit('select-module', 'tasks')"
      >
        <CheckSquare :size="19" class="rail-icon" />
        <span class="rail-label">任务</span>
      </button>
    </div>

    <!-- 历史操作栏上提至模块入口下方，附带分隔线与批量关闭入口 -->
    <div class="rail-history-section">
      <div class="rail-divider-row">
        <span class="rail-divider-line" />
        <button
          v-if="!compact && openedDocs.length > 0"
          type="button"
          class="rail-clear-all-btn"
          title="关闭所有已打开文档记录"
          @click="emit('close-all-docs')"
        >
          <ArrowDown :size="12" />
          <span>关闭</span>
        </button>
      </div>

      <div class="rail-history-list">
        <div
          v-for="doc in openedDocs"
          :key="doc.id"
          :class="['rail-history-item', { 'is-current': activeModule === 'docs' && activeDocId === doc.id }]"
        >
          <button
            type="button"
            class="rail-btn rail-history-btn"
            :title="doc.title || '无标题文档'"
            @click="emit('open-doc', doc.id)"
          >
            <FileText :size="18" class="rail-icon rail-icon-blue" />
            <span v-if="!compact" class="rail-wide-text rail-ellipsis">{{ doc.title || '无标题文档' }}</span>
            <span v-else class="rail-label rail-ellipsis">{{ (doc.title || '文档').slice(0, 3) }}</span>
          </button>

          <button
            type="button"
            class="rail-item-close-btn"
            :title="`关闭「${doc.title || '无标题文档'}」`"
            aria-label="关闭此文档记录"
            @click.stop="emit('close-doc', doc.id)"
          >
            <X :size="13" />
          </button>
        </div>

        <button
          type="button"
          :class="['rail-btn rail-stats-btn', { 'is-active': isTaskStatsActive }]"
          title="我的任务统计"
          @click="emit('open-task-stats')"
        >
          <BarChart3 :size="18" class="rail-icon rail-icon-purple" />
          <span class="rail-label">{{ compact ? '统计' : '我的任务统计' }}</span>
        </button>
      </div>
    </div>

    <div class="rail-bottom-fold">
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
    </div>
  </nav>
</template>
