# 通用控件

`ContextMenu.toggleTrigger` 默认关闭，仅导航加号菜单显式开启：点击来源按钮时由调用方执行开关，避免捕获阶段关闭后同次 click 又打开。原有文档、编辑器和历史右键菜单的外点关闭行为不变；焦点返回仍由 `returnFocus` 控制。

`variant: 'rail'` 只为头像加号菜单启用窄卡片比例，不改变其他右键菜单。`focusOnOpen` 默认沿用首项聚焦，导航菜单由鼠标打开时传 false，避免首项出现不必要的焦点框；键盘打开仍聚焦首项。鼠标打开后也可以从来源按钮用上下键进入菜单。

按钮、菜单和选择器通过属性和事件与业务界面交互。

ContextMenu 接受可选的 returnFocus 触发元素。传入时打开后聚焦首个可用操作，上下键循环移动，Escape 返回触发元素。鼠标打开时省略，保留编辑器选区。

- [ActionButton.vue](ActionButton.vue)
- [ContextMenu.vue](ContextMenu.vue)
- [LarkSelect.vue](LarkSelect.vue)

[返回上级目录](../README.md)
