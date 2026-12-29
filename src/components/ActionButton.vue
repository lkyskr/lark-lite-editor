<template>
  <!-- 共用原生按钮。默认不提交表单，调用方可透传 submit、禁用状态、键盘事件和可访问名称。 -->
  <button type="button" class="topbar-action-btn"><slot /></button>
</template>

<style scoped>
/* 键盘导航时保留可见焦点，颜色跟随当前主题。 */
button:focus-visible {
  outline: 2px solid var(--brand-primary);
  outline-offset: 2px;
}
/* 操作处理中阻止重复点击，并保留原有尺寸。 */
button:disabled {
  cursor: not-allowed;
  opacity: 0.65;
}
</style>
