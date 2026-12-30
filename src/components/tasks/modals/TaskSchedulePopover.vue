<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'; // 引入 Vue 组合式 API
import { Bell, ChevronLeft, ChevronRight } from 'lucide-vue-next'; // 引入提醒铃铛与翻月箭头图标
import LarkSelect from '@/components/common/LarkSelect.vue'; // 引入全局统一下拉框组件
import TaskTimeInput from './TaskTimeInput.vue'; // 引入可手输、按半小时快捷选择的任务时间控件。
import type { TaskItem, TaskReminderPreset, TaskSavePayload } from '@/types/task'; // 引入任务类型
import {
  ALL_DAY_REMINDER_OPTIONS, // 全天提醒预设
  TIMED_REMINDER_OPTIONS, // 具体时间提醒预设
  combineLocalDateAndTime, // 本地日期时间组合
  computeReminderTriggerAt, // 计算提醒触发时刻
  formatLocalDateString, // 本地日期格式化
  formatLocalTimeString, // 本地时分格式化
  formatTriggerPreview, // 触发时刻可读文案
  getLocalDayString, // 本地今日字符串
} from '@/features/tasks/taskHelpers'; // 引入时间计算工具

const props = defineProps<{ // 声明单元格悬浮时间选择器属性
  task: TaskItem; // 当前编辑的任务
  anchorRect: { left: number; top: number; bottom: number; width: number }; // 触发单元格的视口坐标
  initialField: 'start' | 'due'; // 初始聚焦开始时间还是截止时间
}>(); // Props 结束

const emit = defineEmits<{ // 声明向上派发事件
  (e: 'close'): void; // 关闭浮层
  (e: 'save', payload: { taskId: string; data: TaskSavePayload }): void; // 提交时间与提醒修改
}>(); // Emits 结束

const popoverRef = ref<HTMLElement | null>(null); // 浮层根元素引用（用于检测外部点击关闭）
const activeField = ref<'start' | 'due'>(props.initialField); // 当前日历点击写入开始还是截止日期
const useSpecificTime = ref(!props.task.isAllDay && (props.task.dueAt !== null || props.task.startAt !== null)); // 是否开启具体时间
const startDate = ref(''); // 开始日期 YYYY-MM-DD
const dueDate = ref(''); // 截止日期 YYYY-MM-DD
const startTime = ref('09:00'); // 开始时刻 HH:mm
const dueTime = ref('18:00'); // 截止时刻 HH:mm
const reminderPreset = ref<TaskReminderPreset>(props.task.reminder?.preset ?? 'none'); // 提醒预设
const calendarYear = ref(new Date().getFullYear()); // 当前展示年份
const calendarMonth = ref(new Date().getMonth()); // 当前展示月份（0-11）
const errorText = ref(''); // 校验报错文案

/**
 * 初始化当前任务的开始/截止日期、具体时间开关与提醒预设
 */
function initFromTask(): void { // 定义初始化函数
  errorText.value = ''; // 清空报错
  activeField.value = props.initialField; // 同步聚焦字段
  useSpecificTime.value = !props.task.isAllDay && (props.task.dueAt !== null || props.task.startAt !== null); // 还原具体时间开关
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
  } // 模式判断结束
  reminderPreset.value = props.task.reminder?.preset ?? 'none'; // 还原提醒预设

  const anchor = (activeField.value === 'start' ? startDate.value : dueDate.value) || dueDate.value || startDate.value || getLocalDayString(0); // 定位日历月份
  const [y, m] = anchor.split('-').map(Number); // 拆分年月
  calendarYear.value = y; // 设置年份
  calendarMonth.value = m - 1; // 设置月份
} // 初始化结束

watch(() => [props.task.id, props.initialField] as const, initFromTask, { immediate: true }); // 切换目标任务或列时重新初始化

watch(dueDate, (val) => { // 清除截止日期同步清除提醒
  if (!val) reminderPreset.value = 'none'; // 重置不提醒
}); // watch 结束

watch(useSpecificTime, (timed) => { // 切换全天/具体时间时兼容提醒预设
  if (timed && (reminderPreset.value === 'same_day_0900' || reminderPreset.value === 'prev_day_0900')) { // 全天切具体时间
    reminderPreset.value = 'none'; // 重置不提醒
  } else if (!timed && reminderPreset.value !== 'none' && reminderPreset.value !== 'same_day_0900' && reminderPreset.value !== 'prev_day_0900') { // 具体时间切全天
    reminderPreset.value = 'none'; // 重置不提醒
  } // 判断结束
}); // watch 结束

const reminderOptions = computed(() => (useSpecificTime.value ? TIMED_REMINDER_OPTIONS : ALL_DAY_REMINDER_OPTIONS)); // 可选提醒列表
const todayStr = computed(() => getLocalDayString(0)); // 本地今天日期串

const computedStartAt = computed<number | null>(() => { // 计算具体开始时刻
  if (!useSpecificTime.value || !startDate.value) return null; // 全天或空日
  return combineLocalDateAndTime(startDate.value, startTime.value); // 组合时刻
}); // computedStartAt 结束

const computedDueAt = computed<number | null>(() => { // 计算具体截止时刻
  if (!useSpecificTime.value || !dueDate.value) return null; // 全天或空日
  return combineLocalDateAndTime(dueDate.value, dueTime.value); // 组合时刻
}); // computedDueAt 结束

const previewTriggerAt = computed<number | null>(() => { // 计算提醒触发时刻预览
  return computeReminderTriggerAt({ // 调用统一计算函数
    isAllDay: !useSpecificTime.value, // 全天标记
    dueAt: computedDueAt.value, // 截止时刻
    dueDate: dueDate.value || null, // 截止日
    preset: reminderPreset.value, // 提醒预设
  }); // 计算结束
}); // previewTriggerAt 结束

/**
 * 生成周日到周六排布的 42 格月历（与飞书任务日历截图保持一致）
 */
const calendarCells = computed<Array<{ dateStr: string; day: number; inMonth: boolean }>>(() => { // 计算月历网格
  const firstDay = new Date(calendarYear.value, calendarMonth.value, 1); // 当月首日
  const startOffset = firstDay.getDay(); // 周日为 0，与“日 一 二 三 四 五 六”对齐
  const gridStart = new Date(calendarYear.value, calendarMonth.value, 1 - startOffset); // 网格起点
  const list: Array<{ dateStr: string; day: number; inMonth: boolean }> = []; // 结果数组
  for (let i = 0; i < 42; i++) { // 填充 6 周共 42 格
    const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i); // 当前日期
    list.push({ // 推入单元格
      dateStr: formatLocalDateString(d), // YYYY-MM-DD
      day: d.getDate(), // 日号
      inMonth: d.getMonth() === calendarMonth.value, // 是否本月
    }); // 推入结束
  } // 循环结束
  return list; // 返回网格
}); // calendarCells 结束

/**
 * 计算浮层防溢出的视口固定定位样式
 */
const popoverStyle = computed<Record<string, string>>(() => { // 计算定位样式
  const popWidth = 286; // 浮层固定宽度
  const popHeight = 450; // 预估最大高度
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280; // 视口宽度
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800; // 视口高度
  const left = Math.max(12, Math.min(props.anchorRect.left, vw - popWidth - 12)); // 横向防溢出
  const spaceBelow = vh - props.anchorRect.bottom; // 下方剩余空间
  const top = spaceBelow >= 340 // 下方空间充足时展开在单元格下方，否则向上翻折
    ? props.anchorRect.bottom + 6 // 单元格正下方
    : Math.max(12, props.anchorRect.top - Math.min(popHeight, vh - 24) - 6); // 单元格上方
  return { left: `${left}px`, top: `${top}px` }; // 返回定位样式
}); // popoverStyle 结束

/**
 * 翻月（-1 上个月 / +1 下个月）
 */
function shiftMonth(delta: number): void { // 定义翻月函数
  const d = new Date(calendarYear.value, calendarMonth.value + delta, 1); // 偏移月份
  calendarYear.value = d.getFullYear(); // 更新年
  calendarMonth.value = d.getMonth(); // 更新月
} // 翻月结束

/**
 * 点击月历日期写入当前激活的开始或截止日期
 */
function handlePickDay(dateStr: string): void { // 定义点选日期函数
  errorText.value = ''; // 清除报错
  if (activeField.value === 'start') { // 写入开始日期
    startDate.value = dateStr; // 赋值开始日
    if (dueDate.value && startDate.value > dueDate.value) dueDate.value = dateStr; // 防止倒置
  } else { // 写入截止日期
    dueDate.value = dateStr; // 赋值截止日
    if (startDate.value && startDate.value > dueDate.value) startDate.value = ''; // 允许只选截止日
  } // 字段分支结束
} // 点选结束

/**
 * 将输入框中的 YYYY/MM/DD 或 YYYY-MM-DD 规范化为 YYYY-MM-DD
 */
function handleManualDateInput(field: 'start' | 'due', raw: string): void { // 定义手输日期解析函数
  const cleaned = raw.trim().replace(/\//g, '-'); // 兼容斜杠与短横线
  if (!cleaned) { // 清空处理
    if (field === 'start') startDate.value = ''; // 清开始日
    else dueDate.value = ''; // 清截止日
    return; // 结束
  } // 空值结束
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) { // 合法日期格式立即同步日历
    if (field === 'start') startDate.value = cleaned; // 写入开始日
    else dueDate.value = cleaned; // 写入截止日
    const [y, m] = cleaned.split('-').map(Number); // 同步日历月份
    calendarYear.value = y; // 更新年
    calendarMonth.value = m - 1; // 更新月
  } // 校验结束
} // 手输解析结束

/**
 * 一键清空开始时间、截止时间与提醒并保存
 */
function handleClearAll(): void { // 定义全部清除函数
  startDate.value = ''; // 清开始日
  dueDate.value = ''; // 清截止日
  reminderPreset.value = 'none'; // 清提醒
  emit('save', { // 立即提交清空结果
    taskId: props.task.id, // 任务 ID
    data: { isAllDay: false, startAt: null, dueAt: null, startDate: null, dueDate: null, reminderPreset: 'none', reminderTriggerAt: null }, // 全空载荷
  }); // 派发结束
  emit('close'); // 关闭浮层
} // 全部清除结束

/**
 * 校验并提交当前时间与提醒配置
 */
function handleConfirm(): void { // 定义确定保存函数
  errorText.value = ''; // 重置报错
  const isAllDay = !useSpecificTime.value; // 计算全天标记
  if (isAllDay) { // 全天区间校验
    if (startDate.value && dueDate.value && startDate.value > dueDate.value) { // 拦截倒置
      errorText.value = '截止日期不能早于开始日期'; // 提示错误
      return; // 拦截
    } // 校验结束
  } else { // 具体时间区间校验
    if (computedStartAt.value !== null && computedDueAt.value !== null && computedStartAt.value > computedDueAt.value) { // 拦截倒置
      errorText.value = '截止时间不能早于开始时间'; // 提示错误
      return; // 拦截
    } // 校验结束
  } // 模式校验结束

  const nextDueAt = isAllDay ? null : computedDueAt.value; // 目标具体截止
  const nextDueDate = isAllDay ? (dueDate.value || null) : null; // 目标全天截止
  const changed = props.task.isAllDay !== isAllDay || // 判断计划是否变化
    props.task.dueAt !== nextDueAt ||
    props.task.dueDate !== nextDueDate ||
    (props.task.reminder?.preset ?? 'none') !== reminderPreset.value; // 变化判定结束

  if (reminderPreset.value !== 'none') { // 校验提醒合法性
    if (!dueDate.value) { // 必须设置截止日期
      errorText.value = '请先选择截止日期再设置提醒'; // 提示
      return; // 拦截
    } // 截止校验结束
    if (changed && (previewTriggerAt.value === null || previewTriggerAt.value <= Date.now())) { // 拦截过去提醒
      errorText.value = '请选择未来的提醒时间，或改为不提醒'; // 提示
      return; // 拦截
    } // 未来校验结束
  } // 提醒校验结束

  emit('save', { // 派发保存事件
    taskId: props.task.id, // 任务 ID
    data: {
      isAllDay, // 全天标记
      startAt: isAllDay ? null : computedStartAt.value, // 开始时刻
      dueAt: nextDueAt, // 截止时刻
      startDate: isAllDay ? (startDate.value || null) : null, // 开始日
      dueDate: nextDueDate, // 截止日
      reminderPreset: reminderPreset.value, // 提醒预设
      reminderTriggerAt: previewTriggerAt.value, // 本地触发时刻
    }, // 载荷结束
  }); // 派发结束
  emit('close'); // 关闭浮层
} // 确定保存结束

/**
 * 点击浮层外部或按下 Esc 时关闭浮层
 */
function handleDocumentMouseDown(event: MouseEvent): void { // 定义外部点击检测函数
  const target = event.target as HTMLElement | null; // 点击目标
  if (target?.closest('.lark-select-menu')) return; // 点击全局下拉选项时不关闭日历浮层
  if (popoverRef.value && target && !popoverRef.value.contains(target)) { // 落在浮层外
    emit('close'); // 关闭浮层
  } // 判断结束
} // 检测结束

/**
 * 按 Esc 键快捷关闭浮层
 */
function handleDocumentKeyDown(event: KeyboardEvent): void { // 定义按键关闭函数
  if (event.key === 'Escape') emit('close'); // Esc 关闭
} // 按键结束

onMounted(() => { // 挂载时绑定外部点击与 Esc 监听
  window.setTimeout(() => { // 延迟一帧避免打开时的本次点击立即触发关闭
    document.addEventListener('mousedown', handleDocumentMouseDown); // 绑定点击监听
    document.addEventListener('keydown', handleDocumentKeyDown); // 绑定键盘监听
  }, 0); // 延迟结束
}); // 挂载结束

onBeforeUnmount(() => { // 卸载时清理监听
  document.removeEventListener('mousedown', handleDocumentMouseDown); // 解绑点击
  document.removeEventListener('keydown', handleDocumentKeyDown); // 解绑键盘
}); // 卸载结束
</script>

<template>
  <div ref="popoverRef" class="task-inline-popover task-schedule-popover" :style="popoverStyle" @click.stop>
    <div class="task-pop-cal-head">
      <span class="task-pop-cal-title">{{ calendarYear }}年 {{ calendarMonth + 1 }}月</span>
      <div class="task-pop-cal-navs">
        <button type="button" class="task-cal-nav" aria-label="上个月" @click="shiftMonth(-1)">
          <ChevronLeft :size="15" />
        </button>
        <button type="button" class="task-cal-nav" aria-label="下个月" @click="shiftMonth(1)">
          <ChevronRight :size="15" />
        </button>
      </div>
    </div>

    <div class="task-calendar-weekdays">
      <span v-for="w in ['日', '一', '二', '三', '四', '五', '六']" :key="w">{{ w }}</span>
    </div>

    <div class="task-calendar-grid">
      <button
        v-for="cell in calendarCells"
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
        @click="handlePickDay(cell.dateStr)"
      >
        {{ cell.day }}
      </button>
    </div>

    <div class="task-pop-inputs">
      <div :class="['task-pop-input-row', { 'is-focused': activeField === 'start' }]" @click="activeField = 'start'">
        <input
          type="text"
          class="task-pop-date-input"
          :value="startDate ? startDate.replace(/-/g, '/') : ''"
          placeholder="开始日期 (YYYY/MM/DD)"
          @focus="activeField = 'start'"
          @change="handleManualDateInput('start', ($event.target as HTMLInputElement).value)"
        />
        <!-- 开始时间复用原有状态，替换浏览器原生时分下拉框。 -->
        <TaskTimeInput
          v-if="useSpecificTime && startDate"
          v-model="startTime"
          ariaLabel="开始时间"
        />
      </div>

      <div :class="['task-pop-input-row', { 'is-focused': activeField === 'due' }]" @click="activeField = 'due'">
        <input
          type="text"
          class="task-pop-date-input"
          :value="dueDate ? dueDate.replace(/-/g, '/') : ''"
          placeholder="截止日期 (YYYY/MM/DD)"
          @focus="activeField = 'due'"
          @change="handleManualDateInput('due', ($event.target as HTMLInputElement).value)"
        />
        <!-- 截止时间使用同一控件，保存及提醒计算保持现有链路。 -->
        <TaskTimeInput
          v-if="useSpecificTime && dueDate"
          v-model="dueTime"
          ariaLabel="截止时间"
        />
      </div>
    </div>

    <label class="task-pop-checkbox">
      <input v-model="useSpecificTime" type="checkbox" />
      <span>具体时间</span>
    </label>

    <div class="task-pop-reminder-row">
      <Bell :size="14" class="task-pop-bell" />
      <span class="task-pop-reminder-label">到期提醒</span>
      <div class="task-pop-reminder-select-wrap">
        <LarkSelect
          :model-value="reminderPreset"
          :options="reminderOptions"
          variant="field"
          :disabled="!dueDate"
          aria-label="到期提醒"
          @update:model-value="reminderPreset = $event as TaskReminderPreset"
        />
      </div>
    </div>

    <p v-if="errorText" class="task-pop-hint is-error">{{ errorText }}</p>
    <p v-else-if="previewTriggerAt" class="task-pop-hint">提醒时刻：{{ formatTriggerPreview(previewTriggerAt) }}</p>

    <div class="task-pop-footer">
      <button type="button" class="task-pop-clear-btn" @click="handleClearAll">全部清除</button>
      <button type="button" class="task-pop-confirm-btn" @click="handleConfirm">确定</button>
    </div>
  </div>
</template>
