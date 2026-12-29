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
  if (menuRef.value && !menuRef.value.contains(event.target as Node)) { // 点击在菜单外部
    emit('close'); // 通知关闭
  } // 判断结束
} // 检测函数结束

/**
 * 监听 Esc 键快速关闭右键菜单
 */
function handleKeyDown(event: KeyboardEvent): void { // 定义键盘监听函数
  if (event.key === 'Escape') emit('close'); // 按下 Esc 关闭
} // 键盘监听结束

/**
 * 窗口滚动或缩放时自动关闭避免定位漂移
 */
function handleWindowChange(): void { // 定义窗口变化监听函数
  emit('close'); // 关闭菜单
} // 监听函数结束

watch(() => [props.x, props.y, props.items], () => { void adjustPosition(); }, { immediate: true }); // 坐标或菜单内容变更时重新防溢出对齐

onMounted(() => { // 挂载时注册全局关闭事件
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
  entry.onClick(); // 执行回调
} // 点击函数结束
</script>

<template>
  <Teleport to="body">
    <div
      v-if="items.length > 0"
      ref="menuRef"
      class="lark-context-menu"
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
