<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch, type Component } from 'vue'; // 引入 Vue 组合式 API 与组件类型

/**
 * 右键菜单单条菜单项或分割线数据结构
 */
export type ContextMenuEntry = // 导出右键菜单条目联合类型
  | {
      type: 'divider'; // 分割线类型
      id: string; // 唯一键
    }
  | {
      type?: 'item'; // 普通操作项类型
      id: string; // 唯一键
      label: string; // 中文菜单文案
      icon?: Component; // 左侧图标 Vue 组件
      shortcut?: string; // 右侧快捷键提示
      danger?: boolean; // 是否显示警示红
      disabled?: boolean; // 是否禁用
      onClick: () => void; // 点击回调
    }; // 联合类型结束

const props = defineProps<{ // 声明组件接收的属性
  x: number; // 右键点击的视口 X 坐标
  y: number; // 右键点击的视口 Y 坐标
  items: ContextMenuEntry[]; // 菜单条目数组
  returnFocus?: HTMLElement; // 键盘打开菜单时的触发元素，鼠标和编辑器菜单默认不转移焦点。
  toggleTrigger?: boolean; // 仅加号菜单将来源按钮交给调用方切换，默认不改变其他菜单外点关闭。
  variant?: 'default' | 'rail'; // 仅导航加号菜单使用窄版比例，原有上下文菜单尺寸保持不变。
  focusOnOpen?: boolean; // 默认沿用键盘首项聚焦；加号菜单由鼠标打开时不额外给首项画焦点框。
}>(); // Props 结束

const emit = defineEmits<{ // 声明关闭事件
  (e: 'close'): void; // 请求关闭右键菜单事件
}>(); // Emits 结束

const menuRef = ref<HTMLDivElement | null>(null); // 持有菜单 DOM 引用用于边界测量
const pos = ref({ left: props.x, top: props.y }); // 维护经过防溢出修正后的最终坐标

/**
 * 测量菜单实际宽高并自动修正边界，避免超出屏幕右侧或底部
 */
async function adjustPosition(): Promise<void> { // 定义边界修正函数
  await nextTick(); // 等待 DOM 渲染完成再测量
  const el = menuRef.value; // 读取菜单 DOM 引用
  if (!el) return; // 未挂载退出
  const rect = el.getBoundingClientRect(); // 读取实际渲染尺寸
  const margin = 10; // 与屏幕边缘保留的安全间距
  const nextLeft = props.x + rect.width + margin > window.innerWidth ? Math.max(margin, props.x - rect.width) : props.x; // 右溢出左翻
  const nextTop = props.y + rect.height + margin > window.innerHeight ? Math.max(margin, window.innerHeight - rect.height - margin) : props.y; // 底溢出上收
  pos.value = { left: nextLeft, top: nextTop }; // 应用修正坐标
} // 边界修正结束

/**
 * 监听外部点击以关闭右键菜单
 */
function handlePointerDown(event: MouseEvent): void { // 定义外部点击检测函数
  if (menuRef.value && !menuRef.value.contains(event.target as Node)
    && !(props.toggleTrigger && props.returnFocus?.contains(event.target as Node))) { // 仅加号触发按钮自行开关，其他菜单照常外点关闭。
    emit('close'); // 通知关闭
  } // 判断结束
} // 检测函数结束

/** 处理键盘事件 event，无返回值；退出时返回触发元素，上下键循环聚焦可用操作。 */
function handleKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape') { // 所有菜单均沿用 Escape 关闭行为。
    props.returnFocus?.focus(); // 键盘打开时将焦点还给原目录节点。
    emit('close'); // 通知调用方卸载菜单。
    return; // 不再处理方向键。
  }
  const menu = menuRef.value; // 读取当前挂载的菜单容器。
  if (!props.returnFocus || !menu || (!menu.contains(document.activeElement)
    && !(props.toggleTrigger && document.activeElement === props.returnFocus))) { // 鼠标打开加号菜单后仍可从来源按钮用方向键进入。
    return; // 焦点在外部时不拦截导航。
  }
  if (event.key === 'Tab') { // 退出传送到页面末尾的菜单，恢复原目录的 Tab 顺序。
    props.returnFocus.focus(); // 从原触发按钮继续浏览。
    emit('close'); // 让浏览器执行默认的向前或向后导航。
    return; // 避免拦截 Tab 默认操作。
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') { // 其余按键由原生按钮处理。
    return; // Enter 和空格仍会触发点击。
  }
  const buttonList = Array.from(menu.querySelectorAll<HTMLButtonElement>('button:enabled')); // 排除分隔线与禁用项。
  const currentIndex = buttonList.indexOf(document.activeElement as HTMLButtonElement); // 当前操作在可用菜单项中的位置。
  const offset = event.key === 'ArrowDown' ? 1 : -1; // 根据方向键选择下一项或上一项。
  event.preventDefault(); // 防止上下键同时滚动背景页面。
  const nextIndex = currentIndex < 0 ? (offset > 0 ? 0 : buttonList.length - 1)
    : (currentIndex + offset + buttonList.length) % buttonList.length; // 从来源按钮进入时选择首项或末项，其余情况沿用循环导航。
  buttonList[nextIndex]?.focus(); // 在首尾间循环，并让浏览器滚动到当前按钮。
} // 键盘监听结束

/** 接收滚动或缩放事件 event，外部布局变化时通知关闭，菜单内部滚动时保持打开，无返回值。 */
function handleWindowChange(event: Event): void {
  if (event.target === menuRef.value) { // 短窗口中键盘或滚轮会触发菜单自身滚动。
    return; // 此时锚点未改变，保留当前菜单。
  }
  emit('close'); // 关闭菜单
} // 监听函数结束

watch(() => [props.x, props.y, props.items], () => { void adjustPosition(); }, { immediate: true }); // 坐标或菜单内容变更时重新防溢出对齐

/** 挂载回调无参数和返回值，初始化键盘焦点并注册卸载时会移除的监听器。 */
onMounted(() => {
  if (props.returnFocus && props.focusOnOpen !== false) { // 鼠标打开时保留按钮焦点，不额外高亮菜单首项。
    menuRef.value?.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true }); // 聚焦首个可用按钮。
  }
  document.addEventListener('mousedown', handlePointerDown, true); // 捕获阶段监听点击
  document.addEventListener('keydown', handleKeyDown); // 监听按键
  window.addEventListener('resize', handleWindowChange); // 监听缩放
  window.addEventListener('scroll', handleWindowChange, true); // 捕获阶段监听滚动
}); // onMounted 结束

onBeforeUnmount(() => { // 卸载时清理全部全局监听
  document.removeEventListener('mousedown', handlePointerDown, true); // 解绑点击
  document.removeEventListener('keydown', handleKeyDown); // 解绑按键
  window.removeEventListener('resize', handleWindowChange); // 解绑缩放
  window.removeEventListener('scroll', handleWindowChange, true); // 解绑滚动
}); // onBeforeUnmount 结束

/**
 * 点击普通菜单项后先关闭菜单再执行动作
 */
function handleItemClick(entry: Extract<ContextMenuEntry, { type?: 'item' }>): void { // 定义菜单点击函数
  if (entry.disabled) return; // 禁用项忽略
  emit('close'); // 关闭菜单
  props.returnFocus?.focus(); // 先恢复键盘来源，再允许动作将焦点移至输入框或弹窗。
  entry.onClick(); // 执行回调
} // 点击函数结束
</script>

<template>
  <Teleport to="body">
    <div
      v-if="items.length > 0"
      ref="menuRef"
      :class="['lark-context-menu', { 'is-rail-menu': variant === 'rail' }]"
      :style="{ left: `${pos.left}px`, top: `${pos.top}px` }"
      @contextmenu.prevent
      @mousedown.prevent
    >
      <template v-for="entry in items" :key="entry.id">
        <div v-if="entry.type === 'divider'" class="context-menu-divider" />
        <button
          v-else
          type="button"
          :disabled="entry.disabled"
          :class="['context-menu-item', { 'is-danger': entry.danger }]"
          @click="handleItemClick(entry)"
        >
          <span class="context-menu-icon">
            <component :is="entry.icon" v-if="entry.icon" :size="14" />
          </span>
          <span class="context-menu-label">{{ entry.label }}</span>
          <span v-if="entry.shortcut" class="context-menu-shortcut">{{ entry.shortcut }}</span>
        </button>
      </template>
    </div>
  </Teleport>
</template>
