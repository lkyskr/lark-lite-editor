<script setup lang="ts">
/**
 * 站内任务提醒浮窗展示数据结构。
 */
export interface ReminderToastItem {
  /** 单条具体提醒或批量错过提醒聚合类型。 */
  kind: 'single' | 'batch'; // 决定浮窗底部展示的操作按钮组。
  /** 提醒浮窗标题文本。 */
  title: string; // 简要说明提醒来源。
  /** 提醒浮窗正文内容。 */
  body: string; // 展示任务标题或聚合数量说明。
  /** 单条提醒关联的任务编号。 */
  taskId?: string; // 用于查看、完成或延后单条任务。
  /** 单条提醒关联的计划版本号。 */
  planVersion?: number; // 用于标记已读与防重复提醒。
}

/**
 * 站内任务提醒浮窗入参。
 */
interface ReminderToastProps {
  /** 当前需要展示的提醒数据对象。 */
  toast: ReminderToastItem; // 仅在存在有效提醒时挂载本组件。
}

/**
 * 站内任务提醒浮窗事件定义。
 */
interface ReminderToastEmits {
  /** 查看单条提醒对应的任务详情事件。 */
  (event: 'open-task', taskId: string, planVersion?: number): void; // 切入任务模块并定位详情。
  /** 直接完成单条提醒对应任务事件。 */
  (event: 'complete-task', taskId: string, planVersion?: number): void; // 标记任务完成并关闭提醒。
  /** 延后单条提醒 10 分钟事件。 */
  (event: 'snooze-task', taskId: string, planVersion?: number): void; // 延迟下一次提醒时间。
  /** 打开提醒中心弹窗事件。 */
  (event: 'open-center'): void; // 批量提醒时跳转至提醒中心。
  /** 关闭当前浮窗事件。 */
  (event: 'close'): void; // 标记已读（若有）并收起浮窗。
}

// 接收父级传入的提醒数据对象。
const props = defineProps<ReminderToastProps>(); // 声明只读属性契约。

// 声明组件向外派发的交互事件。
const emit = defineEmits<ReminderToastEmits>(); // 声明任务操作与关闭事件。

/**
 * 处理点击查看任务按钮事件。
 */
function handleOpenTask(): void {
  if (!props.toast.taskId) { // 缺少任务编号时不触发跳转。
    return; // 防御性退出。
  }
  emit('open-task', props.toast.taskId, props.toast.planVersion); // 派发定位任务事件。
}

/**
 * 处理点击完成任务按钮事件。
 */
function handleCompleteTask(): void {
  if (!props.toast.taskId) { // 缺少任务编号时不触发完成。
    return; // 防御性退出。
  }
  emit('complete-task', props.toast.taskId, props.toast.planVersion); // 派发完成任务事件。
}

/**
 * 处理点击 10 分钟后再提醒按钮事件。
 */
function handleSnoozeTask(): void {
  if (!props.toast.taskId) { // 缺少任务编号时不触发延后。
    return; // 防御性退出。
  }
  emit('snooze-task', props.toast.taskId, props.toast.planVersion); // 派发延后提醒事件。
}

/**
 * 处理点击打开提醒中心按钮事件。
 */
function handleOpenCenter(): void {
  emit('open-center'); // 派发打开提醒中心事件。
}

/**
 * 处理点击关闭浮窗按钮事件。
 */
function handleClose(): void {
  emit('close'); // 派发关闭浮窗事件。
}
</script>

<template>
  <!-- 工作区右下角应用内任务提醒弹窗（切回云文档仍可收到提醒） -->
  <div
    class="task-reminder-toast"
    role="status"
    aria-live="polite"
  >
    <div class="task-reminder-toast-title">{{ toast.title }}</div>
    <p class="task-reminder-toast-body">{{ toast.body }}</p>
    <div class="task-reminder-toast-actions">
      <template v-if="toast.kind === 'single' && toast.taskId">
        <button
          type="button"
          class="task-toast-link is-primary"
          @click="handleOpenTask"
        >
          查看任务
        </button>
        <button
          type="button"
          class="task-toast-link"
          @click="handleCompleteTask"
        >
          完成
        </button>
        <button
          type="button"
          class="task-toast-link"
          @click="handleSnoozeTask"
        >
          10 分钟后再提醒
        </button>
      </template>
      <button
        v-else
        type="button"
        class="task-toast-link is-primary"
        @click="handleOpenCenter"
      >
        打开提醒中心
      </button>
      <button
        type="button"
        class="task-toast-link"
        @click="handleClose"
      >
        关闭
      </button>
    </div>
  </div>
</template>
