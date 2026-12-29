/** 全局消息胶囊：复用单个顶层节点和计时器，连续操作时更新最新反馈，不抢占编辑焦点。 */
let messageNode: HTMLDivElement | null = null; // 当前消息节点，仅在显示期间存在。
let dismissTimer: ReturnType<typeof setTimeout> | undefined; // 当前消息的自动移除计时器，更新消息时重置。

/**
 * 显示顶部消息，message 为纯文本，tone 为成功、错误、处理中或默认的说明状态。
 * 返回 void，替换当前消息，处理中等待结果替换，其余自动关闭。DOM 异常向上传递。
 */
export function showMessage(message: string, tone: 'success' | 'error' | 'info' | 'loading' = 'info'): void { // 接受处理中状态，保持默认说明类型。
  clearTimeout(dismissTimer); // 取消上一条消息的移除任务，避免新消息提前消失。
  messageNode?.remove(); // 移除旧消息，确保全局只显示一个胶囊并重新触发入场动效。
  const node = document.createElement('div'); // 创建本次消息节点，供计时器独立持有。
  messageNode = node; // 记录最新消息节点，供后续调用替换。
  node.className = `app-message app-message--${tone}`; // 绑定统一胶囊及状态颜色。
  node.setAttribute('role', tone === 'error' ? 'alert' : 'status'); // 错误立即播报，普通反馈礼貌播报。
  node.setAttribute('aria-atomic', 'true'); // 辅助技术一次朗读完整消息。
  node.setAttribute('popover', 'manual'); // 使用浏览器顶层，确保备份等模态窗口内的反馈仍然可见。
  const icon = document.createElement('span'); // 创建状态图标容器。
  icon.className = 'app-message-icon'; // 指定图标尺寸与状态颜色。
  icon.setAttribute('aria-hidden', 'true'); // 图标仅作视觉辅助，避免重复朗读。
  if (tone !== 'loading') icon.textContent = tone === 'success' ? '✓' : tone === 'error' ? '!' : 'i'; // 处理中由样式绘制转圈，其余显示状态符号。
  const content = document.createElement('span'); // 创建正文容器，支持长消息换行。
  content.className = 'app-message-content'; // 应用正文排版。
  content.textContent = message; // 以纯文本显示内容，禁止注入 HTML。
  node.append(icon, content); // 按参考图将图标和文案分别放在胶囊两端。
  document.body.append(node); // 挂载到页面根部，避免影响现有布局。
  node.showPopover?.(); // 支持 Popover 的浏览器进入顶层，其余浏览器使用固定定位回退。
  if (tone === 'loading') return; // 慢请求期间保留提示，等待成功或失败消息替换。
  /** 自动关闭回调：无参数、无返回值；移除本条消息并释放全局节点引用。 */
  dismissTimer = setTimeout(() => {
    node.remove(); // 消息展示结束后清理 DOM，避免残留隐藏节点。
    messageNode = null; // 释放节点引用，下次调用按需创建。
    dismissTimer = undefined; // 标记当前已无自动关闭任务。
  }, Math.min(10000, Math.max(2600, message.length * 100))); // 按文本长度提供 2.6 至 10 秒阅读时间。
}
