/** 公共确认弹窗的可选展示参数，省略时保持普通确认行为。 */
export interface ConfirmDialogOptions {
  title?: string; // 自定义纯文本标题，例如包含待删除文档名。
  confirmText?: string; // 确认按钮文字。
  danger?: boolean; // 危险操作使用红色强调，并优先聚焦取消按钮。
}
