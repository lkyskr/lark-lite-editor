<template>
  <button type="button" class="topbar-action-btn">
    <!-- 保持唯一原生根节点：注释放在按钮内部，确保生产构建也透传点击、禁用状态、键盘事件及可访问名称；默认不提交表单。 -->
    <slot />
  </button>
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
