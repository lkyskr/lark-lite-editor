/** 聊天输入条真实浏览器回归：隔离会话与事件接收器，不访问网络或用户聊天记录。 */
import { createApp, h, nextTick, ref } from 'vue'; // 挂载生产组件并等待 DOM 更新。
import MessagesWorkspace from '@/components/messages/MessagesWorkspace.vue'; // 验证实际模板与发送处理逻辑。
import type { LanConversation, LanMessage, SendLanMessageReqParams } from '@/types/lan'; // 使用生产会话、接收消息与发送契约。
import { FEISHU_EMOJI_LIST, getEmojiToken, loadCommonEmojiIds, recordEmojiUse, splitEmojiSegments } from '@/features/lan/emojiCatalog'; // 验证本地资源标记与常用统计，不复制实现。
import '@/styles/index.css'; // 使用真实主题和基础布局样式。

/** condition 为行为结果，message 为诊断；失败抛错，成功不改变业务状态。 */
function verify(condition: boolean, message: string): void {
  if (!condition) { // 立即报告具体失败行为。
    throw new Error(message); // 交浏览器运行器展示纯文本诊断。
  }
}

/** 无参数异步入口；覆盖 UI 布局及重排后的关键输入交互，finally 清理组件。 */
async function run(): Promise<void> {
  const conversation: LanConversation = { // 只存在测试内存中的助手会话。
    id: 'assistant:self', // 不指向真实同事。
    kind: 'assistant', // 助手可以验证发送入口而不需要设备发现。
    title: '测试接收方', // 检查占位文案使用当前会话名称。
    peerDeviceId: null, // 没有真实对端。
    announcement: '', // 无群公告。
    memberIds: [], // 无群成员。
    memberVersion: 0, // 固定合成版本。
    pinned: false, // 不置顶。
    muted: false, // 不免打扰。
    hidden: false, // 保持测试会话可见。
    unreadCount: 0, // 不产生真实未读。
    draft: '', // 初始草稿为空。
    hasFiles: false, // 无历史文件。
    lastMessagePreview: '', // 无历史正文。
    lastMessageAt: 1, // 固定合成时间。
    createdAt: 1, // 固定创建时刻。
    updatedAt: 1, // 固定更新时间。
  };
  const draftMap = ref<Record<string, string>>({}); // 模拟父级持有的会话独立草稿。
  const messageList = ref<LanMessage[]>([]); // 模拟对端返回的文本消息，仍由生产气泡渲染。
  const sentList: SendLanMessageReqParams[] = []; // 只记录发送事件，不向网络发送消息。
  const root = document.createElement('div'); // 当前用例独占挂载点。
  root.style.width = '1000px'; // 宽布局核对参考图中的单行排列，不依赖测试浏览器视口。
  root.style.height = '600px'; // 保证聊天和输入区有正常布局空间。
  document.body.append(root); // 使用真实浏览器 DOM。
  const app = createApp({
    /** 无参数渲染回调；绑定生产消息组件和隔离草稿状态，不模拟内部私有方法。 */
    render: () => h(MessagesWorkspace, {
      conversationList: [conversation], // 使用唯一合成会话。
      activeConversation: conversation, // 直接展示输入条。
      messageList: messageList.value, // 只使用本用例合成的接收正文。
      messagesLoading: false, // 无加载任务。
      draftMap: draftMap.value, // 输入变更通过生产事件回传。
      scrollTopMap: {}, // 无滚动历史。
      highlightMessageId: '', // 不定位消息。
      nudgeMessageId: '', // 不触发震动。
      deviceList: [], // 不加载真实联系人。
      transferMap: {}, // 不创建文件传输。
      transferSpeedMap: {}, // 无活动传输。
      documentList: [], // 不分享真实文档。
      taskList: [], // 无真实任务。
      allowWindowNudge: false, // 不请求桌面提醒。
      localIp: '127.0.0.1', // 合成回环地址。
      sidebarOpen: false, // 单独观察聊天输入本身。
      /** id 为会话编号，text 为生产输入事件返回的草稿；同步父级状态供下次渲染。 */
      onUpdateDraft: (id: string, text: string) => {
        draftMap.value = { ...draftMap.value, [id]: text }; // 不直接修改子组件私有状态。
      },
      /** params 为原发送处理发出的载荷；仅记录，不触发任何对外发送。 */
      onSendMessage: (params: SendLanMessageReqParams) => {
        sentList.push(params); // 捕获原发送路径的实际结果。
      },
    }),
  });
  /** label 为输入栏按钮的可访问名称；点击后等待实际 DOM 更新，缺少入口时抛错。 */
  async function click(label: string): Promise<void> {
    const button = root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`); // 只选择生产公开按钮。
    verify(Boolean(button), `未找到输入操作：${label}`); // 不绕过真实入口。
    button!.click(); // 执行原交互。
    await nextTick(); // 等待对应弹层或输入状态更新。
  }
  try {
    app.mount(root); // 初始化实际消息工作区。
    await nextTick(); // 等待占位与禁用状态回显。
    const textarea = root.querySelector<HTMLTextAreaElement>('.lan-chat-draft')!; // 当前会话真实输入元素。
    const toolbar = root.querySelector<HTMLElement>('.lan-composer-toolbar')!; // 共用的圆角输入外框。
    const tools = root.querySelector<HTMLElement>('.lan-composer-tools')!; // 实际右侧图标工具区。
    verify(textarea.placeholder === '发送给 测试接收方', '输入条占位未显示当前接收方'); // 不加不存在的语音说明。
    verify(toolbar.getBoundingClientRect().height <= 52, '默认输入区仍是多排大工具栏'); // 默认参考布局应保持单行紧凑。
    verify(textarea.getBoundingClientRect().right <= tools.getBoundingClientRect().left, '工具没有放到输入内容右侧'); // 真实几何布局，而非仅检查 class。
    verify(root.querySelector<HTMLButtonElement>('.lan-send-btn')!.disabled, '空草稿仍可点击发送'); // 保留旧空消息约束。
    verify(!toolbar.textContent!.includes('语音') && !toolbar.textContent!.includes('截图'), '加入了未实现功能的占位入口'); // 用户明确要求不要扩展功能。
    textarea.value = '待发送正文'; // 模拟用户编辑正文。
    textarea.dispatchEvent(new Event('input', { bubbles: true })); // 生产 v-model 派发草稿更新。
    await nextTick(); // 等待父级草稿回传与发送可用态。
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })); // 中文输入法选词不可发送。
    verify(sentList.length === 0, '输入法选词错误触发发送'); // 不改变原有输入法保护。
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true })); // Shift+Enter 仍交给原生换行。
    verify(sentList.length === 0, 'Shift+Enter 错误触发发送'); // 模板重排不应改变换行快捷键。
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); // 默认 Enter 发送。
    verify(sentList.length === 1 && sentList[0]?.content === '待发送正文', '默认 Enter 未走原发送路径'); // 保留完整正文载荷。
    await click('切换发送快捷键'); // 右侧小箭头复用原模式切换。
    /** button 为公共菜单操作；只选择原有 Ctrl+Enter 发送模式。 */
    const modeButton = Array.from(document.querySelectorAll<HTMLButtonElement>('.context-menu-item')).find((button) => button.textContent?.includes('Ctrl+Enter 发送')); // 使用实际弹出的模式选项。
    verify(Boolean(modeButton), '发送方式箭头没有展示原有快捷键选项'); // 菜单不能增加其他未实现模式。
    modeButton!.click(); // 通过原有公共菜单提交选择。
    await nextTick(); // 等待菜单关闭及模式更新。
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); // 此时纯 Enter 只换行。
    verify(sentList.length === 1, '切换模式后纯 Enter 仍发送'); // 原快捷键设置有效。
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true })); // Ctrl+Enter 按切换后的模式发送。
    verify(sentList.length === 2, '紧凑发送方式入口失效'); // 不新增其他发送方式。
    await click('展开长文输入'); // 保留原长文功能。
    verify(textarea.getBoundingClientRect().height >= 154, '长文模式没有实际编辑空间'); // 验证可见几何高度。
    await click('收起输入框'); // 回到参考单行布局。
    await click('添加附件'); // 原文件等入口统一收在加号中。
    for (const label of ['发送文件', '发送文件夹', '发送图片', '分享云文档']) { // label 为原先已经实现的附件能力。
      verify(root.querySelector('.lan-composer-tools .lan-attach-popover')!.textContent!.includes(label), `丢失原附件能力：${label}`); // 不删业务能力，也不添加截图或语音。
    }
    await click('添加附件'); // 先关闭附件菜单，避免混淆两个独立浮层。
    await click('选择表情'); // 使用原输入条入口打开新默认包。
    await nextTick(); // 等待面板按实际视口修正位置。
    const panel = root.querySelector<HTMLElement>('.lan-emoji-popover')!; // 当前存活的真实表情面板。
    verify(Boolean(panel), '本地表情面板没有打开'); // 不绕过父级开关。
    verify(panel.querySelectorAll('section[aria-label="默认表情"] .lan-emoji-btn').length === 143, '默认包数量不符合已选截图范围'); // 不混入肤色或扩展包凑数。
    verify(getComputedStyle(panel.querySelector('.lan-emoji-grid')!).gridTemplateColumns.split(' ').length === 9, '默认网格不是截图中的九列'); // 核对真实网格布局。
    verify(panel.querySelectorAll('section[aria-label="最常使用"] .lan-emoji-btn').length === 18, '常用区不是两行十八项'); // 首次打开也有完整常用组合。
    verify(panel.querySelectorAll('[role="tab"]').length === 2, '添加了没有资源的贴纸包或设置入口'); // 底栏只提供实际分类。
    const firstImage = panel.querySelector<HTMLImageElement>('.lan-emoji-btn img')!; // 常用区第一个随包原图。
    await firstImage.decode(); // 在离线 file 夹具中真正加载资源，不只检查 img 标签。
    verify(firstImage.naturalWidth > 0 && firstImage.getAttribute('src')!.startsWith('emoji/feishu/'), '表情未从随包目录显示'); // 禁止运行时 CDN 外链。
    const panelRect = panel.getBoundingClientRect(); // 面板可能从宽聊天区的工具锚点弹出。
    verify(panelRect.left >= 11 && panelRect.right <= window.innerWidth - 11, '窄视口下表情面板溢出'); // 验证实际水平边界修正。
    await click('图案与符号'); // 底部爱心切到已有资源分类。
    verify(panel.querySelector('section[aria-label="图案与符号"] .lan-emoji-btn') !== null, '底部分类没有实际资源'); // 不允许空分类按钮。
    await click('默认表情'); // 返回截图默认网格。
    textarea.value = '前文选中后文'; // 验证在原选区插入，而非无条件追加到末尾。
    textarea.dispatchEvent(new Event('input', { bubbles: true })); // 通过现有 v-model 更新父级草稿。
    await nextTick(); // 等待生产草稿回传。
    textarea.setSelectionRange(2, 4); // 选中中间两字，插入后应完整保留前后文。
    const getEmoji = FEISHU_EMOJI_LIST.find((emoji) => emoji.name === '了解')!; // emoji 为随包索引项，使用截图中的 GET 图案。
    const token = getEmojiToken(getEmoji); // 与真实发送协议共用的可读标记。
    panel.querySelector<HTMLButtonElement>('section[aria-label="默认表情"] button[title="了解"]')!.click(); // 从真实默认网格选择图案。
    await nextTick(); // 等待面板关闭和草稿更新。
    await nextTick(); // 等待插入后的光标恢复回调。
    verify(textarea.value === '前文' + token + '后文', '表情插入破坏原选区或前后正文'); // 发送正文仍为可读纯文本。
    verify(textarea.selectionStart === 2 + token.length, '选择表情后没有恢复正确光标'); // 继续输入不会跑到正文末尾。
    verify(!root.querySelector('.lan-emoji-popover'), '选择后面板没有关闭'); // 原聊天可以立即继续输入。
    verify(loadCommonEmojiIds()[0] === getEmoji.id, '常用区没有持久化本次实际选择'); // 切页或刷新后仍可恢复。
    const smile = FEISHU_EMOJI_LIST.find((emoji) => emoji.name === '微笑')!; // emoji 为另一个真实图案，供次数排序验证。
    recordEmojiUse(getEmoji.id); // GET 累计两次使用。
    recordEmojiUse(smile.id); // 微笑一次使用，不能仅因为更近就覆盖高频项。
    verify(loadCommonEmojiIds()[0] === getEmoji.id, '最常使用错误地只按最近顺序排序'); // 标题对应真实频次。
    verify(splitEmojiSegments('[飞书:不存在] <img src=x onerror=alert(1)>').every((segment) => !segment.emoji), '未知标记或 HTML 进入图片白名单'); // 不能按消息拼接任意图片地址。
    messageList.value = [{
      id: 'received-local-emoji', // 合成对端消息编号。
      conversationId: conversation.id, // 当前隔离会话。
      seq: 1, // 首条接收正文。
      senderDeviceId: 'test-peer', // 非真实设备编号。
      senderName: '测试对端', // 合成展示名称。
      isSelf: false, // 覆盖接收方向的实际气泡。
      kind: 'text', // 不创建新协议类型。
      content: '**' + token + '** `[飞书:了解]` [飞书:不存在] <img src=x onerror=alert(1)>', // 同时验证格式、代码字面量和恶意文本。
      meta: {}, // 不用元数据传入任意图片路径。
      status: 'delivered', // 合成消息已送达。
      liked: false, // 没有点赞状态。
      favorited: false, // 没有收藏状态。
      recalledAt: null, // 正常未撤回消息。
      createdAt: 1, // 固定合成时刻。
    }]; // 通过生产消息渲染路径回显对端正文。
    await nextTick(); // 等待实际气泡绘制。
    const bubble = root.querySelector('.lan-bubble-text')!; // 接收方向的真实正文容器。
    verify(bubble.querySelectorAll('img').length === 1 && Boolean(bubble.querySelector('strong .lan-inline-emoji')), '接收气泡没有安全显示带格式的本地原图'); // 只有白名单标记可以变成图片。
    verify(bubble.querySelector('code')!.textContent === '[飞书:了解]', '代码片段被错误替换成图片'); // 代码示例保持字面量。
    verify(bubble.textContent!.includes('[飞书:不存在]') && bubble.textContent!.includes('<img src=x'), '未知内容没有按普通文本保留'); // HTML 不能注入执行。
    await bubble.querySelector<HTMLImageElement>('.lan-inline-emoji')!.decode(); // 真正加载接收气泡图片，验证相同离线资源路径。
    await click('选择表情'); // 再次打开检查退出行为。
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); // 点击面板外部，不影响其他操作。
    await nextTick(); // 等待公共关闭事件消费。
    verify(!root.querySelector('.lan-emoji-popover'), '点击外部没有关闭表情面板'); // 不留遮挡聊天的浮层。
  } finally {
    app.unmount(); // 释放消息组件的监听与未发送资源。
    root.remove(); // 清理测试 DOM，不接触真实资料。
  }
}

/** 无参数成功回调；只在全部异步行为通过后通知运行器。 */
void run().then(() => {
  document.body.dataset.result = 'passed'; // 标记真实组件验证通过。
/** error 为任意失败原因；通过纯文本返回可读说明。 */
}).catch((error: unknown) => {
  document.body.dataset.result = 'failed'; // 明确报告行为回归。
  document.body.textContent = error instanceof Error ? error.message : String(error); // 不将诊断作为 HTML 注入。
});
