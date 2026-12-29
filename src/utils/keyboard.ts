/** 判断 event 键盘事件是否由输入法处理，返回布尔值，不修改事件或焦点。 */
export function isImeKey(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229; // 兼容组合输入结束时已重置 isComposing 但仍发送 229 的浏览器。
}
