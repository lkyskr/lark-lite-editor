<script setup lang="ts">
/** 云文档专属拖放边界：只在主页或编辑工作区挂载，通过区域 DOM 事件接收文件，不监听全局窗口。 */
import { onBeforeUnmount } from 'vue'; // 组件离开云文档时清理拖入视觉状态。
import type { useDocumentImport } from '@/features/documents/useDocumentImport'; // 复用工作区现有导入控制器。

/** 当前工作区的上传控制器，区域只绑定事件并展示提示，不直接写状态。 */
const props = defineProps<{
  state: ReturnType<typeof useDocumentImport>; // 真实队列、区域事件与拖入提示状态。
}>();

/** 无参数卸载回调；切换模块时关闭覆盖层，已经开始的上传由工作区队列继续管理。 */
onBeforeUnmount(() => {
  props.state.resetDrag(); // 不让旧页面的拖入提示出现在新模块。
});
</script>

<template>
  <!-- 外部文件在捕获阶段进入队列，内部文档排序、文字拖选和编辑器图片行为保持原语义。 -->
  <section
    class="document-drop-zone"
    data-document-drop
    @dragenter.capture="props.state.handleDragEnter"
    @dragover.capture="props.state.handleDragOver"
    @dragleave.capture="props.state.handleDragLeave"
    @drop.capture="props.state.handleDrop"
    @dragend="props.state.resetDrag"
    @keydown.esc="props.state.resetDrag"
  >
    <slot />
    <!-- 不接收指针事件，避免遮罩本身使进入/离开事件反复闪烁。 -->
    <div v-if="state.dropVisible.value" class="document-drop-overlay" role="status" aria-live="polite">
      <div class="document-drop-card">
        <svg width="32" height="32" viewBox="0 0 48 48" aria-hidden="true">
          <!-- 蓝色实心云与反白箭头，对齐参考图的上传入口。 -->
          <path d="M12 39a11 11 0 0 1-2-22 14 14 0 0 1 27-1 12 12 0 0 1-1 23Z" class="document-drop-cloud" />
          <path d="m24 13-11 13h7v13h8V26h7Z" class="document-drop-arrow" />
        </svg>
        <span>上传到 云盘</span>
      </div>
    </div>
  </section>
</template>

<style scoped>
.document-drop-zone { /* 区域随实际云文档页面挂载，不包围导航栏或其它业务模块。 */
  position: relative; /* 将提示限定在当前云文档工作区。 */
  display: flex; /* 保留原页面伸展方式。 */
  flex-direction: column; /* 编辑区顶栏与正文仍纵向排列。 */
  flex: 1; /* 占满主工作区剩余空间。 */
  min-width: 0; /* 长文档标题不撑宽区域。 */
  min-height: 0; /* 正文和列表在内部滚动。 */
  overflow: hidden; /* 提示不溢出所属区域。 */
}
.document-drop-overlay { /* 只在文件位于云文档接收区时显示，参考图中的整个窗口淡化。 */
  position: fixed; /* 在窗口居中提示，不随文档列表滚动或改变拖放接收边界。 */
  inset: 0; /* 视觉淡化包括云文档侧栏，实际监听仍只绑定区域 DOM。 */
  z-index: 100; /* 高于列表，低于原生确认弹窗。 */
  display: grid; /* 居中显示唯一上传目标。 */
  place-items: center; /* 水平和垂直居中。 */
  background: var(--bg-drag-scrim); /* 浅色遮罩保留底层列表轮廓。 */
  pointer-events: none; /* 实际 drop 仍落在当前工作区。 */
}
.document-drop-card { /* 参考图的浅蓝色实心目标框。 */
  display: flex; /* 云图标和文字纵向排列。 */
  flex-direction: column; /* 提示位于图标下方。 */
  align-items: center; /* 内容横向居中。 */
  justify-content: center; /* 内容纵向居中。 */
  gap: 16px; /* 与参考图的图标和文字间距一致。 */
  width: min(200px, calc(100% - 40px)); /* 在当前系统缩放下还原参考图的目标框比例。 */
  height: 106px; /* 与目标框宽度保持参考图比例。 */
  border: 1px solid var(--action-emphasis); /* 实线蓝边，不再使用全局虚线边框。 */
  border-radius: 6px; /* 参考图的小圆角。 */
  background: var(--bg-drop-target); /* 比覆盖层更清晰的淡蓝底色。 */
  color: var(--action-emphasis); /* 图标和提示使用强调蓝色。 */
  font-size: 14px; /* 与参考图的目标文字比例一致。 */
}
.document-drop-cloud { /* 实心云图标。 */
  fill: var(--brand-primary); /* 使用现有品牌蓝。 */
}
.document-drop-arrow { /* 云图标中的反白上传箭头。 */
  fill: var(--text-on-brand); /* 与实心蓝底形成清晰对比。 */
}
</style>
