<script setup lang="ts">
// 使用工作区已有拖动处理，避免每个页面重复注册窗口监听。
import { inject } from 'vue';

// startResize 接收按下事件，交给外层记录横坐标和当前宽度，无返回值。
const startResize = inject<(event: MouseEvent) => void>('startSidebarResize');
// dragging 由应用壳层提供，拖动时维持分隔线高亮。
const dragging = inject('resizingPane');
</script>

<template>
  <!-- 在侧栏右侧复用统一命中区，按下时阻止浏览器选中文字。 -->
  <div
    :class="['pane-resize-handle', { 'is-dragging': dragging === 'sidebar' }]"
    role="separator"
    aria-orientation="vertical"
    aria-label="调节二级菜单宽度"
    title="左右拖动调节侧栏宽度"
    @mousedown.prevent="startResize?.($event)"
  />
</template>
