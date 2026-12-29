<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'; // 引入 Vue 组合式 API
import { Check, ChevronDown } from 'lucide-vue-next'; // 引入选中蓝勾与展开箭头图标

/**
 * 全局统一下拉选项数据结构
 */
export interface LarkSelectOption { // 导出下拉选项接口
  value: string; // 选项唯一值
  label: string; // 展示文案
} // 接口结束

const props = withDefaults( // 声明全局下拉组件属性与默认值
  defineProps<{
    modelValue: string; // 当前选中值
    options: LarkSelectOption[]; // 可选列表
    disabled?: boolean; // 是否禁用
    variant?: 'pill' | 'field'; // 外观变体：pill 为工具栏胶囊，field 为表单输入框风格
    active?: boolean; // pill 模式下是否展示淡蓝激活态
    placeholder?: string; // 无匹配项时的占位文案
    ariaLabel?: string; // 无障碍标签
  }>(),
  {
    disabled: false, // 默认启用
    variant: 'field', // 默认表单风格
    active: false, // 默认不高亮
    placeholder: '请选择', // 默认占位符
    ariaLabel: '下拉选择', // 默认无障碍说明
  },
); // Props 结束

const emit = defineEmits<{ // 声明值变更事件
  (e: 'update:modelValue', value: string): void; // 更新选中值
}>(); // Emits 结束

const triggerRef = ref<HTMLButtonElement | null>(null); // 触发按钮引用
const menuRef = ref<HTMLElement | null>(null); // 弹出菜单引用
const isOpen = ref(false); // 菜单是否展开
const menuStyle = ref<Record<string, string>>({}); // 浮层视口固定定位样式

const currentLabel = computed<string>(() => { // 计算当前选中项展示文案
  return props.options.find((item) => item.value === props.modelValue)?.label ?? props.placeholder; // 查找文案或回退占位
}); // currentLabel 结束

/**
 * 根据触发按钮位置计算防溢出的视口固定定位坐标
 */
function updateMenuPosition(): void { // 定义定位计算函数
  const el = triggerRef.value; // 获取按钮 DOM
  if (!el) return; // 未挂载跳过
  const rect = el.getBoundingClientRect(); // 读取视口位置
  const minWidth = Math.max(158, Math.round(rect.width)); // 至少与触发器等宽且不小于 158px
  const estimatedHeight = Math.min(260, props.options.length * 38 + 16); // 估算浮层高度
  const vw = window.innerWidth; // 视口宽
  const vh = window.innerHeight; // 视口高
  const left = Math.max(12, Math.min(rect.left, vw - minWidth - 12)); // 横向防溢出
  const spaceBelow = vh - rect.bottom; // 下方剩余空间
  const top = spaceBelow >= estimatedHeight + 10 // 下方足够时向下展开，否则向上翻折
    ? rect.bottom + 6 // 按钮正下方 6px
    : Math.max(12, rect.top - estimatedHeight - 6); // 按钮上方 6px
  menuStyle.value = { left: `${left}px`, top: `${top}px`, minWidth: `${minWidth}px` }; // 写入样式
} // 定位计算结束

/**
 * 切换展开或收起下拉浮层
 */
function toggleOpen(): void { // 定义切换展开函数
  if (props.disabled) return; // 禁用态忽略
  if (isOpen.value) { // 已展开则收起
    isOpen.value = false; // 关闭
    return; // 结束
  } // 关闭分支结束
  updateMenuPosition(); // 计算最新坐标
  isOpen.value = true; // 展开浮层
} // 切换结束

/**
 * 选中指定选项并自动关闭浮层
 */
function selectOption(value: string): void { // 定义选择选项函数
  emit('update:modelValue', value); // 派发新值
  isOpen.value = false; // 关闭浮层
} // 选择结束

/**
 * 点击外部区域时收起浮层
 */
function handleDocumentMouseDown(event: MouseEvent): void { // 定义外部点击检测函数
  if (!isOpen.value) return; // 未展开跳过
  const target = event.target as Node | null; // 点击目标
  if (!target) return; // 判空
  if (triggerRef.value?.contains(target) || menuRef.value?.contains(target)) return; // 点击在组件内部不关闭
  isOpen.value = false; // 外部点击收起
} // 外部检测结束

/**
 * 按 Esc 键快捷关闭或窗口滚动/缩放时关闭避免定位漂移
 */
function handleKeyDown(event: KeyboardEvent): void { // 定义按键处理函数
  if (isOpen.value && event.key === 'Escape') isOpen.value = false; // Esc 收起
} // 按键结束

function handleViewportChange(): void { // 定义视口变化更新定位函数
  if (isOpen.value) updateMenuPosition(); // 展开时跟随同步坐标
} // 视口变化结束

onMounted(() => { // 挂载全局收起监听
  document.addEventListener('mousedown', handleDocumentMouseDown); // 监听外部点击
  document.addEventListener('keydown', handleKeyDown); // 监听 Esc
  window.addEventListener('resize', handleViewportChange); // 监听窗口缩放
}); // 挂载结束

onBeforeUnmount(() => { // 卸载清理监听
  document.removeEventListener('mousedown', handleDocumentMouseDown); // 解绑点击
  document.removeEventListener('keydown', handleKeyDown); // 解绑按键
  window.removeEventListener('resize', handleViewportChange); // 解绑缩放
}); // 卸载结束
</script>

<template>
  <button
    ref="triggerRef"
    type="button"
    :disabled="disabled"
    :aria-label="ariaLabel"
    aria-haspopup="listbox"
    :aria-expanded="isOpen"
    :class="[
      'lark-select-trigger',
      `is-${variant}`,
      { 'is-open': isOpen, 'is-active': active, 'is-disabled': disabled },
    ]"
    @click.stop="toggleOpen"
  >
    <slot name="icon" />
    <span class="lark-select-label">{{ currentLabel }}</span>
    <ChevronDown v-if="variant === 'field'" :size="14" :class="['lark-select-chevron', { 'is-open': isOpen }]" />
  </button>

  <Teleport to="body">
    <div
      v-if="isOpen"
      ref="menuRef"
      class="lark-select-menu"
      :style="menuStyle"
      role="listbox"
      :aria-label="ariaLabel"
      @mousedown.stop
      @click.stop
    >
      <button
        v-for="opt in options"
        :key="opt.value"
        type="button"
        role="option"
        :aria-selected="opt.value === modelValue"
        :class="['lark-select-option', { 'is-selected': opt.value === modelValue }]"
        @click="selectOption(opt.value)"
      >
        <span class="lark-select-option-label">{{ opt.label }}</span>
        <Check v-if="opt.value === modelValue" :size="15" class="lark-select-check" />
      </button>
    </div>
  </Teleport>
</template>
