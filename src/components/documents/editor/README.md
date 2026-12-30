# 文档编辑器界面

承载文档正文编辑、标题与标签、大纲、查找替换及悬浮/表格工具栏。底层扩展位于 `src/extensions/`。

- [DocumentWorkspace.vue](DocumentWorkspace.vue) · 文档编辑主工作区（装配顶栏、横幅、画布、大纲与反向链接）
- [DocumentTopbar.vue](DocumentTopbar.vue) · 文档编辑顶栏（面包屑、保存状态、工具按钮与更多菜单）
- [LarkEditor.vue](LarkEditor.vue) · 编辑器主组件
- [DocumentTags.vue](DocumentTags.vue) · 文档标签栏
- [OutlinePanel.vue](OutlinePanel.vue) · 文档大纲面板
- [FindReplaceBar.vue](FindReplaceBar.vue) · 页内查找与替换条
- [BlockHandle.vue](BlockHandle.vue) · 块级拖拽与操作手柄
- [FloatingBubbleMenu.vue](FloatingBubbleMenu.vue) · 选中文本悬浮格式菜单
- [TableToolbar.vue](TableToolbar.vue) · 表格编辑工具栏

[返回上级目录](../README.md)
