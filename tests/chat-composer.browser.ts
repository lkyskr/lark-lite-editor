/** 富文本输入真实浏览器回归：隔离草稿及发送事件，覆盖格式、布局、代码块和输入法保护。 */
import { createApp, h, nextTick, ref } from 'vue'; // 挂载生产工作区并同步草稿。
import MessagesWorkspace from '@/components/messages/MessagesWorkspace.vue'; // 使用真实输入和发送业务。
import type { LanConversation, LanMessage, SendLanMessageReqParams } from '@/types/lan'; // 合成会话、接收正文与发送契约。
import { parseChatDocument } from '@/features/lan/chatRichText'; // 检查发送格式语义。
import '@/styles/index.css'; // 加载实际主题及代码块样式。

/** condition 为结果，message 为失败诊断；不满足时终止当前测试。 */
function verify(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

/** 无参数异步测试入口；仅挂载内存状态，不读写用户资料或发送网络消息。 */
async function run(): Promise<void> {
  const conversation: LanConversation = { // 测试助手会话，字段使用空状态和固定毫秒时刻。
    id: 'assistant:self', kind: 'assistant', title: '测试接收方', peerDeviceId: null,
    announcement: '', memberIds: [], memberVersion: 0, pinned: false, muted: false, hidden: false,
    unreadCount: 0, draft: '', hasFiles: false, lastMessagePreview: '', lastMessageAt: 1, createdAt: 1, updatedAt: 1,
  };
  const drafts = ref<Record<string, string>>({}); // 生产更新事件同步回父级的隔离草稿。
  const sent: SendLanMessageReqParams[] = []; // 捕获发送事件，不连接真实收件方。
  const messages = ref<LanMessage[]>([]); // 接收侧合成消息，覆盖安全渲染而不读取真实聊天记录。
  const root = document.createElement('div'); // 本测试专用挂载点。
  root.style.cssText = 'width:100%;height:680px'; // 使用浏览器窄视口检测工具栏溢出，固定可用高度为 680 像素。
  document.body.append(root);
  const app = createApp({
    render: () => h(MessagesWorkspace, { // 完整生产工作区，其他功能全部提供空状态。
      conversationList: [conversation], activeConversation: conversation, messageList: messages.value, messagesLoading: false,
      draftMap: drafts.value, scrollTopMap: {}, highlightMessageId: '', nudgeMessageId: '', deviceList: [], transferMap: {},
      transferSpeedMap: {}, documentList: [], taskList: [], allowWindowNudge: false, localIp: '127.0.0.1', sidebarOpen: false,
      onUpdateDraft: (id: string, text: string) => { drafts.value = { ...drafts.value, [id]: text }; }, // 按生产双向绑定回传草稿。
      onSendMessage: (params: SendLanMessageReqParams) => { sent.push(params); }, // 仅记录真实发送处理生成的载荷。
    }),
  });
  /** label 为公开按钮的中文可访问名称；模拟鼠标操作并等待响应式更新。 */
  async function click(label: string): Promise<void> {
    const button = root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`); // 查找生产按钮，不调用组件私有函数。
    verify(Boolean(button), `未找到操作：${label}`);
    button!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); // 验证格式按钮保留选区。
    button!.click();
    await nextTick();
  }
  /** text 为恢复的纯文本草稿；从父级入口替换内容并等待编辑器事务完成。 */
  async function setDraft(text: string): Promise<void> {
    drafts.value = { [conversation.id]: text };
    await nextTick();
    await nextTick();
  }
  try {
    app.mount(root);
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 80)); // useEditor 在 mounted 后创建实例，等待内部 EditorContent 接入 DOM，单位毫秒。
    const input = root.querySelector<HTMLElement>('[role="textbox"][aria-label="消息内容"]')!; // 真实可编辑正文容器。
    const toolbar = root.querySelector<HTMLElement>('.lan-composer-toolbar')!; // 圆角输入框外壳。
    verify(Boolean(input), '富文本输入框未挂载');
    verify(root.querySelector<HTMLButtonElement>('.lan-send-btn')!.disabled, '空正文仍可发送');
    await click('格式'); // 展开 Aa 后应符合截图两行布局。
    verify(root.querySelectorAll('.lan-format-bar button').length === 9, '格式栏缺少按钮');
    verify(input.getBoundingClientRect().bottom <= root.querySelector('.lan-format-bar')!.getBoundingClientRect().top, '正文未放在格式工具上方');
    await setDraft('按时打算');
    input.focus(); // 设置实际浏览器选区，让所有格式应用到同一段文字。
    const range = document.createRange(); // 选择段落文本，不选择外层编辑器。
    range.selectNodeContents(input.querySelector('p')!);
    const selection = window.getSelection()!; // 与 ProseMirror 共享的浏览器选择对象。
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange')); // 通知编辑器选区观察器。
    await new Promise((resolve) => setTimeout(resolve, 60)); // 等待选区同步，单位毫秒。
    for (const label of ['粗体', '删除线', '斜体']) await click(label); // 对同一选区组合三种样式。
    verify(Boolean(input.querySelector('strong')) && Boolean(input.querySelector('s')) && Boolean(input.querySelector('em')), '正文未直接显示组合样式');
    verify(root.querySelector('[aria-label="粗体"]')!.getAttribute('aria-pressed') === 'true', '格式按钮未显示选中态');
    await click('有序列表');
    verify(Boolean(input.querySelector('ol li')), '有序列表未直接排版');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })); // 中文候选确认不得发送。
    verify(sent.length === 0, '输入法选词误发消息');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true })); // Shift+Enter 保留换行。
    verify(sent.length === 0, '换行组合键误发消息');
    await click('发送消息');
    verify(sent.length === 1 && parseChatDocument(sent[0]!.content).content?.[0]?.type === 'orderedList', '发送时丢失列表格式');
    await click('切换发送快捷键'); // 核对工具栏调整后原有发送模式仍可使用。
    const mode = Array.from(document.querySelectorAll<HTMLButtonElement>('.context-menu-item')).find((button) => button.textContent?.includes('Ctrl+Enter 发送')); // 找到实际公共菜单项。
    verify(Boolean(mode), '发送方式菜单缺少原有选项');
    mode!.click();
    await nextTick();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); // Ctrl 模式中普通回车不得发送。
    verify(sent.length === 1, '切换发送模式后普通回车仍发送');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true })); // Ctrl+Enter 继续走生产发送处理。
    verify(sent.length === 2, 'Ctrl+Enter 发送失效');
    await setDraft(''); // 模拟发送成功，输入区恢复空状态。
    input.focus();
    await click('代码块');
    verify(Boolean(input.querySelector('.lark-codeblock')), '代码块没有卡片视图');
    verify(input.textContent!.includes('Plain Text') && input.textContent!.includes('复制'), '代码块缺少语言或复制工具');
    verify(root.querySelector<HTMLButtonElement>('[aria-label="粗体"]')!.disabled, '代码块内普通格式未禁用');
    verify(!root.querySelector<HTMLButtonElement>('[aria-label="代码块"]')!.disabled, '代码块内无法退出代码块');
    const clipboard = new DataTransfer(); // 构造代码粘贴内容，不触碰系统剪贴板。
    clipboard.setData('text/plain', 'const value = 1;\n[大笑] <script>literal</script>'); // 多行代码需保持文字、换行及尖括号。
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true, cancelable: true }));
    await nextTick();
    verify(input.querySelector('pre code')!.textContent === 'const value = 1;\n[大笑] <script>literal</script>', '代码粘贴丢失字面值或换行');
    await click('代码块'); // 退出代码块恢复普通段落。
    await setDraft('[飞书:大笑]'); // 旧草稿恢复仍需去掉来源前缀。
    verify(input.textContent === '[大笑]', '历史表情仍带飞书前缀');
    await click('选择表情');
    const emoji = root.querySelector<HTMLButtonElement>('section[aria-label="默认表情"] button[title="了解"]')!; // 选择真实表情面板中的已有图案。
    verify(Boolean(emoji), '表情面板缺少已有图案');
    emoji.click();
    await nextTick();
    verify(input.textContent!.includes('[了解]') && !input.textContent!.includes('飞书:'), '富文本插入表情异常');
    await click('添加附件');
    verify(root.querySelector('.lan-attach-popover')!.textContent!.includes('发送文件夹'), '丢失原附件入口');
    await click('添加附件');
    verify(toolbar.scrollWidth <= toolbar.clientWidth + 1, '窄屏工具栏横向溢出');
    messages.value = [{ // 通过生产气泡渲染包含组合格式、白名单表情和恶意 HTML 的合成消息。
      id: 'rich-message', conversationId: conversation.id, seq: 1, senderDeviceId: 'test-peer', senderName: '测试对端',
      isSelf: false, kind: 'text', content: '1. **~~*按时打算*~~** [大笑]\n```\n<img src=x onerror=alert(1)>\n```',
      meta: {}, status: 'delivered', liked: false, favorited: false, recalledAt: null, createdAt: 1,
    }]; // 所有时间和标识均为本测试合成值。
    await nextTick();
    const bubble = root.querySelector('.lan-bubble-text')!; // 实际接收方向正文。
    verify(Boolean(bubble.querySelector('ol strong')) && Boolean(bubble.querySelector('.lan-inline-emoji')), '发送后列表、组合格式或表情未正确渲染');
    verify(bubble.querySelector('pre code')!.textContent === '<img src=x onerror=alert(1)>', '消息代码被错误解释');
    verify(bubble.querySelectorAll('img').length === 1, '恶意 HTML 生成了额外图片');
  } finally {
    app.unmount(); // 释放编辑器插件及全部组件监听。
    root.remove(); // 清理本次隔离挂载点。
  }
}
void run().then(() => {
  document.body.dataset.result = 'passed'; // 全部行为完成后报告成功。
}).catch((error: unknown) => {
  document.body.dataset.result = 'failed'; // 失败必须让浏览器运行器明确感知。
  document.body.textContent = error instanceof Error ? error.message : String(error); // 仅输出纯文本诊断。
});
