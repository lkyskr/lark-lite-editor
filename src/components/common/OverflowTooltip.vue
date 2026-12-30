<script setup lang="ts">
/** 超长文本溢出提示小浮窗：仅在文字实际被省略截断时弹出飞书同款带尖角深色浮窗。 */
import { onBeforeUnmount, ref } from 'vue'; // 管理浮窗显示与屏幕绝对坐标。

/** 浮窗组件接收的展示文案与定位配置。 */
const props = withDefaults(defineProps<{
  text: string; // 完整标题文本。
  placement?: 'right' | 'top'; // 优先弹出方向：侧栏默认右侧，表格默认上方。
  anchorSelector?: string; // 可选外层行容器选择器，右侧弹出时避开行内操作按钮。
  alwaysShow?: boolean; // 是否强制展示（如窄栏强制截断场景）。
}>(), {
  placement: 'right', // 默认向右弹出，复刻飞书侧栏提示效果。
  anchorSelector: '', // 默认以自身元素边缘定位。
  alwaysShow: false, // 默认仅溢出时弹出。
});

const triggerRef = ref<HTMLElement | null>(null); // 被监测是否溢出的文本元素引用。
const visible = ref(false); // 浮窗当前是否可见。
const resolvedPlacement = ref<'right' | 'top'>('right'); // 实际渲染方向（视口边界不足时自动折返）。
const posX = ref(0); // 浮窗锚点水平坐标（像素）。
const posY = ref(0); // 浮窗锚点垂直坐标（像素）。

const TOOLTIP_GAP_PX = 10; // 浮窗与触发边缘的间距（像素）。
const TOOLTIP_ESTIMATED_MAX_WIDTH = 280; // 用于判断右侧是否放得下的估算宽度（像素）。

/** 检测文本是否溢出并计算浮窗绝对坐标，无返回值。 */
function handleMouseEnter(): void {
  const el = triggerRef.value; // 读取文本元素。
  if (!el || !props.text.trim()) { // 空文本或未挂载不弹出。
    return; // 直接退出。
  }
  const isOverflow = el.scrollWidth > el.clientWidth + 1; // 判断文本是否发生水平截断。
  if (!props.alwaysShow && !isOverflow) { // 未溢出且非强制显示时不打扰用户。
    return; // 不显示浮窗。
  }
  const anchorEl = props.anchorSelector ? (el.closest(props.anchorSelector) as HTMLElement | null) ?? el : el; // 优先贴合整行外缘避开行尾按钮。
  const rect = anchorEl.getBoundingClientRect(); // 读取视口绝对位置。
  const canPlaceRight = props.placement === 'right' && (window.innerWidth - rect.right) >= TOOLTIP_ESTIMATED_MAX_WIDTH; // 检查右侧可用空间。

  if (canPlaceRight) { // 在目标行右侧垂直居中弹出。
    resolvedPlacement.value = 'right'; // 左侧朝向目标的小尖角。
    posX.value = rect.right + TOOLTIP_GAP_PX; // 留出尖角间距。
    posY.value = rect.top + rect.height / 2; // 垂直对齐行中线。
  } else { // 顶部居中弹出（用于宽表格或右侧空间不足时）。
    resolvedPlacement.value = 'top'; // 底部朝向目标的小尖角。
    posX.value = rect.left + rect.width / 2; // 水平居中。
    posY.value = rect.top - TOOLTIP_GAP_PX; // 上方留出尖角间距。
  }
  visible.value = true; // 显示浮窗。
}

/** 鼠标离开或触发元素滚动时隐藏浮窗，无返回值。 */
function handleHide(): void {
  visible.value = false; // 立即收起浮窗。
}

/** 组件卸载前确保隐藏浮窗。 */
onBeforeUnmount(() => {
  visible.value = false; // 释放显示态。
});
</script>

<template>
  <span
    ref="triggerRef"
    class="overflow-tooltip-trigger"
    @mouseenter="handleMouseEnter"
    @mouseleave="handleHide"
    @mousedown="handleHide"
  >
    <slot>{{ text }}</slot>
  </span>

  <!-- 挂载到 body 彻底避免被侧栏 overflow: hidden 裁切。 -->
  <Teleport to="body">
    <div
      v-if="visible"
      :class="['overflow-tooltip-bubble', `is-${resolvedPlacement}`]"
      :style="{ left: `${posX}px`, top: `${posY}px` }"
      role="tooltip"
    >
      <span class="overflow-tooltip-arrow" />
      <span class="overflow-tooltip-content">{{ text }}</span>
    </div>
  </Teleport>
</template>

<style scoped>
.overflow-tooltip-trigger { /* 继承父容器宽度并启用单行省略号截断。 */
  display: block; /* 块级盒模型保证 scrollWidth 与 clientWidth 精确可测。 */
  overflow: hidden; /* 隐藏超出部分。 */
  text-overflow: ellipsis; /* 超长显示省略号。 */
  white-space: nowrap; /* 单行展示。 */
  min-width: 0; /* 允许在 Flex/Grid 内收缩。 */
  max-width: 100%; /* 不超出父容器边界。 */
}
</style>

<style>
/* Teleport 到 body 的深色带尖角浮窗样式（全部使用 theme.css 语义变量）。 */
.overflow-tooltip-bubble {
  position: fixed; /* 脱离文档流与侧栏裁切容器。 */
  z-index: 3000; /* 浮于所有菜单与工作区之上。 */
  pointer-events: none; /* 不拦截鼠标点击或悬停。 */
  max-width: 320px; /* 超长标题自动折行不撑破屏幕。 */
  padding: 7px 12px; /* 飞书同款舒适内边距。 */
  border-radius: 8px; /* 柔和圆角气泡。 */
  background: var(--bg-tooltip); /* 深炭黑浮窗底色。 */
  color: var(--text-tooltip); /* 高对比纯白文字。 */
  box-shadow: var(--shadow-popup); /* 主题柔和阴影。 */
  font-size: 13px; /* 清晰可读字号。 */
  line-height: 1.45; /* 多行折行行高。 */
  word-break: break-word; /* 允许长英文单词折行。 */
}

.overflow-tooltip-bubble.is-right {
  transform: translateY(-50%); /* 右侧弹出时垂直居中对齐目标行。 */
}

.overflow-tooltip-bubble.is-top {
  transform: translate(-50%, -100%); /* 上方弹出时水平居中。 */
}

.overflow-tooltip-arrow {
  position: absolute; /* 相对浮窗边缘定位小尖角。 */
  width: 8px; /* 菱形边长。 */
  height: 8px; /* 菱形边长。 */
  background: var(--bg-tooltip); /* 与浮窗底色完全一致。 */
  transform: rotate(45deg); /* 旋转 45 度形成尖角。 */
}

.overflow-tooltip-bubble.is-right .overflow-tooltip-arrow {
  left: -4px; /* 贴合浮窗左侧边缘指向目录行。 */
  top: 50%; /* 垂直居中。 */
  margin-top: -4px; /* 居中微调。 */
}

.overflow-tooltip-bubble.is-top .overflow-tooltip-arrow {
  left: 50%; /* 水平居中。 */
  bottom: -4px; /* 贴合浮窗底部指向目标文本。 */
  margin-left: -4px; /* 居中微调。 */
}

.overflow-tooltip-content {
  position: relative; /* 位于尖角上方，确保文字不被遮挡。 */
  z-index: 1; /* 层级高于尖角。 */
}
</style>
