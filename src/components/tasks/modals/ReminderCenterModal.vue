<script setup lang="ts">
import { computed } from 'vue'; // 引入计算属性
import { Bell, BellRing, Check, Clock } from 'lucide-vue-next'; // 引入提醒相关图标
import type { ReminderInboxItem, TaskItem } from '@/types/task'; // 引入提醒与任务类型
import { formatTaskScheduleCell, formatTriggerPreview } from '@/features/tasks/taskHelpers'; // 引入时间格式化工具
import { isDesktopHost } from '@/features/tasks/taskReminder'; // 引入桌面宿主环境判断工具

const props = defineProps<{ // 声明提醒中心弹窗接收的属性
  isOpen: boolean; // 是否显示弹窗
  tasks: TaskItem[]; // 全量任务列表（用于计算即将到来的提醒）
  inbox: ReminderInboxItem[]; // 已触发的站内提醒记录
  nowMs: number; // 当前基准时间戳
  desktopPermission: NotificationPermission | 'unsupported'; // 浏览器桌面通知权限状态
}>(); // Props 结束

const emit = defineEmits<{ // 声明弹窗派发事件
  (e: 'close'): void; // 关闭提醒中心
  (e: 'enable-desktop'): void; // 用户主动点击申请浏览器桌面通知权限
  (e: 'open-task', taskId: string, planVersion?: number): void; // 打开对应任务详情
  (e: 'complete-task', taskId: string, planVersion?: number): void; // 直接完成任务
  (e: 'snooze-task', taskId: string, planVersion?: number): void; // 10 分钟后再提醒
  (e: 'clear-triggered'): void; // 批量清除全部已触发提醒记录（不删除原任务 TASK-10）
  (e: 'preview-toast'): void; // 预览右下角提醒弹窗
}>(); // Emits 结束

const visibleInbox = computed<ReminderInboxItem[]>(() => { // 过滤已触发提醒列表，自动排除已完成或已删除任务（TASK-10）
  const activeTaskIdSet = new Set(props.tasks.filter((t) => t.completedAt === null).map((t) => t.id)); // 仅保留未完成任务编号集合
  return props.inbox.filter((item) => activeTaskIdSet.has(item.taskId)); // 过滤掉已完成任务提醒
}); // visibleInbox 结束

const upcomingTasks = computed<TaskItem[]>(() => { // 筛选所有未完成且未来待触发的提醒任务
  return props.tasks // 遍历任务
    .filter((t) => t.completedAt === null && t.reminder && t.reminder.status === 'pending' && t.reminder.nextTriggerAt > props.nowMs) // 仅保留未来待发计划
    .sort((a, b) => (a.reminder?.nextTriggerAt ?? 0) - (b.reminder?.nextTriggerAt ?? 0)); // 按最近触发时间升序
}); // upcomingTasks 结束

const desktopStatusLabel = computed<string>(() => { // 生成系统通知状态说明
  if (isDesktopHost()) { // 桌面端默认走 Windows 系统通知与托盘后台常驻
    return '已开启 Windows 系统通知（前台、后台及最小化到托盘均会提醒，点击通知可唤醒窗口）'; // 桌面端说明
  }
  if (props.desktopPermission === 'unsupported') { // 浏览器不支持通知接口
    return '当前浏览器不支持桌面通知，将保留站内提醒'; // 不支持提示
  }
  if (props.desktopPermission === 'granted') { // 浏览器已授权系统通知
    return '桌面通知已开启（前台与后台到点均会自动推送）'; // 已授权提示
  }
  if (props.desktopPermission === 'denied') { // 浏览器已禁用通知权限
    return '桌面通知已被浏览器禁用，已自动降级为站内提醒'; // 已拒绝提示
  }
  return '可开启浏览器桌面通知，到点即可收到系统级提醒'; // 未申请提示
}); // desktopStatusLabel 结束
</script>

<template>
  <div v-if="isOpen" class="lark-modal-backdrop" @click.self="emit('close')">
    <div class="lark-modal-card reminder-center-modal" role="dialog" aria-modal="true" aria-label="提醒中心">
      <div class="lark-modal-header">
        <div class="reminder-center-title">
          <Bell :size="18" />
          <h3>提醒中心</h3>
        </div>
        <button type="button" class="app-dialog-close" aria-label="关闭" @click="emit('close')">×</button>
      </div>

      <div class="reminder-permission-bar">
        <span class="reminder-permission-text">{{ desktopStatusLabel }}</span>
        <button
          v-if="desktopPermission === 'default'"
          type="button"
          class="topbar-action-btn is-primary"
          @click="emit('enable-desktop')"
        >
          <BellRing :size="14" />
          <span>开启桌面通知</span>
        </button>
      </div>

      <div class="reminder-section">
        <div class="reminder-section-head">
          <h4 class="reminder-section-title">最近触发的提醒（{{ visibleInbox.length }}）</h4>
          <button
            v-if="visibleInbox.length > 0"
            type="button"
            class="topbar-action-btn"
            title="批量清除已触发的提醒记录（不删除原任务）"
            @click="emit('clear-triggered')"
          >
            清除已触发提醒
          </button>
        </div>
        <div v-if="visibleInbox.length === 0" class="reminder-empty">暂无已触发的提醒记录</div>
        <div v-else class="reminder-list">
          <div v-for="item in visibleInbox" :key="item.key" :class="['reminder-row', { 'is-unread': !item.read }]">
            <div class="reminder-row-main" @click="emit('open-task', item.taskId, item.planVersion)">
              <div class="reminder-row-title">{{ item.taskTitle }}</div>
              <div class="reminder-row-meta">
                <span>触发：{{ formatTriggerPreview(item.triggeredAt) }}</span>
                <span>· 截止：{{ formatTaskScheduleCell({ isAllDay: item.isAllDay, ms: item.dueAt, dateStr: item.dueDate }, nowMs) }}</span>
              </div>
            </div>
            <div class="reminder-row-actions">
              <button
                type="button"
                class="topbar-action-btn"
                title="完成任务"
                @click="emit('complete-task', item.taskId, item.planVersion)"
              >
                <Check :size="13" />
                <span>完成</span>
              </button>
              <button
                type="button"
                class="topbar-action-btn"
                title="10 分钟后再提醒"
                @click="emit('snooze-task', item.taskId, item.planVersion)"
              >
                <Clock :size="13" />
                <span>10 分钟后</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <div class="reminder-section">
        <h4 class="reminder-section-title">即将到来的提醒（{{ upcomingTasks.length }}）</h4>
        <div v-if="upcomingTasks.length === 0" class="reminder-empty">暂无即将到来的提醒</div>
        <div v-else class="reminder-list">
          <button
            v-for="task in upcomingTasks"
            :key="task.id"
            type="button"
            class="reminder-upcoming-btn"
            @click="emit('open-task', task.id)"
          >
            <span class="reminder-upcoming-time">{{ formatTriggerPreview(task.reminder!.nextTriggerAt) }}</span>
            <span class="reminder-upcoming-title">{{ task.title }}</span>
          </button>
        </div>
      </div>

      <div class="app-dialog-actions">
        <button type="button" class="topbar-action-btn" @click="emit('preview-toast')">预览提醒弹窗</button>
        <button type="button" class="topbar-action-btn is-primary" @click="emit('close')">关闭</button>
      </div>
    </div>
  </div>
</template>
