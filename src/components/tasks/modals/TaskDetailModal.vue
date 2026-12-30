<script setup lang="ts">
import ActionButton from '../../common/ActionButton.vue'; // 复用原生操作按钮和焦点样式。
import { computed, ref, watch } from 'vue'; // 引入 Vue 组合式 API
import { ChevronLeft, ChevronRight, X, Trash2 } from 'lucide-vue-next'; // 引入日历翻月与关闭删除图标
import LarkSelect from '../../common/LarkSelect.vue'; // 引入全局统一下拉框组件
import type { TaskItem, TaskListItem, TaskReminderPreset, TaskSavePayload } from '../../../types/task'; // 引入任务类型
import {
  ALL_DAY_REMINDER_OPTIONS, // 全天提醒预设列表
  TIMED_REMINDER_OPTIONS, // 具体时间提醒预设列表
  combineLocalDateAndTime, // 本地日期时间组合函数
  computeReminderTriggerAt, // 触发时刻计算函数
  formatLocalDateString, // 本地日期格式化函数
  formatLocalTimeString, // 本地时分格式化函数
  formatTriggerPreview, // 提醒预览格式化函数
  getLocalDayString, // 本地今日字符串函数
} from '../../../features/tasks/taskHelpers'; // 引入任务时间计算工具

const props = defineProps<{ // 声明任务详情弹窗接收的属性
  isOpen: boolean; // 弹窗是否打开
  task: TaskItem | null; // 正在编辑的任务（null 表示新建）
  lists: TaskListItem[]; // 可选清单列表
  defaultListId: string; // 新建时的默认清单 ID
  initialTitle?: string; // 快捷创建预填标题
  saving: boolean; // 提交中状态
}>(); // Props 结束

const emit = defineEmits<{ // 声明弹窗派发事件
  (e: 'close'): void; // 关闭弹窗
  (e: 'save', payload: { taskId: string | null; data: TaskSavePayload }): void; // 提交新建或更新
  (e: 'delete', taskId: string): void; // 删除任务
}>(); // Emits 结束

const title = ref(''); // 任务标题输入
const listId = ref(''); // 所属清单 ID
const useSpecificTime = ref(false); // 是否开启具体时间（false 为全天任务）
const startDate = ref(''); // 开始日期 YYYY-MM-DD
const dueDate = ref(''); // 截止日期 YYYY-MM-DD
const startTime = ref('09:00'); // 开始时刻 HH:mm
const dueTime = ref('18:00'); // 截止时刻 HH:mm
const reminderPreset = ref<TaskReminderPreset>('none'); // 提醒预设
const pickingField = ref<'due' | 'start'>('due'); // 当前日历点击写入开始还是截止日期
const calendarYear = ref(new Date().getFullYear()); // 日历当前展示年份
const calendarMonth = ref(new Date().getMonth()); // 日历当前展示月份（0-11）
const errorText = ref(''); // 表单校验错误提示

/**
 * 每次打开弹窗时根据传入任务初始化表单字段
 */
watch( // 监听弹窗打开与目标任务变化
  () => [props.isOpen, props.task?.id ?? 'new'] as const, // 监听键
  ([open]) => { // 变化回调
    if (!open) return; // 关闭时跳过
    errorText.value = ''; // 清空旧报错
    pickingField.value = 'due'; // 默认优先选择截止日期（允许只选截止日期）

    if (props.task) { // 编辑已有任务
      title.value = props.task.title; // 填充标题
      listId.value = props.task.listId; // 填充清单
      useSpecificTime.value = !props.task.isAllDay && (props.task.dueAt !== null || props.task.startAt !== null); // 还原时间模式
      if (props.task.isAllDay) { // 还原全天日期
        startDate.value = props.task.startDate ?? ''; // 开始日
        dueDate.value = props.task.dueDate ?? ''; // 截止日
        startTime.value = '09:00'; // 默认开始时分
        dueTime.value = '18:00'; // 默认截止时分
      } else { // 还原具体时刻
        startDate.value = props.task.startAt !== null ? formatLocalDateString(new Date(props.task.startAt)) : ''; // 开始日
        dueDate.value = props.task.dueAt !== null ? formatLocalDateString(new Date(props.task.dueAt)) : ''; // 截止日
        startTime.value = props.task.startAt !== null ? formatLocalTimeString(props.task.startAt) : '09:00'; // 开始时分
        dueTime.value = props.task.dueAt !== null ? formatLocalTimeString(props.task.dueAt) : '18:00'; // 截止时分
      } // 模式分支结束
      reminderPreset.value = props.task.reminder?.preset ?? 'none'; // 还原提醒预设
    } else { // 新建任务
      title.value = props.initialTitle ?? ''; // 预填标题
      listId.value = props.defaultListId || props.lists[0]?.id || ''; // 默认当前清单
      useSpecificTime.value = false; // 默认全天简洁模式，按需开启具体时间
      startDate.value = ''; // 初始不设开始日
      dueDate.value = ''; // 初始不设截止日
      startTime.value = '09:00'; // 默认开始时分
      dueTime.value = '18:00'; // 默认截止时分
      reminderPreset.value = 'none'; // 默认不提醒
    } // 编辑/新建分支结束

    const anchorDate = dueDate.value || startDate.value || getLocalDayString(0); // 定位日历所在月份
    const [y, m] = anchorDate.split('-').map(Number); // 拆分年月
    calendarYear.value = y; // 设置年份
    calendarMonth.value = m - 1; // 设置月份
  }, // 回调结束
  { immediate: true }, // 挂载立即同步
); // watch 结束

/**
 * 清除截止日期时同步清除提醒设置
 */
watch(dueDate, (nextDue) => { // 监听截止日期变化
  if (!nextDue) reminderPreset.value = 'none'; // 无截止日期时自动重置为不提醒
}); // watch 结束

/**
 * 切换全天/具体时间时校正不兼容的提醒预设
 */
watch(useSpecificTime, (timed) => { // 监听具体时间开关
  if (timed && (reminderPreset.value === 'same_day_0900' || reminderPreset.value === 'prev_day_0900')) { // 全天预设切到具体时间
    reminderPreset.value = 'none'; // 重置为不提醒
  } else if (!timed && reminderPreset.value !== 'none' && reminderPreset.value !== 'same_day_0900' && reminderPreset.value !== 'prev_day_0900') { // 具体时间预设切到全天
    reminderPreset.value = 'none'; // 重置为不提醒
  } // 兼容判断结束
}); // watch 结束

const reminderOptions = computed(() => (useSpecificTime.value ? TIMED_REMINDER_OPTIONS : ALL_DAY_REMINDER_OPTIONS)); // 根据模式返回可用提醒选项

const computedDueAt = computed<number | null>(() => { // 计算当前具体截止 UTC 毫秒
  if (!useSpecificTime.value || !dueDate.value) return null; // 全天或无日期返回 null
  return combineLocalDateAndTime(dueDate.value, dueTime.value); // 组合本地日期与时分
}); // computedDueAt 结束

const computedStartAt = computed<number | null>(() => { // 计算当前具体开始 UTC 毫秒
  if (!useSpecificTime.value || !startDate.value) return null; // 全天或无日期返回 null
  return combineLocalDateAndTime(startDate.value, startTime.value); // 组合本地日期与时分
}); // computedStartAt 结束

const previewTriggerAt = computed<number | null>(() => { // 实时计算保存前的提醒通知时刻
  return computeReminderTriggerAt({ // 调用统一计算函数
    isAllDay: !useSpecificTime.value, // 全天标记
    dueAt: computedDueAt.value, // 截止时刻
    dueDate: dueDate.value || null, // 截止日
    preset: reminderPreset.value, // 提醒预设
  }); // 计算结束
}); // previewTriggerAt 结束

const reminderHintText = computed<string>(() => { // 生成保存前的实际通知时刻提示文案
  if (reminderPreset.value === 'none') return '保存后可在列表中随时调整截止时间与提醒'; // 未开启提醒
  if (!dueDate.value) return '请先选择截止日期再设置提醒'; // 缺少截止日期
  if (previewTriggerAt.value === null) return '无法计算提醒时间'; // 异常兜底
  return `预计提醒时间：${formatTriggerPreview(previewTriggerAt.value)}`; // 明确展示实际触发时刻
}); // reminderHintText 结束

const calendarDays = computed<Array<{ dateStr: string; day: number; inMonth: boolean }>>(() => { // 生成 6x7 日历网格单元格
  const firstDay = new Date(calendarYear.value, calendarMonth.value, 1); // 当月首日
  const startOffset = (firstDay.getDay() + 6) % 7; // 以周一作为每周起始
  const gridStart = new Date(calendarYear.value, calendarMonth.value, 1 - startOffset); // 网格起始日期
  const cells: Array<{ dateStr: string; day: number; inMonth: boolean }> = []; // 单元格数组
  for (let i = 0; i < 42; i++) { // 填充 42 天
    const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i); // 当前格日期
    cells.push({ // 推入单元格
      dateStr: formatLocalDateString(d), // YYYY-MM-DD
      day: d.getDate(), // 日号
      inMonth: d.getMonth() === calendarMonth.value, // 是否属于当前显示月份
    }); // 推入结束
  } // 循环结束
  return cells; // 返回网格
}); // calendarDays 结束

const todayStr = computed(() => getLocalDayString(0)); // 本地今天日期字符串

/**
 * 切换日历月份（delta 为 -1 或 +1）
 */
function shiftMonth(delta: number): void { // 定义翻月函数
  const d = new Date(calendarYear.value, calendarMonth.value + delta, 1); // 偏移月份
  calendarYear.value = d.getFullYear(); // 更新年
  calendarMonth.value = d.getMonth(); // 更新月
} // 翻月结束

/**
 * 在日历上点击某一天，按当前选择的字段写入开始或截止日期
 */
function handlePickCalendarDate(dateStr: string): void { // 定义日历点选函数
  errorText.value = ''; // 清除旧错误
  if (pickingField.value === 'start') { // 正在选开始日期
    startDate.value = dateStr; // 写入开始日
    if (dueDate.value && startDate.value > dueDate.value) { // 开始晚于截止时同步推后截止日
      dueDate.value = dateStr; // 保持区间合法
    } // 区间修正结束
    pickingField.value = 'due'; // 选完开始日后便捷切到截止日
  } else { // 正在选截止日期
    dueDate.value = dateStr; // 写入截止日
    if (startDate.value && startDate.value > dueDate.value) { // 截止早于开始时自动清空开始日
      startDate.value = ''; // 允许只选截止日期
    } // 区间修正结束
  } // 字段分支结束
} // 日历点选结束

/**
 * 清除截止日期并同步关闭提醒
 */
function clearDueDate(): void { // 定义清除截止日期函数
  dueDate.value = ''; // 清空截止日
  reminderPreset.value = 'none'; // 同步清除提醒
} // 清除截止结束

/**
 * 校验表单并向父组件派发保存事件
 */
function handleSubmit(): void { // 定义提交函数
  errorText.value = ''; // 重置报错
  const trimmedTitle = title.value.trim(); // 清洗标题
  if (!trimmedTitle) { // 校验必填标题
    errorText.value = '请输入任务标题'; // 提示错误
    return; // 拦截提交
  } // 标题校验结束

  const isAllDay = !useSpecificTime.value; // 计算全天标记
  if (isAllDay) { // 全天区间校验
    if (startDate.value && dueDate.value && startDate.value > dueDate.value) { // 拦截倒置日期
      errorText.value = '截止日期不能早于开始日期'; // 提示错误
      return; // 拦截提交
    } // 区间校验结束
  } else { // 具体时间区间校验
    if (computedStartAt.value !== null && computedDueAt.value !== null && computedStartAt.value > computedDueAt.value) { // 拦截倒置时刻
      errorText.value = '截止时间不能早于开始时间'; // 提示错误
      return; // 拦截提交
    } // 区间校验结束
  } // 模式校验结束

  const old = props.task; // 旧任务快照
  const nextDueAt = isAllDay ? null : computedDueAt.value; // 目标具体截止
  const nextDueDate = isAllDay ? (dueDate.value || null) : null; // 目标全天截止
  const scheduleOrReminderChanged = !old || // 判断是否新建或修改了截止/提醒计划
    old.isAllDay !== isAllDay ||
    old.dueAt !== nextDueAt ||
    old.dueDate !== nextDueDate ||
    (old.reminder?.preset ?? 'none') !== reminderPreset.value; // 变更判定结束

  if (reminderPreset.value !== 'none') { // 校验提醒合法性
    if (!dueDate.value) { // 必须有截止日期
      errorText.value = '请先选择截止日期再设置提醒'; // 提示错误
      return; // 拦截提交
    } // 截止校验结束
    if (scheduleOrReminderChanged && (previewTriggerAt.value === null || previewTriggerAt.value <= Date.now())) { // 拦截过去的触发时间
      errorText.value = '请选择未来的提醒时间，或改为不提醒'; // 提示错误
      return; // 拦截提交
    } // 未来校验结束
  } // 提醒校验结束

  const payload: TaskSavePayload = { // 组装保存载荷
    title: trimmedTitle, // 标题
    listId: listId.value || props.defaultListId, // 清单 ID
    isAllDay, // 全天标记
    startAt: isAllDay ? null : computedStartAt.value, // 具体开始时刻
    dueAt: nextDueAt, // 具体截止时刻
    startDate: isAllDay ? (startDate.value || null) : null, // 全天开始日
    dueDate: nextDueDate, // 全天截止日
    reminderPreset: reminderPreset.value, // 提醒预设
    reminderTriggerAt: previewTriggerAt.value, // 本地换算触发时刻
  }; // 载荷结束

  emit('save', { taskId: props.task?.id ?? null, data: payload }); // 派发保存事件
} // 提交结束
</script>

<template>
  <div v-if="isOpen" class="lark-modal-backdrop" @click.self="emit('close')">
    <div class="lark-modal-card task-detail-modal" role="dialog" aria-modal="true" :aria-label="task ? '任务详情' : '新建任务'">
      <div class="lark-modal-header">
        <h3>{{ task ? '任务详情' : '新建任务' }}</h3>
        <button type="button" class="app-dialog-close" aria-label="关闭" @click="emit('close')">×</button>
      </div>

      <form class="task-detail-form" @submit.prevent="handleSubmit">
        <label class="task-field">
          <span class="task-field-label">任务标题</span>
          <input
            v-model="title"
            type="text"
            class="app-dialog-input"
            maxlength="100"
            placeholder="输入任务标题"
            autofocus
          />
        </label>

        <div class="task-field">
          <span class="task-field-label">所属清单</span>
          <LarkSelect
            v-model="listId"
            :options="lists.map((item) => ({ value: item.id, label: item.name }))"
            variant="field"
            aria-label="所属清单"
          />
        </div>

        <div class="task-schedule-box">
          <div class="task-date-tabs">
            <button
              type="button"
              :class="['task-date-pill', { 'is-active': pickingField === 'start' }]"
              @click="pickingField = 'start'"
            >
              <span class="task-date-pill-k">开始日期</span>
              <span class="task-date-pill-v">{{ startDate || '可选' }}</span>
              <X v-if="startDate" :size="13" class="task-date-clear" @click.stop="startDate = ''" />
            </button>

            <button
              type="button"
              :class="['task-date-pill', { 'is-active': pickingField === 'due' }]"
              @click="pickingField = 'due'"
            >
              <span class="task-date-pill-k">截止日期</span>
              <span class="task-date-pill-v">{{ dueDate || '未设置' }}</span>
              <X v-if="dueDate" :size="13" class="task-date-clear" @click.stop="clearDueDate" />
            </button>
          </div>

          <div class="task-calendar">
            <div class="task-calendar-head">
              <button type="button" class="task-cal-nav" aria-label="上个月" @click="shiftMonth(-1)">
                <ChevronLeft :size="15" />
              </button>
              <span class="task-cal-title">{{ calendarYear }} 年 {{ calendarMonth + 1 }} 月</span>
              <button type="button" class="task-cal-nav" aria-label="下个月" @click="shiftMonth(1)">
                <ChevronRight :size="15" />
              </button>
            </div>
            <div class="task-calendar-weekdays">
              <span v-for="w in ['一', '二', '三', '四', '五', '六', '日']" :key="w">{{ w }}</span>
            </div>
            <div class="task-calendar-grid">
              <button
                v-for="cell in calendarDays"
                :key="cell.dateStr"
                type="button"
                :class="[
                  'task-cal-cell',
                  {
                    'is-other': !cell.inMonth,
                    'is-today': cell.dateStr === todayStr,
                    'is-selected': cell.dateStr === startDate || cell.dateStr === dueDate,
                    'is-in-range': Boolean(startDate && dueDate && cell.dateStr > startDate && cell.dateStr < dueDate),
                  },
                ]"
                @click="handlePickCalendarDate(cell.dateStr)"
              >
                {{ cell.day }}
              </button>
            </div>
          </div>

          <div class="task-time-toggle-row">
            <label class="task-switch-label">
              <input v-model="useSpecificTime" type="checkbox" />
              <span>开启具体时间（关闭则为全天任务）</span>
            </label>
          </div>

          <div v-if="useSpecificTime" class="task-time-inputs">
            <label v-if="startDate" class="task-time-field">
              <span>开始时刻</span>
              <input v-model="startTime" type="time" class="app-dialog-input" />
            </label>
            <label v-if="dueDate" class="task-time-field">
              <span>截止时刻</span>
              <input v-model="dueTime" type="time" class="app-dialog-input" />
            </label>
          </div>
        </div>

        <div class="task-field">
          <span class="task-field-label">到期提醒</span>
          <LarkSelect
            :model-value="reminderPreset"
            :options="reminderOptions"
            variant="field"
            :disabled="!dueDate"
            aria-label="到期提醒"
            @update:model-value="reminderPreset = $event as TaskReminderPreset"
          />
        </div>

        <p :class="['task-form-hint', { 'is-error': Boolean(errorText) }]">
          {{ errorText || reminderHintText }}
        </p>

        <div class="task-modal-footer">
          <ActionButton
            v-if="task"
            type="button"
            class="is-danger"
            :disabled="saving"
            @click="emit('delete', task.id)"
          >
            <Trash2 :size="14" />
            <span>删除任务</span>
          </ActionButton>
          <div class="task-modal-footer-right">
            <ActionButton type="button" :disabled="saving" @click="emit('close')">取消</ActionButton>
            <ActionButton type="submit" class="is-primary" :disabled="saving">
              {{ saving ? '保存中...' : '保存任务' }}
            </ActionButton>
          </div>
        </div>
      </form>
    </div>
  </div>
</template>
