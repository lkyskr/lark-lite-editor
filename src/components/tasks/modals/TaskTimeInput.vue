<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'; // 引入派生选项、局部状态与渲染完成等待工具。
import { Check } from 'lucide-vue-next'; // 复用项目已有的选中勾图标。

const props = defineProps<{ // 声明时分输入契约，不负责日期或任务保存。
  modelValue: string; // 父级持有的有效时间，格式为 HH:mm。
  ariaLabel: string; // 区分开始时间和截止时间的无障碍名称。
}>();
const emit = defineEmits<{ // 声明有效时间回传事件。
  (event: 'update:modelValue', value: string): void; // 将规范化后的 HH:mm 写回父级。
}>();
const inputRef = ref<HTMLInputElement | null>(null); // 当前输入框 DOM，用于读取草稿及测量展开方向。
const menuRef = ref<HTMLElement | null>(null); // 列表 DOM，用于将当前候选滚动到可见区域。
const menuVisible = ref(false); // 当前输入框独享的菜单显隐状态，卸载时自动销毁。
const opensAbove = ref(false); // 下方空间不足时向上展开，避免超出视口。
const selectedIndex = ref(0); // 键盘当前浏览的候选索引，范围随是否插入自定义时间而变化。
const minuteStep = 30; // 快捷选项间隔，单位为分钟，手输不受此间隔限制。
const minutesPerDay = 24 * 60; // 一天的分钟数，用于生成全天快捷选项。
const menuHeight = 224; // 菜单最大高度，单位为像素，与局部样式同步。
const regularTimeOptions = Array.from({ length: minutesPerDay / minuteStep }, createTimeOption); // 一次生成全天 48 个半小时选项。
/** 根据当前有效时间生成列表；无参数，返回按时分排序且无重复的选项，不修改基础选项。 */
const timeOptions = computed(() => { // 复用父级有效时间，避免新增自定义时间状态。
  if (regularTimeOptions.includes(props.modelValue)) { // 整点或半点已在基础列表中。
    return regularTimeOptions; // 直接复用列表，避免重复选项。
  }
  return [...regularTimeOptions, props.modelValue].sort(); // HH:mm 字符串按字典顺序即为时间顺序。
});

/** 生成单个快捷选项；_unused 为 Array.from 的空值，index 为候选序号；返回 HH:mm，无副作用或异常。 */
function createTimeOption(_unused: unknown, index: number): string {
  const minutes = index * minuteStep; // 将候选序号转换为距午夜的分钟数。
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`; // 补齐两位时分。
}

/** 打开菜单并定位当前时间；无参数，返回异步完成信号；更新局部状态和滚动位置，无业务写入。 */
async function handleOpen(): Promise<void> {
  if (menuVisible.value) { // 重复点击已打开的输入框时保留当前候选位置。
    return; // 避免覆盖键盘浏览状态。
  }
  const rect = inputRef.value?.getBoundingClientRect(); // 读取输入框实际视口位置。
  opensAbove.value = Boolean(rect && window.innerHeight - rect.bottom < menuHeight + 8 && rect.top >= menuHeight + 8); // 优先向下，空间不足时向上。
  selectedIndex.value = timeOptions.value.indexOf(props.modelValue); // 精确定位当前时间，包括插入的任意分钟选项。
  menuVisible.value = true; // 挂载自定义菜单。
  await nextTick(); // 等待选项 DOM 完成渲染。
  scrollToCurrentOption(); // 保证当前候选立即可见。
}

/** 将当前候选滚动到列表中间；无参数及返回值；只调整菜单滚动位置。 */
function scrollToCurrentOption(): void {
  const menu = menuRef.value; // 获取当前菜单，限制滚动影响范围。
  const option = menu?.children[selectedIndex.value] as HTMLElement | undefined; // 获取当前候选元素及其布局信息。
  if (menu && option) { // 菜单与候选已挂载时才调整滚动。
    menu.scrollTop = option.offsetTop - (menu.clientHeight - option.offsetHeight) / 2; // 将当前时间居中，便于查看前后相邻选项。
  }
}

/** 手输合法时间时立即更新列表；无参数，返回异步完成信号；不处理未输完的文本，不改动输入光标。 */
async function handleInput(): Promise<void> {
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(inputRef.value?.value.trim() ?? ''); // 只接受完整时分，允许输入过程中的临时空值。
  if (!match || Number(match[1]) >= 24) { // 未输完或超出小时范围时保留原有有效时间。
    return; // 不回退正在编辑的文本。
  }
  const value = `${match[1]!.padStart(2, '0')}:${match[2]}`; // 规范化用于列表排序的有效时间。
  emit('update:modelValue', value); // 复用原有父级草稿，使新时间立即成为选中项。
  await nextTick(); // 等待父级模型与派生列表更新。
  selectedIndex.value = timeOptions.value.indexOf(value); // 将候选位置切换至新插入的时间。
  scrollToCurrentOption(); // 在列表中展示新时间及其前后半小时选项。
}

/** 提交输入草稿；无参数及返回值；合法值回传，非法或空值恢复原值，不抛出异常。 */
function handleCommit(): void {
  const input = inputRef.value; // 读取当前输入 DOM，避免为草稿重复建立表单状态。
  if (!input) { // 组件卸载后无需处理。
    return; // 保持父级已有时间。
  }
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(input.value.trim()); // 接受 H:mm 或 HH:mm，分钟限定为 00 至 59。
  if (match && Number(match[1]) < 24) { // 小时必须处于 0 至 23。
    const value = `${match[1]!.padStart(2, '0')}:${match[2]}`; // 将合法输入规范化为 HH:mm。
    emit('update:modelValue', value); // 复用父级原有时间状态和保存链路。
    input.value = value; // 立即显示规范化结果。
  } else { // 非法输入不得传入日期时间组合函数。
    input.value = props.modelValue; // 恢复最近一次有效值。
  }
}

/** 点选或键盘确认候选；value 为 HH:mm；无返回值，回传时间并收起菜单。 */
function handleSelect(value: string): void {
  emit('update:modelValue', value); // 更新父级对应时间字段。
  if (inputRef.value) { // 输入框存在时立即同步显示。
    inputRef.value.value = value; // 防止后续失焦提交旧草稿。
  }
  menuVisible.value = false; // 保留输入框焦点并关闭列表。
}

/** 输入框失焦时提交草稿并关闭菜单；无参数和返回值，不注册全局监听。 */
function handleBlur(): void {
  handleCommit(); // 保留有效的任意分钟输入。
  menuVisible.value = false; // 点击其他字段或浮层外部时关闭当前列表。
}

/** 处理键盘选择；event 为输入框键盘事件；无返回值，方向键浏览、回车确认、Esc 仅关闭当前菜单。 */
async function handleKeyDown(event: KeyboardEvent): Promise<void> {
  if (event.key === 'Escape' && menuVisible.value) { // 优先关闭时间列表，保留父级日历浮层。
    event.stopPropagation(); // 阻止父级全局 Esc 监听关闭整个排期面板。
    menuVisible.value = false; // 收起时间列表。
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { // 用方向键浏览半小时快捷选项。
    event.preventDefault(); // 避免方向键移动文本光标或滚动页面。
    if (!menuVisible.value) { // 菜单关闭时先定位当前时间。
      await handleOpen(); // 等待列表挂载完成。
    } else { // 已打开时按方向移动候选。
      selectedIndex.value = Math.max(0, Math.min(timeOptions.value.length - 1, selectedIndex.value + (event.key === 'ArrowDown' ? 1 : -1))); // 根据包含自定义时间的列表限制索引。
    }
    if (inputRef.value) { // 方向键浏览时同步输入草稿，回车或失焦均可确认该候选。
      inputRef.value.value = timeOptions.value[selectedIndex.value]!; // 仅更新当前草稿，交由统一提交入口回传。
    }
    scrollToCurrentOption(); // 滚动跟随键盘候选。
  } else if (event.key === 'Enter') { // 回车优先提交手输的有效时间。
    event.preventDefault(); // 阻止意外触发表单提交。
    handleCommit(); // 接受任意分钟，不强制对齐半小时。
    menuVisible.value = false; // 确认后关闭候选列表。
  }
}
</script>

<template>
  <!-- 输入和菜单保留在日历浮层内部，复用父级的外部点击判断。 -->
  <div class="task-time-picker">
    <!-- 使用文本输入替代原生 time，避免浏览器绘制双列时分面板。 -->
    <input
      ref="inputRef"
      type="text"
      class="task-pop-time-input"
      :value="modelValue"
      :aria-label="ariaLabel"
      :aria-expanded="menuVisible"
      aria-haspopup="listbox"
      placeholder="HH:mm"
      autocomplete="off"
      @focus="handleOpen"
      @click="handleOpen"
      @input="handleInput"
      @blur="handleBlur"
      @keydown="handleKeyDown"
    />
    <!-- 阻止菜单按下鼠标造成输入失焦，确保点选先更新模型。 -->
    <div
      v-if="menuVisible"
      ref="menuRef"
      :class="['task-time-menu', { 'is-above': opensAbove }]"
      role="listbox"
      :aria-label="ariaLabel"
      @mousedown.prevent
    >
      <!-- time 为全天半小时选项，index 为键盘浏览位置。 -->
      <button
        v-for="(time, index) in timeOptions"
        :key="time"
        type="button"
        role="option"
        tabindex="-1"
        :aria-selected="time === modelValue"
        :class="['task-time-option', { 'is-selected': time === modelValue, 'is-current': index === selectedIndex }]"
        @click.stop="handleSelect(time)"
      >
        {{ time }}
        <!-- 当前已保存到父级草稿的时间显示蓝色勾。 -->
        <Check v-if="time === modelValue" :size="15" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.task-time-picker { /* 相对输入框定位菜单，不新增全局资源或监听。 */
  position: relative; /* 菜单与输入框保持对齐。 */
  flex: none; /* 防止日期字段挤压时间输入。 */
}
.task-time-menu { /* 飞书式单列时间快捷列表。 */
  position: absolute; /* 浮在日历内容上方，不挤压布局。 */
  top: calc(100% + 6px); /* 输入框下方保留少量间距。 */
  right: 0; /* 与时间输入框右边缘对齐。 */
  z-index: 1; /* 覆盖日历内其他输入行。 */
  width: 158px; /* 为时分和选中勾预留清晰空间。 */
  max-height: 224px; /* 一次显示约六项，其余滚动查看。 */
  overflow-y: auto; /* 支持滚轮浏览全天选项。 */
  overscroll-behavior: contain; /* 列表到边界时避免带动外层滚动。 */
  padding: 4px; /* 选项与浮层边框之间留白。 */
  border: 1px solid var(--border-color); /* 复用主题细边框。 */
  border-radius: 8px; /* 与现有浮层圆角保持协调。 */
  background: var(--bg-surface); /* 明暗主题共用表面色。 */
  box-shadow: var(--shadow-popup); /* 复用菜单阴影。 */
}
.task-time-menu.is-above { /* 视口底部空间不足时向上展开。 */
  top: auto; /* 取消默认向下定位。 */
  bottom: calc(100% + 6px); /* 对齐输入框上边缘。 */
}
.task-time-option { /* 单行时间选项。 */
  display: flex; /* 时间和勾横向排列。 */
  align-items: center; /* 垂直居中。 */
  justify-content: space-between; /* 勾靠右显示。 */
  width: 100%; /* 整行可点选。 */
  min-height: 36px; /* 提供舒适的鼠标点击区域。 */
  padding: 0 10px; /* 保留左右留白。 */
  border: none; /* 移除按钮原生边框。 */
  border-radius: 5px; /* 悬停背景使用小圆角。 */
  background: var(--bg-surface); /* 默认融入菜单表面。 */
  color: var(--text-primary); /* 默认使用主文字色。 */
  font: inherit; /* 继承应用字体。 */
  font-size: 14px; /* 时间列表使用清晰字号。 */
  cursor: pointer; /* 提示可选择。 */
}
.task-time-option:hover,
.task-time-option.is-current { /* 鼠标和键盘候选共用柔和灰底。 */
  background: var(--bg-hover); /* 复用明暗主题悬停色。 */
}
.task-time-option.is-selected { /* 当前选中时间使用品牌蓝。 */
  color: var(--brand-primary); /* 时间文字与勾同步高亮。 */
}
</style>
