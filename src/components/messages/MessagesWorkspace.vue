<script setup lang="ts">
// 使用应用层统一的拖动与宽度保存逻辑。
import SidebarResize from '@/components/layout/SidebarResize.vue';
/** 局域网消息主工作区：覆盖私聊会话管理、分类过滤、独立草稿、输入法保护、快捷键切换、消息操作、历史检索定位与阅读位置记忆（阶段 C）。 */
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'; // 引入 Vue 组合式 API。
import {
  ArrowDown, // 回到最新消息按钮图标。
  AtSign, // @ 提及成员图标（IN-07）。
  BellOff, // 免打扰图标。
  Bookmark, // 收藏消息图标。
  CheckSquare, // 多选与转任务图标（MSG-09 / E2E-01）。
  Copy, // 复制消息图标。
  FileText, // 分享与沉淀云文档图标（E2E-02 / E2E-03）。
  Forward, // 转发消息图标（MSG-08）。
  Maximize2, // 展开长文输入框图标。
  Minimize2, // 收起长文输入框图标。
  Pin, // 置顶图标。
  CirclePlus, // 输入栏圆圈加号，打开现有附件菜单。
  ChevronDown, // 发送方式切换的紧凑箭头。
  Reply, // 引用回复图标。
  RotateCcw, // 撤回消息图标。
  Search, // 搜索图标。
  Send, // 发送图标。
  Smile, // 表情面板图标（IN-06）。
  ThumbsUp, // 点赞图标。
  Trash2, // 删除/清空图标。
  Users, // 建群与群管理图标（LAN-07/08）。
  Vibrate, // 窗口震动图标（MSG-13）。
  X, // 取消引用图标。
  Bold, Strikethrough, Italic, Underline as UnderlineIcon, ListOrdered, List, Quote, Link as LinkIcon, Braces, // 输入框格式栏按截图排列的九个图标。
} from 'lucide-vue-next'; // 引入 Lucide 图标库。
import ActionButton from '@/components/common/ActionButton.vue'; // 公共按钮组件。
import EmojiPicker from '@/components/messages/EmojiPicker.vue'; // 独立表情面板拥有滚动分类和短期 DOM 监听。
import ChatMessageText from '@/components/messages/ChatMessageText'; // 正文按白名单节点渲染组合格式与表情，不插入 HTML。
import ChatRichEditor from '@/components/messages/ChatRichEditor.vue'; // 输入内容以富文本直接编辑，草稿仍使用可读文本协议。
import { isChatLink } from '@/features/lan/chatRichText'; // 链接输入边界统一校验允许的协议。
import type { LanEmojiItem } from '@/types/emoji'; // 表情选择只接收随包元数据。
import { formatEmojiPreview, getEmojiToken, loadCommonEmojiIds, recordEmojiUse } from '@/features/lan/emojiCatalog'; // 复用会话预览格式、本地标记和本机常用统计。
import FileSendDialog from '@/components/messages/FileSendDialog.vue'; // 文件与目录发送前的收件人确认卡片。
import ContextMenu, { type ContextMenuEntry } from '@/components/common/ContextMenu.vue'; // 公共右键上下文菜单。
import { formatTransferStatusLabel, getTransferStatusTone, isWaitingPeerAccept, openTransferDirectory } from '@/features/lan/transferHelpers'; // 复用传输展示和真实目录定位。
import type {
  BroadcastReqParams,
  CreateLanGroupReqParams,
  LanConversation,
  LanCollabAction, // 一级栏可以请求的三种现有协作弹窗。
  LanDevice,
  LanFileTransfer,
  LanMessage,
  LanMessageReplyMeta,
  LanMessageSearchHit,
  MassSendReqParams,
  SendLanMessageReqParams,
  UpdateLanGroupReqParams,
} from '@/types/lan'; // 引入共享消息与设备类型。
import { extractPinyinInitials } from '@/features/lan/contactHelpers'; // 复用拼音首字母过滤（IN-07）。
import type { DocItem } from '@/types/document'; // 云文档实体类型（E2E-03）。
import type { TaskItem } from '@/types/task'; // 任务实体类型（E2E-01）。
import { showConfirm, showPrompt } from '@/utils/ui/dialog'; // 复用退群确认与设置链接输入弹窗。
import { formatByteSize } from '@/features/documents/useDocumentExport'; // 复用文件体积格式化。
import { isImeKey } from '@/utils/ui/keyboard'; // 输入法选词保护工具（IN-02）。
import { showMessage } from '@/utils/ui/message'; // 轻量消息提示。

/** 会话列表一级分类（MSG-01）。 */
type ConversationFilterKey = 'all' | 'unread' | 'group' | 'file'; // 全部 / 未读 / 群聊 / 文件。

/** 发送快捷键模式（IN-03）。 */
type SendHotkeyMode = 'enter' | 'ctrl_enter'; // Enter 发送 或 Ctrl+Enter 发送。

/** 消息工作区接收的只读状态。 */
const props = defineProps<{
  conversationList: LanConversation[]; // 全量未隐藏会话列表。
  activeConversation: LanConversation | null; // 当前激活会话。
  messageList: LanMessage[]; // 当前会话消息列表。
  messagesLoading: boolean; // 消息加载态。
  draftMap: Record<string, string>; // 按会话隔离的草稿字典。
  scrollTopMap: Record<string, number>; // 按会话隔离的阅读滚动位置。
  highlightMessageId: string; // 搜索定位需要高亮的消息编号。
  nudgeMessageId: string; // 工作区已经定位的新震动编号，播放后向上消费，历史记录不触发。
  deviceList: LanDevice[]; // 通讯录设备列表（用于展示对端 IP 检索与状态）。
  transferMap: Record<string, LanFileTransfer>; // 按 transferId 共享的传输任务字典（E2E-04）。
  transferSpeedMap: Record<string, number>; // 按任务编号共享的实时速度，单位字节/秒。
  documentList: DocItem[]; // 云文档列表（用于分享文档副本或只读卡 E2E-03）。
  taskList: TaskItem[]; // 全量任务列表（用于实时同步聊天任务卡完成状态 E2E-01）。
  allowWindowNudge: boolean; // 是否允许窗口震动（SET-05 / MSG-13）。
  localIp: string; // 本机当前生效 IPv4（SET-02 联动）。
  sidebarOpen: boolean; // 独立会话侧栏展开态（NAV-02）。
  collabAction?: LanCollabAction | null; // 一级栏发起的一次性弹窗请求，异步挂载也能消费。
}>();

/** 消息工作区向上派发的业务事件。 */
const emit = defineEmits<{
  (event: 'collab-handled', action: LanCollabAction): void; // 弹窗打开后清除请求，避免重新进入消息页时重播。
  (event: 'nudge-handled', id: string): void; // 通知工作区消费本次震动请求，防止页面重挂载重播。
  (event: 'select-conversation', id: string, highlightMsgId?: string): void; // 选中会话并可选定位消息。
  (event: 'update-draft', conversationId: string, text: string): void; // 更新会话独立草稿。
  (event: 'update-scroll', conversationId: string, top: number): void; // 记忆滚动位置。
  (event: 'send-message', params: SendLanMessageReqParams): void; // 发送消息。
  (event: 'send-authorized-items', conversation: LanConversation, items: DesktopAuthorizedItem[], confirmed: boolean): void; // confirmed 表示已在文件卡明确确认，跳过重复的通用文本确认。
  (event: 'transfer-accept', id: string): void; // 文件卡直接接收（E2E-04）。
  (event: 'transfer-save-as', transfer: LanFileTransfer): void; // 文件卡另存为（E2E-04）。
  (event: 'transfer-action', id: string, action: 'reject' | 'pause' | 'resume' | 'cancel' | 'retry'): void; // 文件卡状态操作（E2E-04）。
  (event: 'patch-conversation', id: string, patch: Partial<Pick<LanConversation, 'pinned' | 'muted' | 'hidden' | 'unreadCount'>>): void; // 更新会话状态。
  (event: 'clear-history', id: string): void; // 清空会话聊天记录。
  (event: 'toggle-like', messageId: string): void; // 切换点赞。
  (event: 'toggle-favorite', messageId: string): void; // 切换收藏。
  (event: 'recall-message', messageId: string): void; // 撤回本人消息。
  (event: 'delete-message', messageId: string): void; // 本地删除消息。
  (event: 'search-history', query: string, cb: (hits: LanMessageSearchHit[]) => void): void; // 检索历史消息。
  (event: 'create-group', params: CreateLanGroupReqParams): void; // 创建群聊（LAN-07）。
  (event: 'update-group', groupId: string, patch: UpdateLanGroupReqParams): void; // 群管理（LAN-08）。
  (event: 'leave-group', groupId: string): void; // 退出群聊（LAN-08）。
  (event: 'mass-send', params: MassSendReqParams): void; // 独立群发（LAN-09）。
  (event: 'broadcast', params: BroadcastReqParams): void; // 局域网广播（LAN-10）。
  (event: 'create-task-from-msg', msg: LanMessage): void; // 右键消息转任务并插任务卡（E2E-01）。
  (event: 'save-messages-to-doc', messages: LanMessage[]): void; // 多选消息沉淀为云文档（E2E-02）。
  (event: 'save-doc-copy', payload: { title: string; content: string }): void; // 将文档副本卡另存为独立文档（E2E-03）。
  (event: 'forward-to-conversation', targetConvId: string, params: SendLanMessageReqParams): void; // 单条或合并转发（MSG-08 / MSG-09）。
  (event: 'open-task', taskId: string): void; // 点击任务卡跳转到任务模块（E2E-01）。
}>();

// 左侧会话分类页签（MSG-01）。
const activeFilter = ref<ConversationFilterKey>('all'); // 默认全部。

// 左侧搜索关键词（按联系人、IP 或历史消息正文检索 MSG-05）。
const sidebarSearch = ref(''); // 默认为空。

// 历史正文搜索命中结果（MSG-05）。
const historySearchHits = ref<LanMessageSearchHit[]>([]); // 输入关键词时防抖拉取。

// 输入框是否处于展开长文模式（IN-01）。
const composerExpanded = ref(false); // 默认单行自适应。

// 当前发送快捷键模式（IN-03）。
const sendHotkeyMode = ref<SendHotkeyMode>('enter'); // 默认 Enter 发送，Shift+Enter 换行。

// 当前引用回复的目标消息摘要（MSG-07）。
const replyingTo = ref<LanMessageReplyMeta | null>(null); // 发送后清空，引用时保留草稿。

// 右键上下文菜单状态（会话行与消息气泡共用）。
const contextMenu = ref<{
  x: number; // 菜单视口横坐标，单位逻辑像素。
  y: number; // 菜单视口纵坐标，单位逻辑像素。
  items: ContextMenuEntry[]; // 原会话、消息操作或既有发送方式选项。
  returnFocus?: HTMLElement; // 输入栏菜单关闭后返回来源按钮，其他右键菜单保持原有行为。
  focusOnOpen?: boolean; // 发送方式由鼠标打开时不额外高亮首项，键盘打开时保持首项聚焦。
} | null>(null); // 复用既有公共菜单状态，不为发送方式另建弹层机制。

// 消息滚动容器引用（MSG-11）。
const messageListRef = ref<HTMLElement | null>(null); // 用于读取与恢复 scrollTop。

// 富文本编辑器公开行为引用，用于插入表情、切换格式和恢复选区。
const composerTextareaRef = ref<InstanceType<typeof ChatRichEditor> | null>(null); // 保留原有聚焦调用入口，避免业务流程依赖编辑器内部 DOM。
const composerFormatTools = [ // 每项包含格式命令名、中文可访问标签及对应图标，顺序与截图一致。
  { name: 'bold', label: '粗体', icon: Bold },
  { name: 'strike', label: '删除线', icon: Strikethrough },
  { name: 'italic', label: '斜体', icon: Italic },
  { name: 'underline', label: '下划线', icon: UnderlineIcon },
  { name: 'orderedList', label: '有序列表', icon: ListOrdered },
  { name: 'bulletList', label: '无序列表', icon: List },
  { name: 'blockquote', label: '引用', icon: Quote },
  { name: 'link', label: '链接', icon: LinkIcon },
  { name: 'codeBlock', label: '代码块', icon: Braces },
];

// 隐藏文件与文件夹选择输入控件（IN-08 / FILE-01 / FILE-02）。

// 是否展开输入栏左侧「＋」附件菜单（IN-08，关闭不丢失草稿）。
const attachMenuVisible = ref(false); // 附件菜单开关。

// 多人协作弹窗模式：建群 / 独立群发 / 局域网广播 / 群管理（LAN-06 ~ LAN-10）。
const collabModalMode = ref<'none' | 'create_group' | 'mass_send' | 'broadcast' | 'manage_group'>('none'); // 当前弹窗类型。
const collabSelectedIds = ref<string[]>([]); // 已勾选同事设备 ID 列表。
const collabTitleInput = ref(''); // 群名输入。
const collabAnnouncementInput = ref(''); // 群公告输入。
const collabBodyInput = ref(''); // 群发或广播正文输入。

// @ 提及成员浮层开关与选中下标（IN-07）。
const mentionVisible = ref(false); // 浮层显隐。
const mentionFilter = ref(''); // 过滤关键词。
const mentionActiveIndex = ref(0); // 键盘方向键选中项。

// Aa 格式工具栏开关（IN-05）。
const formatBarVisible = ref(false); // 默认收起。

// 表情选择面板状态（IN-06）。
const emojiPanelVisible = ref(false); // 显隐开关。
const commonEmojiIds = ref(loadCommonEmojiIds()); // 当前桌面配置中的十八个常用图案编号，刷新后仍可恢复。
const emojiButtonRef = ref<HTMLButtonElement | null>(null); // 表情面板的锚点，供外点判断和键盘回焦。

// 待发送图片预览与标注状态（IN-09）。
const pendingImagePreview = ref<{ dataUrl: string; caption: string } | null>(null); // 发送前可预览和取消。
const imageLightbox = ref<{ url: string; caption: string } | null>(null); // 点击图片大图查看标注。
const attachImageInputRef = ref<HTMLInputElement | null>(null); // 隐藏图片选择器。

// 会话内检索与类型筛选条（MSG-06）。
const inChatSearchVisible = ref(false); // 搜索栏开关。
const inChatQuery = ref(''); // 会话内关键词。
const inChatKindFilter = ref<'all' | 'file' | 'image' | 'doc_card' | 'favorited'>('all'); // 类型筛选。

// 消息多选模式与已选消息 ID 集合（MSG-09 / E2E-02）。
const multiSelectMode = ref(false); // 是否处于多选态。
const selectedMessageIds = ref<string[]>([]); // 已选消息 ID 列表。

// 转发目标选择弹窗（MSG-08 / MSG-09）。
const forwardModalPayload = ref<SendLanMessageReqParams | null>(null); // 非空时打开收件会话选择器。

// 分享云文档弹窗（E2E-03）。
const shareDocModalVisible = ref(false); // 云文档分享弹窗开关。
const shareDocSelectedId = ref(''); // 选中的云文档 ID。
const shareDocMode = ref<'copy' | 'readonly'>('copy'); // 副本或只读模式。

// 窗口震动短动画状态（MSG-13）。
const nudgingActive = ref(false); // 触发震动时短时激活。

// 任务编号到任务实体的快速查找表（用于实时同步任务卡完成状态 E2E-01）。
const taskMap = computed<Map<string, TaskItem>>(() => {
  return new Map(props.taskList.map((item) => [item.id, item])); // 构建任务查找表。
});

// 可分享的普通云文档列表（排除文件夹 E2E-03）。
const shareableDocList = computed<DocItem[]>(() => {
  return props.documentList.filter((item) => !item.isFolder); // 仅保留普通文档。
});

// 应用会话内搜索与类型过滤后的展示消息列表（MSG-06）。
const filteredMessageList = computed<LanMessage[]>(() => {
  const q = inChatQuery.value.trim().toLowerCase(); // 关键词。
  const kind = inChatKindFilter.value; // 类型过滤。
  if (!inChatSearchVisible.value || (!q && kind === 'all')) { // 未开启筛选时返回全量消息。
    return props.messageList;
  }
  return props.messageList.filter((msg) => { // 仅在当前会话内过滤，不跨会话（MSG-06）。
    if (kind === 'favorited' && !msg.favorited) {
      return false;
    }
    if (kind !== 'all' && kind !== 'favorited' && msg.kind !== kind) {
      return false;
    }
    if (!q) {
      return true;
    }
    return msg.content.toLowerCase().includes(q)
      || msg.senderName.toLowerCase().includes(q)
      || (msg.meta.imageCaption ?? '').toLowerCase().includes(q)
      || (msg.meta.docTitle ?? '').toLowerCase().includes(q);
  });
});

/** name 为工具栏格式名；普通格式直接切换，链接通过统一弹窗获取地址，不再插入占位文本。 */
async function applyComposerFormat(name: string): Promise<void> {
  const input = composerTextareaRef.value; // 固定当前编辑器，异步弹窗后检查是否已切换会话。
  const conversationId = props.activeConversation?.id; // 固定操作所属会话，防止把链接插入另一位联系人草稿。
  if (!input) return; // 尚未挂载时无编辑选区可操作。
  if (name !== 'link' || input.isActive('link')) {
    input.toggleFormat(name); // 已有链接点击即可移除，其余格式更新当前选区及后续输入。
    return;
  }
  const href = await showPrompt('请输入链接地址（https://、http:// 或 mailto:）', 'https://'); // 使用应用统一模态框，不调用浏览器原生 prompt。
  if (href === null || composerTextareaRef.value !== input || props.activeConversation?.id !== conversationId) return; // 取消、离页或切换会话后丢弃结果。
  if (!isChatLink(href.trim())) {
    showMessage('请输入有效的网页或邮件链接', 'info'); // 不接受危险协议或空地址。
    return;
  }
  input.setLink(href.trim()); // 为原选区附加链接，空选区则插入地址文字。
}

/** emoji 为面板选择的本机图案；在当前选区插入可读标记并更新常用统计，发送仍走既有纯文本协议。 */
function handleInsertEmoji(emoji: LanEmojiItem): void {
  const token = getEmojiToken(emoji); // 标记保存名称，不保存 URL、图片字节或外部 HTML。
  composerTextareaRef.value?.insertText(token); // 在编辑器保留的选区插入表情，不破坏组合格式或撤销记录。
  commonEmojiIds.value = recordEmojiUse(emoji.id); // 本地统计更新后供下次打开面板使用。
  emojiPanelVisible.value = false; // 选择后收起面板，继续输入原会话。
}

/** 选择或粘贴本地图片进入预览框，确认前可输入标注或取消（IN-09）。 */
function handleAttachImageChange(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file && /^image\/(png|jpeg|webp)$/i.test(file.type)) {
    const reader = new FileReader();
    const recipient = props.activeConversation?.id; // 固定选择图片时的会话编号。
    // 文件读取完成后只对原会话显示预览，无参数与返回值。
    reader.onload = () => {
      if (recipient !== props.activeConversation?.id) { // 用户已切换收件人。
        return; // 丢弃过期回调。
      }
      pendingImagePreview.value = { dataUrl: String(reader.result ?? ''), caption: '' };
    };
    reader.readAsDataURL(file);
  } else if (file) {
    showMessage('仅支持 PNG、JPEG 或 WebP 格式图片', 'error');
  }
  input.value = '';
}

// 监听选中会话编号，切换时释放上个会话尚未发出的附件、引用和选择，避免误发。
watch(() => props.activeConversation?.id, () => {
  resetFileDrag(); // 切换会话时清除旧收件人的拖入提示。
  handleCancelFiles(); // 释放尚未确认的旧收件人授权，避免误发。
  pendingImagePreview.value = null; // 清除旧收件人的图片。
  replyingTo.value = null; // 引用不能跨会话。
  multiSelectMode.value = false; // 恢复正常聊天操作。
  selectedMessageIds.value = []; // 释放旧选区。
  mentionVisible.value = false; // 收起旧成员列表。
  emojiPanelVisible.value = false; // 收起旧输入浮层。
});

/** 确认发送预览图片与标注（IN-09）。 */
function handleConfirmSendImage(): void {
  if (!pendingImagePreview.value) {
    return;
  }
  emit('send-message', {
    kind: 'image',
    content: pendingImagePreview.value.caption.trim() || '[图片]',
    meta: {
      imageUrl: pendingImagePreview.value.dataUrl,
      imageCaption: pendingImagePreview.value.caption.trim(),
    },
  });
  pendingImagePreview.value = null;
}

/** 确认分享所选云文档（副本或只读模式 E2E-03）。 */
function handleConfirmShareDoc(): void {
  const doc = shareableDocList.value.find((item) => item.id === shareDocSelectedId.value);
  if (!doc) {
    showMessage('请先选择一篇云文档', 'error');
    return;
  }
  emit('send-message', {
    kind: 'doc_card',
    content: doc.title || '无标题文档',
    meta: {
      docId: doc.id,
      docTitle: doc.title || '无标题文档',
      docShareMode: shareDocMode.value,
      docContentSnapshot: doc.content || '<p></p>',
    },
  });
  shareDocModalVisible.value = false;
}

/** 多选消息切换勾选状态（MSG-09）。 */
function toggleSelectMessage(messageId: string): void {
  if (selectedMessageIds.value.includes(messageId)) {
    selectedMessageIds.value = selectedMessageIds.value.filter((id) => id !== messageId);
  } else {
    selectedMessageIds.value = [...selectedMessageIds.value, messageId];
  }
}

/** 多选消息合并转发（空选择拦截，按原顺序合并为一条记录 MSG-09）。 */
function handleMergeForwardSelected(): void {
  if (selectedMessageIds.value.length === 0) {
    showMessage('请先勾选至少一条消息', 'error');
    return;
  }
  const picked = props.messageList
    .filter((m) => selectedMessageIds.value.includes(m.id))
    .sort((a, b) => a.seq - b.seq || a.createdAt - b.createdAt);
  forwardModalPayload.value = {
    kind: 'merged',
    content: `${props.activeConversation?.title || '会话'}的聊天记录（共 ${picked.length} 条）`,
    meta: {
      forwarded: true,
      mergedItems: picked.map((m) => ({
        senderName: m.senderName,
        createdAt: m.createdAt,
        preview: m.content.slice(0, 80) || `[${m.kind}]`,
      })),
    },
  };
}

/** 多选消息沉淀为云文档（E2E-02）。 */
function handleSaveSelectedToDoc(): void {
  if (selectedMessageIds.value.length === 0) {
    showMessage('请先勾选至少一条消息', 'error');
    return;
  }
  const picked = props.messageList.filter((m) => selectedMessageIds.value.includes(m.id));
  emit('save-messages-to-doc', picked);
  multiSelectMode.value = false;
  selectedMessageIds.value = [];
}

/** 发起单条消息转发（MSG-08）。 */
function handleStartSingleForward(msg: LanMessage): void {
  if (msg.kind === 'file') { // 原会话的传输编号不能代表给新收件人的文件内容。
    showMessage('请在目标会话选择本地文件重新发送', 'info'); // 不创建无源文件卡片。
    return; // 保留原传输记录。
  }
  forwardModalPayload.value = {
    kind: msg.kind,
    content: msg.content,
    meta: { ...msg.meta, forwarded: true },
  };
}

/** 确认转发到目标会话（MSG-08 / MSG-09）。 */
function handleConfirmForwardTo(targetConvId: string): void {
  if (!forwardModalPayload.value) {
    return;
  }
  emit('forward-to-conversation', targetConvId, forwardModalPayload.value);
  forwardModalPayload.value = null;
  multiSelectMode.value = false;
  selectedMessageIds.value = [];
}

/** 无参数；重启已有聊天区域震动动画，无返回值；使用动画结束事件复位，不创建计时器。 */
async function playNudgeAnimation(): Promise<void> {
  nudgingActive.value = false; // 先移除动画类，使短时间连续震动也能重新开始。
  await nextTick(); // 等待旧动画类从真实 DOM 移除。
  nudgingActive.value = true; // 重新应用现有 CSS 震动动画。
}

/** 无参数来源读取工作区一次性提醒和加载态；挂载后也能处理后台刚定位的震动，不扫描历史新增。 */
watch(
  [() => props.nudgeMessageId, () => props.messagesLoading], // 消息加载结束后才能在正确会话播放。
  /** id 为待处理实时编号，loading 为当前正文加载态；无返回值，播放或忽略后均消费一次性请求。 */
  ([id, loading]) => {
    if (!id || loading) { // 普通历史加载没有一次性提醒编号。
      return; // 等待工作区完成新提醒定位。
    }
    if (props.allowWindowNudge && props.messageList.some((message) => message.id === id && !message.isSelf && message.kind === 'nudge' && message.status !== 'recalled')) { // message 为本机加载的记录，确认目标是真实对端震动。
      void playNudgeAnimation(); // 当前页或从其它页面挂载后，均复用同一动画。
    }
    emit('nudge-handled', id); // 即使临时禁用或消息已撤回，也不能等未来切页再播放旧提醒。
  },
  { immediate: true }, // 异步消息组件首次挂载时也处理工作区已定位的实时目标。
);

/** 无参数；校验对方在线和本机开关后发送震动消息，同时播放本机反馈；无返回值。 */
function handleTriggerNudge(): void {
  if (!props.allowWindowNudge) { // 保留既有本机开关约束。
    showMessage('当前设置已关闭「允许窗口震动」，无法发起震动', 'error'); // 说明不能发送的原因。
    return; // 不创建震动消息。
  }
  const conv = props.activeConversation; // 当前震动收件会话。
  if (conv?.peerDeviceId) { // 私聊检查目标设备状态。
    const peer = deviceMap.value.get(conv.peerDeviceId); // 已发现的对端设备。
    if (peer?.status === 'offline') { // 离线设备无法及时接收震动。
      showMessage('对方当前离线，无法发送窗口震动', 'error'); // 提示等待对方上线。
      return; // 不发起离线震动。
    }
  }
  void playNudgeAnimation(); // 发送端沿用原有即时动画反馈。
  emit('send-message', { kind: 'nudge', content: '发送了一次窗口震动提醒' }); // 沿普通消息通道投递，让对端新消息观察器响应。
}

/** 处理输入框粘贴事件：支持直接粘贴 PNG/JPEG/WebP 图片预览（IN-09）。 */
function handleComposerPaste(event: ClipboardEvent): void {
  const items = event.clipboardData?.items;
  if (!items) {
    return;
  }
  for (const item of Array.from(items)) {
    if (/^image\/(png|jpeg|webp)$/i.test(item.type)) {
      const file = item.getAsFile();
      if (file) {
        event.preventDefault();
        const reader = new FileReader();
        const recipient = props.activeConversation?.id; // 固定选择图片时的会话编号。
        // 文件读取完成后只对原会话显示预览，无参数与返回值。
        reader.onload = () => {
          if (recipient !== props.activeConversation?.id) { // 用户已切换收件人。
            return; // 丢弃过期回调。
          }
          pendingImagePreview.value = { dataUrl: String(reader.result ?? ''), caption: '' };
        };
        reader.readAsDataURL(file);
        return;
      }
    }
  }
}

// 在线或忙碌的可选同事列表（LAN-06：离线设备不可选）。
const onlineDeviceList = computed<LanDevice[]>(() => {
  return props.deviceList.filter((item) => item.status !== 'offline' && !item.blocked); // 仅在线与忙碌。
});

// 当前会话可用的 @ 提及候选列表（群聊含「所有人」与群成员，私聊不含「所有人」IN-07）。
const mentionCandidates = computed<Array<{ id: string; label: string }>>(() => {
  const conv = props.activeConversation; // 当前会话。
  if (!conv) {
    return [];
  }
  const baseList: Array<{ id: string; label: string }> = []; // 候选列表。
  if (conv.kind === 'group') { // 仅群聊提供「所有人」选项（IN-07）。
    baseList.push({ id: '__all__', label: '所有人' });
    for (const memberId of conv.memberIds) { // 列出群成员。
      const dev = deviceMap.value.get(memberId);
      if (dev) {
        baseList.push({ id: dev.deviceId, label: dev.remark.trim() || dev.displayName });
      }
    }
  } else if (conv.peerDeviceId) { // 私聊仅列对方，无「所有人」。
    const dev = deviceMap.value.get(conv.peerDeviceId);
    if (dev) {
      baseList.push({ id: dev.deviceId, label: dev.remark.trim() || dev.displayName });
    }
  }
  const q = mentionFilter.value.trim().toLowerCase(); // 规范化过滤词。
  if (!q) {
    return baseList;
  }
  return baseList.filter((item) => item.label.toLowerCase().includes(q) || extractPinyinInitials(item.label).includes(q)); // 支持姓名与拼音首字母过滤。
});

/** 无参数；关闭现有附件菜单后打开已有图片选择器，不新增图片处理或发送路径。 */
function handleChooseImageAttachment(): void {
  attachMenuVisible.value = false; // 先收起菜单，避免系统选择框关闭后遮挡图片预览。
  attachImageInputRef.value?.click(); // 复用已有图片预览、标注与确认发送逻辑。
}

/** event 为发送箭头按钮点击；通过既有公共菜单选择两种已实现的快捷键模式，不新增发送能力。 */
function handleOpenSendModeMenu(event: MouseEvent): void {
  const trigger = event.currentTarget as HTMLElement; // 保留键盘打开菜单的来源按钮。
  if (contextMenu.value?.returnFocus === trigger) { // 再次点击同一发送方式箭头应收起菜单。
    contextMenu.value = null; // 公共菜单卸载时释放自己的监听。
    return; // 不在同次点击中重新打开。
  }
  const rect = trigger.getBoundingClientRect(); // 读取当前单行或长文布局中的真实锚点。
  const menuWidth = 196; // 公共上下文菜单的既有默认最小宽度，单位逻辑像素。
  const menuHeight = 76; // 两个既有选项及公共菜单留白所需高度，单位逻辑像素。
  contextMenu.value = {
    x: Math.max(10, rect.right - menuWidth), // 向左展开，避免输入栏右侧溢出。
    y: Math.max(10, rect.top - menuHeight), // 在输入栏上方展示，边界仍由公共菜单复核。
    returnFocus: trigger, // Escape 或选择后回到发送方式按钮。
    focusOnOpen: event.detail === 0, // 键盘 click 没有鼠标计数，普通鼠标打开保持原按钮焦点。
    items: [
      {
        id: 'send-with-enter', // 既有默认模式的选项编号。
        label: 'Enter 发送', // 保留原来的 Enter 发送能力。
        shortcut: sendHotkeyMode.value === 'enter' ? '当前' : undefined, // 明确显示当前选中方式。
        /** 无参数选择回调；设置既有快捷键模式，不发送当前草稿。 */
        onClick: () => {
          sendHotkeyMode.value = 'enter'; // 后续键盘事件沿用原处理分支。
        },
      },
      {
        id: 'send-with-control-enter', // 既有替代模式的选项编号。
        label: 'Ctrl+Enter 发送', // 不添加定时、语音等新发送方式。
        shortcut: sendHotkeyMode.value === 'ctrl_enter' ? '当前' : undefined, // 与提示文案同步当前方式。
        /** 无参数选择回调；切到原有 Ctrl+Enter 发送模式，不修改正文。 */
        onClick: () => {
          sendHotkeyMode.value = 'ctrl_enter'; // 普通 Enter 继续交给原生换行。
        },
      },
    ], // 仅提供原本已经实现的两种选项。
  }; // 公共菜单负责点击外部关闭、方向键和焦点恢复。
}

/** 打开建群 / 群发 / 广播 / 群管理弹窗（LAN-06 ~ LAN-10）。 */
function openCollabModal(mode: 'create_group' | 'mass_send' | 'broadcast' | 'manage_group'): void {
  collabModalMode.value = mode; // 设定弹窗类型。
  collabBodyInput.value = ''; // 清空正文。
  if (mode === 'manage_group' && props.activeConversation?.kind === 'group') { // 回显当前群设置。
    collabTitleInput.value = props.activeConversation.title;
    collabAnnouncementInput.value = props.activeConversation.announcement;
    collabSelectedIds.value = [...props.activeConversation.memberIds];
    return;
  }
  collabTitleInput.value = '';
  collabAnnouncementInput.value = '';
  collabSelectedIds.value = mode === 'broadcast' ? onlineDeviceList.value.map((d) => d.deviceId) : []; // 广播默认锁定全部在线/忙碌设备。
}

/** action 为一级栏选择的现有协作操作；打开原弹窗并确认消费，无请求时不改变页面。 */
watch(() => props.collabAction, (action) => {
  if (action) { // 包括异步消息组件首次挂载时的待处理请求。
    openCollabModal(action); // 复用原联系人选择、校验和确认提交入口。
    emit('collab-handled', action); // 父级立即消费，不随下次挂载保留。
  }
}, { immediate: true });

/** 切换多选框勾选某位同事（LAN-06）。 */
function toggleCollabSelect(deviceId: string): void {
  if (collabSelectedIds.value.includes(deviceId)) {
    collabSelectedIds.value = collabSelectedIds.value.filter((id) => id !== deviceId);
  } else {
    collabSelectedIds.value = [...collabSelectedIds.value, deviceId];
  }
}

/** 提交多人协作弹窗（建群 / 独立群发 / 广播 / 群管理）。 */
function handleSubmitCollabModal(): void {
  const mode = collabModalMode.value;
  if (mode === 'create_group') { // 建群校验（LAN-07）。
    if (!collabTitleInput.value.trim() || collabSelectedIds.value.length < 2) {
      showMessage('请填写群名称并至少选择 2 位同事', 'error');
      return;
    }
    emit('create-group', { title: collabTitleInput.value.trim(), memberIds: collabSelectedIds.value, announcement: collabAnnouncementInput.value.trim() });
    collabModalMode.value = 'none';
  } else if (mode === 'manage_group' && props.activeConversation) { // 群管理校验（LAN-08）。
    if (!collabTitleInput.value.trim() || collabSelectedIds.value.length < 1) {
      showMessage('群名不能为空且至少保留 1 位同事', 'error');
      return;
    }
    emit('update-group', props.activeConversation.id, { title: collabTitleInput.value.trim(), announcement: collabAnnouncementInput.value.trim(), memberIds: collabSelectedIds.value });
    collabModalMode.value = 'none';
  } else if (mode === 'mass_send') { // 独立群发校验（LAN-09）。
    if (collabSelectedIds.value.length === 0 || !collabBodyInput.value.trim()) {
      showMessage('请选择至少 1 位收件人并输入通知内容', 'error');
      return;
    }
    emit('mass-send', { recipientDeviceIds: collabSelectedIds.value, content: collabBodyInput.value.trim() });
    collabModalMode.value = 'none';
  } else if (mode === 'broadcast') { // 局域网广播校验（LAN-10）。
    if (!collabBodyInput.value.trim()) {
      showMessage('请输入广播内容', 'error');
      return;
    }
    emit('broadcast', { content: collabBodyInput.value.trim() });
    collabModalMode.value = 'none';
  }
}

/** 确认退出当前群聊（LAN-08）。 */
async function handleLeaveActiveGroup(): Promise<void> {
  if (!props.activeConversation || props.activeConversation.kind !== 'group') {
    return;
  }
  const confirmed = await showConfirm(`确定要退出群聊「${props.activeConversation.title}」吗？退出后将从会话与群组列表移除。`);
  if (!confirmed) {
    return;
  }
  emit('leave-group', props.activeConversation.id);
  collabModalMode.value = 'none';
}

/** 选中 @ 提及候选人并确保只插入一个 @（IN-07）。 */
function handleSelectMention(label: string): void {
  composerTextareaRef.value?.insertMention(label, mentionFilter.value); // 在保留的真实选区插入唯一提及，不通过序列化字符串猜测光标。
  mentionVisible.value = false;
  mentionFilter.value = '';
  mentionActiveIndex.value = 0;
  composerTextareaRef.value?.focus();
}

// 是否离底部较远以展示「回到最新消息」浮标（MSG-11）。
const showScrollToBottom = ref(false); // 距离底部超过 160px 显示。

// 防抖检索定时器。
let searchDebounceTimer: ReturnType<typeof setTimeout> | null = null; // 侧栏历史搜索防抖。

// 设备编号到设备对象的快速查找表。
const deviceMap = computed<Map<string, LanDevice>>(() => {
  return new Map(props.deviceList.map((item) => [item.deviceId, item])); // 构建映射表。
});

// 当前会话输入框绑定的独立草稿文本（IN-04）。
const currentDraft = computed<string>({
  get() { // 读取当前激活会话的草稿。
    const id = props.activeConversation?.id; // 当前会话 ID。
    return id ? formatEmojiPreview(props.draftMap[id] ?? '') : ''; // 严格按会话隔离，并将历史草稿表情转为无前缀名称供编辑。
  },
  set(nextText: string) { // 写入当前激活会话草稿。
    const id = props.activeConversation?.id; // 当前会话 ID。
    if (id) { // 仅更新当前会话草稿。
      emit('update-draft', id, nextText); // 派发给 Hook 缓存并防抖落库。
    }
  },
});

// 过滤后的左侧会话列表（MSG-01 / MSG-05）。
const visibleConversations = computed<LanConversation[]>(() => {
  const q = sidebarSearch.value.trim().toLowerCase(); // 规范化关键词。
  return props.conversationList.filter((conv) => { // 逐条过滤分类与搜索词。
    if (activeFilter.value === 'unread' && conv.unreadCount <= 0) { // 未读分类。
      return false; // 过滤已读。
    }
    if (activeFilter.value === 'group' && conv.kind !== 'group') { // 群聊分类。
      return false; // 过滤非群聊。
    }
    if (activeFilter.value === 'file' && !conv.hasFiles) { // 文件分类（按历史是否含文件，不受最后一条消息限制 MSG-01）。
      return false; // 过滤无文件会话。
    }
    if (!q) { // 无搜索词直接通过。
      return true; // 显示。
    }
    const peer = conv.peerDeviceId ? deviceMap.value.get(conv.peerDeviceId) : undefined; // 读取对端设备以匹配 IP 与原名。
    return (
      conv.title.toLowerCase().includes(q) // 匹配会话标题。
      || conv.lastMessagePreview.toLowerCase().includes(q) // 匹配最近摘要。
      || (peer?.ip.toLowerCase().includes(q) ?? false) // 匹配对端 IP（MSG-05）。
      || (peer?.displayName.toLowerCase().includes(q) ?? false) // 匹配对端原名。
    );
  });
});

// 当前快捷键模式的提示文案（IN-03）。
const hotkeyHintText = computed<string>(() => {
  return sendHotkeyMode.value === 'enter'
    ? 'Enter 发送 · Shift+Enter 换行' // 默认模式提示。
    : 'Ctrl+Enter 发送 · Enter 换行'; // 切换模式提示。
});

// 监听侧栏搜索词，防抖触发历史正文检索（MSG-05）。
watch(sidebarSearch, (val) => {
  if (searchDebounceTimer) { // 清除旧防抖。
    clearTimeout(searchDebounceTimer); // 清理。
    searchDebounceTimer = null; // 置空。
  }
  const trimmed = val.trim(); // 去除首尾空白。
  if (!trimmed) { // 空词立即清空历史命中。
    historySearchHits.value = []; // 清空。
    return; // 结束。
  }
  searchDebounceTimer = setTimeout(() => { // 200ms 防抖查询历史正文。
    emit('search-history', trimmed, (hits) => { // 请求后端检索。
      historySearchHits.value = hits; // 展示历史命中摘要。
    });
  }, 200);
});

// 切换会话或消息列表更新后，恢复阅读位置或定位搜索高亮消息（MSG-05 / MSG-11）。
watch(
  [() => props.activeConversation?.id ?? '', () => props.messageList.length, () => props.highlightMessageId],
  async ([convId, _len, targetMsgId], [prevConvId]) => {
    await nextTick(); // 等待消息 DOM 渲染完成。
    const container = messageListRef.value; // 获取滚动容器。
    if (!container || !convId) { // 未挂载时忽略。
      return; // 结束。
    }
    if (targetMsgId) { // 存在检索定位目标时滚动到该消息并高亮（MSG-05）。
      const targetEl = container.querySelector(`[data-message-id="${targetMsgId}"]`) as HTMLElement | null; // 查找目标气泡。
      if (targetEl) { // 定位到视口中央。
        targetEl.scrollIntoView({ block: 'center', behavior: 'smooth' }); // 平滑滚动定位。
        return; // 结束。
      }
    }
    if (convId !== prevConvId) { // 切换会话时恢复原阅读位置，首次进入滚至底部（MSG-11）。
      const savedTop = props.scrollTopMap[convId]; // 读取记忆位置。
      if (savedTop !== undefined) { // 恢复上次阅读高度。
        container.scrollTop = savedTop; // 精准恢复。
      } else { // 首次进入滚至底部。
        container.scrollTop = container.scrollHeight; // 定位最新消息。
      }
      updateScrollBottomIndicator(); // 刷新回到最新按钮状态。
    }
  },
);

/**
 * 格式化消息时间为简短本地时分或月日。
 * @param timestamp 毫秒级时间戳。
 * @returns 可读时间文本。
 */
function formatMsgTime(timestamp: number): string {
  if (!timestamp) { // 无效时间返回空。
    return ''; // 空串。
  }
  const d = new Date(timestamp); // 构造日期对象。
  const now = new Date(); // 当前时间。
  const hh = String(d.getHours()).padStart(2, '0'); // 两位小时。
  const mm = String(d.getMinutes()).padStart(2, '0'); // 两位分钟。
  if (d.toDateString() === now.toDateString()) { // 当天仅显示时分。
    return `${hh}:${mm}`; // 时分。
  }
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`; // 跨天显示月/日 时:分。
}

/**
 * 刷新“回到最新消息”浮标可见状态并记忆滚动位置（MSG-11）。
 */
function updateScrollBottomIndicator(): void {
  const container = messageListRef.value; // 获取滚动容器。
  if (!container || !props.activeConversation) { // 无容器忽略。
    return; // 结束。
  }
  const distanceToBottom = container.scrollHeight - container.scrollTop - container.clientHeight; // 计算距底部像素。
  showScrollToBottom.value = distanceToBottom > 160; // 距底部超 160px 显示快捷入口。
  emit('update-scroll', props.activeConversation.id, container.scrollTop); // 持久化当前会话阅读位置。
}

/**
 * 点击“最新消息”按钮平滑滚动至底部（MSG-11）。
 */
function handleScrollToBottom(): void {
  const container = messageListRef.value; // 获取容器。
  if (!container) { // 防御空值。
    return; // 结束。
  }
  container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' }); // 滚至底部。
  showScrollToBottom.value = false; // 收起浮标。
}

/**
 * 执行发送文本消息校验并派发（IN-02）。
 */
function handleSubmitMessage(): void {
  const raw = currentDraft.value; // 读取当前会话草稿。
  if (!raw.trim()) { // 纯空白不可发送（IN-02）。
    showMessage('不能发送空白消息', 'info'); // 温和提示。
    return; // 拦截空白。
  }
  const meta = replyingTo.value ? { replyTo: replyingTo.value } : undefined; // 附带引用上下文。
  emit('send-message', { kind: 'text', content: raw, meta }); // 提交发送。
  replyingTo.value = null; // 发送后清空引用条。
  void nextTick(() => { // 发送后滚至最新消息。
    handleScrollToBottom(); // 定位新发出消息。
  });
}

/**
 * 处理输入框键盘事件：严格保护中文输入法选词，按当前快捷键模式决定换行或发送（IN-02 / IN-03）。
 * @param event 原生键盘事件。
 */
function handleComposerKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && emojiPanelVisible.value) { // IN-06: Esc 关闭表情面板。
    event.preventDefault();
    emojiPanelVisible.value = false;
    return;
  }
  if (isImeKey(event)) { // 中文输入法选词期间绝不误发（IN-02）。
    return; // 交还输入法。
  }
  if (mentionVisible.value && mentionCandidates.value.length > 0) { // @ 浮层打开时用方向键和回车选人，不触发发送（IN-07）。
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      mentionActiveIndex.value = (mentionActiveIndex.value + 1) % mentionCandidates.value.length;
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      mentionActiveIndex.value = (mentionActiveIndex.value - 1 + mentionCandidates.value.length) % mentionCandidates.value.length;
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      handleSelectMention(mentionCandidates.value[mentionActiveIndex.value].label);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      mentionVisible.value = false;
      return;
    }
  }
  if (event.key === '@') { // 键入 @ 呼出提及浮层（IN-07）。
    mentionVisible.value = true;
    mentionFilter.value = '';
    mentionActiveIndex.value = 0;
    return;
  }
  if (event.key !== 'Enter') { // 非回车键交由原生输入。
    return; // 放行。
  }
  if (sendHotkeyMode.value === 'enter') { // 模式一：Enter 发送，Shift+Enter 换行。
    if (!event.shiftKey && !event.ctrlKey && !event.metaKey) { // 纯 Enter 触发发送。
      event.preventDefault(); // 阻止换行。
      handleSubmitMessage(); // 执行发送。
    }
    return; // Shift+Enter 保留原生换行。
  }
  if (event.ctrlKey || event.metaKey) { // 模式二：Ctrl/Cmd+Enter 发送，Enter 换行。
    event.preventDefault(); // 阻止默认行为。
    handleSubmitMessage(); // 执行发送。
  }
}

/**
 * 复制消息纯文本，剪贴板受限时给出可选中文本兜底提示（MSG-07）。
 * @param text 待复制正文。
 */
async function handleCopyMessageText(text: string): Promise<void> {
  try { // 调用剪贴板接口。
    await navigator.clipboard.writeText(text); // 写入剪贴板。
    showMessage('已复制消息文本', 'success'); // 成功提示。
  } catch { // 受限环境降级提示。
    showMessage(`复制受限，请手动复制：${text.slice(0, 40)}`, 'info'); // 降级说明。
  }
}

/** folder 为是否选目录；原生授权后向固定会话发送摘要，取消无副作用，错误统一提示。 */
async function handleChooseAttachment(folder: boolean): Promise<void> {
  attachMenuVisible.value = false; // 关闭菜单。
  const conversation = props.activeConversation; // 选择前固定目标，不受异步切换影响。
  const desktop = window.larkDesktop; // 仅桌面具备原路径授权。
  if (!conversation || !desktop) { // 浏览器不再维护另一套上传引擎。
    showMessage('请使用桌面客户端发送文件', 'info'); // 明确可用入口。
    return; // 不创建任务。
  }
  try {
    const items = await (folder ? desktop.chooseFolderForSend() : desktop.chooseFilesForSend()); // 原生选择并扫描授权。
    stageAuthorizedFiles(conversation, items); // 选择器与拖入使用同一文件摘要确认卡片。
  } catch {
    showMessage('文件授权失败，请检查权限、文件名和链接', 'error'); // 不透传磁盘路径。
  }
}

const fileDragVisible = ref(false); // 仅真实外部文件拖入聊天区时显示提示，不影响文字拖选。
let fileDragDepth = 0; // 嵌套节点的拖入深度，穿过气泡时不闪烁。
const pendingFileSelection = ref<{
  conversation: LanConversation; // 本次固定收件会话。
  itemList: DesktopAuthorizedItem[]; // 待确认摘要与未绑定的授权令牌。
} | null>(null); // 发送前只保存在组件，取消或卸载时释放。

/** 无参数；清除拖入深度和覆盖层，不修改草稿或待确认项目。 */
function resetFileDrag(): void {
  fileDragDepth = 0; // 松开、切页或离开后重新计数。
  fileDragVisible.value = false; // 隐藏放置区域高亮。
}

/** event 为聊天区拖入事件；只对外部 Files 显示提示，不读取文件内容，无返回值。 */
function handleFileDragEnter(event: DragEvent): void {
  if (!props.activeConversation || !event.dataTransfer?.types.includes('Files') || pendingFileSelection.value) { // 无收件人、非文件或确认中时忽略。
    return; // 保留已有文本交互。
  }
  event.preventDefault(); // 允许复制文件到当前聊天。
  fileDragDepth += 1; // 记录子节点进入事件。
  fileDragVisible.value = true; // 提示本次实际收件人。
}

/** event 为聊天区拖动事件；对外部文件显示复制指针，不移动磁盘原件，无返回值。 */
function handleFileDragOver(event: DragEvent): void {
  if (props.activeConversation && event.dataTransfer?.types.includes('Files')) { // 不影响应用内拖选。
    event.preventDefault(); // 允许系统产生 drop。
    event.dataTransfer.dropEffect = 'copy'; // 与参考图一致，原文件位置保持不变。
  }
}

/** event 为聊天区离开事件；只有离开整块区域才关闭提示，子节点切换不闪烁。 */
function handleFileDragLeave(event: DragEvent): void {
  if (!event.dataTransfer?.types.includes('Files')) { // 非文件没有进入本计数流程。
    return; // 不修改提示状态。
  }
  fileDragDepth = Math.max(0, fileDragDepth - 1); // 与有效进入成对计数，避免负数。
  if (fileDragDepth === 0) { // 最后一个嵌套目标已经离开。
    resetFileDrag(); // 清除提示。
  }
}

/** items 为尚未绑定的授权摘要；只释放令牌，不删除源文件；释放故障仅记录固定日志。 */
async function releaseFileItems(items: DesktopAuthorizedItem[]): Promise<void> {
  try { // 所有取消与离页路径使用同一清理入口。
    await window.larkDesktop?.releaseSources(items.map((item) => item.sourceToken)); // item 为摘要，仅传授权编号。
  } catch { // 宿主关闭时不产生未处理的 Promise 拒绝。
    console.error('释放未发送文件授权失败'); // 不记录路径，服务端仍有授权过期保护。
  }
}

/** conversation 为收件会话，items 为桌面授权摘要；只建立确认状态，失效或重入授权立即释放，无返回值。 */
function stageAuthorizedFiles(conversation: LanConversation, items: DesktopAuthorizedItem[]): void {
  if (!items.length) { // 选择器取消时不展示空卡片。
    return; // 不创建任务。
  }
  if (!releaseFileDrop || props.activeConversation?.id !== conversation.id || pendingFileSelection.value) { // 卸载、切换会话或已有确认时不得排队误发。
    void releaseFileItems(items); // 释放这一批未使用授权。
    return; // 保留用户当前操作。
  }
  if (!conversation.peerDeviceId && conversation.id !== 'assistant:self') { // 文件引擎只支持私聊和本机助手。
    void releaseFileItems(items); // 不支持的目标也不遗留令牌。
    showMessage('请在私聊中选择接收人，或发送到文件传输助手', 'info'); // 沿用原有发送范围提示。
    return; // 不显示无法提交的确认按钮。
  }
  pendingFileSelection.value = { conversation, itemList: items }; // 点击发送前仅保留真实摘要。
}

/** 无参数；取消、关闭或离页时消费待确认状态并释放授权，不创建任务或修改草稿。 */
function handleCancelFiles(): void {
  const pending = pendingFileSelection.value; // 保存本次待释放的摘要。
  pendingFileSelection.value = null; // 立即关闭卡片，避免重复取消。
  if (pending) { // 无确认项目时无需调用宿主。
    void releaseFileItems(pending.itemList); // 仅释放令牌，不删除原件。
  }
}

/** 无参数；消费一次明确发送确认并调用原文件引擎；任务错误交由业务 Hook 提示。 */
function handleConfirmFiles(): void {
  const pending = pendingFileSelection.value; // 固定收件人与这一批摘要。
  if (!pending) { // 防止双击或取消后重复提交。
    return; // 不重复建任务。
  }
  pendingFileSelection.value = null; // 先消费确认状态并关闭卡片。
  emit('send-authorized-items', pending.conversation, pending.itemList, true); // 已确认，跳过通用文本确认，继续既有传输流程。
}

let releaseFileDrop: (() => void) | undefined; // 当前挂载的 preload 拖入监听清理函数。
/** 无参数；组件挂载后订阅真实 File 拖入授权，无返回值。 */
onMounted(() => {
  window.addEventListener('drop', resetFileDrag, true); // 先于 preload 捕获监听注册，松开时立即收起覆盖层。
  window.addEventListener('dragend', resetFileDrag); // 拖拽结束或取消时复位。
  window.addEventListener('blur', resetFileDrag); // 拖到其它窗口时清除当前提示。
  releaseFileDrop = window.larkDesktop?.onFileDrop((items, error, conversationId) => { // items 为摘要，error 为提示，conversationId 为拖入时会话。
    resetFileDrag(); // 授权扫描成功或失败都结束高亮。
    const conversation = props.activeConversation; // 拖入完成时当前可见会话。
    if (error) { // 授权失败不创建卡片。
      showMessage(error, 'error'); // 统一消息提示。
    } else if (conversation && conversation.id === conversationId) { // 扫描完成后仍在同一会话才发送。
      stageAuthorizedFiles(conversation, items); // 先展示文件预览，明确点击发送才创建任务。
    } else {
      void releaseFileItems(items); // 扫描期间切换会话时释放未使用授权。
    }
  });
});
/** 无参数；卸载只释放页面监听，后台文件传输继续。 */
onUnmounted(() => {
  releaseFileDrop?.(); // 防止跨页面重复监听。
  releaseFileDrop = undefined; // 在途授权回调可据此识别已经卸载。
  handleCancelFiles(); // 释放仍在确认中的令牌。
  window.removeEventListener('drop', resetFileDrag, true); // 清理覆盖层的优先捕获监听。
  window.removeEventListener('dragend', resetFileDrag); // 清理拖拽结束监听。
  window.removeEventListener('blur', resetFileDrag); // 清理窗口切换监听。
});

/** 计算文件卡百分比进度（E2E-04）。 */
function getCardPercent(transfer: LanFileTransfer): number {
  if (transfer.status === 'completed') { // 已完成 100%。
    return 100;
  }
  if (transfer.totalBytes <= 0) { // 防除零。
    return 0;
  }
  return Math.min(100, Math.round((transfer.transferredBytes * 100) / transfer.totalBytes));
}

/**
 * 打开左侧会话行的右键管理菜单（置顶、免打扰、标为未读/已读、移除会话、清空记录 MSG-02/03/04）。
 * @param conv 目标会话对象。
 * @param event 原生鼠标右键事件。
 */
function handleOpenConversationMenu(conv: LanConversation, event: MouseEvent): void {
  event.preventDefault(); // 阻止默认菜单。
  contextMenu.value = { // 组装会话右键菜单。
    x: event.clientX, // 水平坐标。
    y: event.clientY, // 垂直坐标。
    items: [
      {
        id: 'pin',
        label: conv.pinned ? '取消置顶' : '置顶会话',
        icon: Pin,
        onClick: () => emit('patch-conversation', conv.id, { pinned: !conv.pinned }),
      },
      {
        id: 'mute',
        label: conv.muted ? '关闭免打扰' : '设为免打扰',
        icon: BellOff,
        onClick: () => emit('patch-conversation', conv.id, { muted: !conv.muted }),
      },
      {
        id: 'unread',
        label: conv.unreadCount > 0 ? '标为已读' : '标为未读',
        onClick: () => emit('patch-conversation', conv.id, { unreadCount: conv.unreadCount > 0 ? 0 : 1 }),
      },
      { type: 'divider', id: 'div-conv' },
      {
        id: 'clear',
        label: '清空聊天记录',
        icon: Trash2,
        danger: true,
        onClick: () => emit('clear-history', conv.id),
      },
      {
        id: 'hide',
        label: '从列表移除会话',
        onClick: () => emit('patch-conversation', conv.id, { hidden: true }),
      },
    ],
  };
}

/**
 * 打开单条消息气泡的右键快捷操作菜单（点赞、引用、复制、收藏、撤回、本地删除 MSG-07 / MSG-10）。
 * @param msg 目标消息对象。
 * @param event 原生鼠标右键事件。
 */
function handleOpenMessageMenu(msg: LanMessage, event: MouseEvent): void {
  if (msg.status === 'recalled') { // 已撤回消息仅支持本地删除。
    event.preventDefault(); // 阻止默认菜单。
    contextMenu.value = {
      x: event.clientX,
      y: event.clientY,
      items: [
        { id: 'del', label: '删除本地记录', icon: Trash2, danger: true, onClick: () => emit('delete-message', msg.id) },
      ],
    };
    return; // 结束。
  }
  event.preventDefault(); // 阻止默认菜单。
  const items: ContextMenuEntry[] = [
    { id: 'like', label: msg.liked ? '取消点赞' : '点赞', icon: ThumbsUp, onClick: () => emit('toggle-like', msg.id) },
    {
      id: 'reply',
      label: '引用回复',
      icon: Reply,
      onClick: () => { // 引用时保留已有草稿内容（MSG-07）。
        replyingTo.value = {
          messageId: msg.id,
          senderName: msg.senderName,
          preview: msg.content.slice(0, 80) || '[非文本消息]',
        };
        composerTextareaRef.value?.focus(); // 聚焦输入框。
      },
    },
    { id: 'copy', label: '复制文本', icon: Copy, onClick: () => void handleCopyMessageText(msg.content) },
    { id: 'fav', label: msg.favorited ? '取消收藏' : '收藏消息', icon: Bookmark, onClick: () => emit('toggle-favorite', msg.id) },
    { id: 'forward', label: '转发消息', icon: Forward, onClick: () => handleStartSingleForward(msg) },
    { id: 'to-task', label: '转为任务', icon: CheckSquare, onClick: () => emit('create-task-from-msg', msg) },
    { id: 'multi', label: '多选消息', onClick: () => { multiSelectMode.value = true; selectedMessageIds.value = [msg.id]; } },
  ];
  if (msg.isSelf && msg.kind !== 'file') { // 仅本人非文件消息提供撤回（MSG-10）。
    items.push({ id: 'recall', label: '撤回消息', icon: RotateCcw, onClick: () => emit('recall-message', msg.id) });
  }
  items.push({ type: 'divider', id: 'div-msg' });
  items.push({ id: 'del', label: '删除本地记录', icon: Trash2, danger: true, onClick: () => emit('delete-message', msg.id) });
  contextMenu.value = { x: event.clientX, y: event.clientY, items };
}
</script>

<template>
  <!-- preload 按拖入时会话授权；浏览器下同样避开文档导入入口。 -->
  <section :data-lan-drop="activeConversation?.id || ''" class="lan-messages-page" @dragover.prevent aria-label="局域网消息工作区">
    <!-- 左侧会话列表栏（不随文档/任务目录隐藏 NAV-02） -->
    <aside v-if="sidebarOpen" class="lan-conv-sidebar" aria-label="会话列表">
      <div class="lan-conv-top">
        <div class="lan-conv-title-row">
          <h2 class="lan-conv-title">消息</h2>
        </div>
        <div class="lan-conv-ip-row">本机 IP：{{ localIp }}</div>
        <div class="lan-search-box">
          <Search :size="14" class="lan-search-icon" />
          <input
            v-model="sidebarSearch"
            type="search"
            class="lan-search-input"
            placeholder="搜联系人、IP 或聊天记录…"
            aria-label="搜索会话或历史消息"
          />
        </div>
        <div class="lan-filter-tabs" role="tablist" aria-label="会话分类">
          <button
            type="button"
            role="tab"
            :aria-selected="activeFilter === 'all'"
            :class="['lan-filter-btn', { 'is-active': activeFilter === 'all' }]"
            @click="activeFilter = 'all'"
          >
            全部
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="activeFilter === 'unread'"
            :class="['lan-filter-btn', { 'is-active': activeFilter === 'unread' }]"
            @click="activeFilter = 'unread'"
          >
            未读
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="activeFilter === 'group'"
            :class="['lan-filter-btn', { 'is-active': activeFilter === 'group' }]"
            @click="activeFilter = 'group'"
          >
            群聊
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="activeFilter === 'file'"
            :class="['lan-filter-btn', { 'is-active': activeFilter === 'file' }]"
            @click="activeFilter = 'file'"
          >
            文件
          </button>
        </div>
      </div>

      <div class="lan-conv-scroll">
        <!-- 历史正文搜索命中区块（MSG-05） -->
        <div v-if="sidebarSearch.trim() && historySearchHits.length > 0" class="lan-history-hits">
          <div class="lan-hits-label">聊天记录命中（{{ historySearchHits.length }}）</div>
          <button
            v-for="hit in historySearchHits"
            :key="hit.message.id"
            type="button"
            class="lan-hit-row"
            @click="emit('select-conversation', hit.message.conversationId, hit.message.id)"
          >
            <div class="lan-hit-title">
              <span>{{ hit.conversationTitle }}</span>
              <small>{{ formatMsgTime(hit.message.createdAt) }}</small>
            </div>
            <!-- 历史搜索结果沿用统一表情名称，兼容旧消息标记。 -->
            <div class="lan-hit-preview">{{ hit.message.senderName }}：{{ formatEmojiPreview(hit.message.content) }}</div>
          </button>
        </div>

        <!-- 常规会话行列表 -->
        <div v-if="visibleConversations.length === 0" class="lan-conv-empty">
          {{ sidebarSearch.trim() ? '没有匹配的会话' : '暂无会话，可从通讯录发起私聊' }}
        </div>
        <button
          v-for="conv in visibleConversations"
          :key="conv.id"
          type="button"
          :class="['lan-conv-row', { 'is-active': activeConversation?.id === conv.id, 'is-pinned': conv.pinned }]"
          @click="emit('select-conversation', conv.id)"
          @contextmenu="handleOpenConversationMenu(conv, $event)"
        >
          <span class="lan-conv-avatar">
            {{ conv.title.slice(0, 1) }}
            <span
              v-if="conv.unreadCount > 0"
              :class="['lan-conv-unread', { 'is-muted': conv.muted }]"
            >
              {{ conv.muted ? '' : conv.unreadCount > 99 ? '99+' : conv.unreadCount }}
            </span>
          </span>
          <span class="lan-conv-body">
            <span class="lan-conv-head">
              <span class="lan-conv-name">
                <Pin v-if="conv.pinned" :size="11" class="lan-conv-pin-icon" />
                {{ conv.title }}
              </span>
              <span class="lan-conv-time">{{ formatMsgTime(conv.lastMessageAt) }}</span>
            </span>
            <span class="lan-conv-sub">
              <span v-if="draftMap[conv.id]?.trim()" class="lan-draft-tag">[草稿]</span>
              <!-- 会话摘要及草稿中的已知表情显示为 [名称]，隐藏来源前缀且保留原始消息数据。 -->
              <span class="lan-conv-preview">{{ formatEmojiPreview(draftMap[conv.id]?.trim() || conv.lastMessagePreview || '暂无消息') }}</span>
              <BellOff v-if="conv.muted" :size="12" class="lan-conv-mute-icon" />
            </span>
          </span>
        </button>
      </div>
    </aside>
    <!-- 拖动边界与左侧菜单同步显示。 -->
    <SidebarResize v-if="sidebarOpen" />

    <!-- 右侧聊天消息流与输入区 -->
    <!-- 动画结束后复位；仅处理聊天区域自身动画，避免子元素动画误清除状态。 -->
    <div
      :class="['lan-chat-main', { 'is-nudging': nudgingActive }]"
      @animationend.self="nudgingActive = false"
      @dragenter="handleFileDragEnter"
      @dragover="handleFileDragOver"
      @dragleave="handleFileDragLeave"
    >
      <div v-if="!activeConversation" class="lan-chat-empty">
        选择一个会话开始局域网私聊，或使用「文件传输助手」记录备忘
      </div>
      <template v-else>
        <header class="lan-chat-header">
          <div class="lan-chat-title-group">
            <h3 class="lan-chat-title">{{ activeConversation.title }}</h3>
            <span v-if="activeConversation.kind === 'assistant'" class="lan-chat-sub">本机专属备忘与文件传输助手</span>
            <!-- 群消息尚未跨设备分发，明确本地范围。 -->
            <span v-else-if="activeConversation.kind === 'group'" class="lan-chat-sub">群消息仅保存在本机，其他设备不可见</span>
            <span v-else-if="activeConversation.peerDeviceId && deviceMap.get(activeConversation.peerDeviceId)" class="lan-chat-sub">
              {{ deviceMap.get(activeConversation.peerDeviceId)?.ip }} ·
              {{ deviceMap.get(activeConversation.peerDeviceId)?.status === 'offline' ? '离线（发送后等待上线）' : '已发现' }}
            </span>
          </div>
          <div class="lan-chat-header-actions">
            <ActionButton
              v-if="activeConversation.kind === 'group'"
              type="button"
              @click="openCollabModal('manage_group')"
            >
              <Users :size="13" />
              <span>群管理（{{ activeConversation.memberIds.length + 1 }}人）</span>
            </ActionButton>
            <ActionButton type="button" title="会话内搜索与类型筛选" @click="inChatSearchVisible = !inChatSearchVisible">
              <Search :size="13" />
              <span>检索</span>
            </ActionButton>
            <ActionButton
              type="button"
              title="多选消息合并转发或保存到文档"
              @click="multiSelectMode = !multiSelectMode; selectedMessageIds = []"
            >
              <CheckSquare :size="13" />
              <span>{{ multiSelectMode ? '退出多选' : '多选' }}</span>
            </ActionButton>
            <ActionButton type="button" title="发送窗口震动提醒" @click="handleTriggerNudge">
              <Vibrate :size="13" />
            </ActionButton>
            <ActionButton
              type="button"
              @click="emit('patch-conversation', activeConversation.id, { pinned: !activeConversation.pinned })"
            >
              <Pin :size="13" />
              <span>{{ activeConversation.pinned ? '取消置顶' : '置顶' }}</span>
            </ActionButton>
            <ActionButton
              type="button"
              @click="emit('patch-conversation', activeConversation.id, { muted: !activeConversation.muted })"
            >
              <BellOff :size="13" />
              <span>{{ activeConversation.muted ? '取消免打扰' : '免打扰' }}</span>
            </ActionButton>
          </div>
        </header>

        <!-- 会话内搜索与分类筛选条（MSG-06） -->
        <div v-if="inChatSearchVisible" class="lan-inchat-search-bar">
          <input v-model="inChatQuery" type="search" class="lan-search-input" placeholder="在当前会话内搜索…" />
          <select v-model="inChatKindFilter" class="lan-tool-chip">
            <option value="all">全部类型</option>
            <option value="file">文件</option>
            <option value="image">图片</option>
            <option value="doc_card">文档卡</option>
            <option value="favorited">已收藏</option>
          </select>
        </div>

        <!-- 多选批量操作栏（MSG-09 / E2E-02） -->
        <div v-if="multiSelectMode" class="lan-inchat-search-bar">
          <span style="font-size: 12px">已选 {{ selectedMessageIds.length }} 条消息</span>
          <div style="display: flex; gap: 6px">
            <ActionButton type="button" class="is-primary" @click="handleMergeForwardSelected">合并转发</ActionButton>
            <ActionButton type="button" @click="handleSaveSelectedToDoc">保存到文档</ActionButton>
            <ActionButton type="button" @click="multiSelectMode = false; selectedMessageIds = []">取消</ActionButton>
          </div>
        </div>

        <!-- 放置提示只覆盖消息正文，保留会话标题和输入栏。 -->
        <div class="lan-chat-drop-surface">
          <!-- 消息滚动区 -->
          <div
            ref="messageListRef"
            class="lan-message-scroll"
            @scroll="updateScrollBottomIndicator"
          >
            <div v-if="messagesLoading" class="lan-msg-status-tip">正在加载聊天记录…</div>
            <div v-else-if="filteredMessageList.length === 0" class="lan-msg-status-tip">
              {{ inChatSearchVisible ? '当前会话内未找到匹配消息' : '暂无聊天记录，在下方输入消息开始对话' }}
            </div>
            <div
              v-for="msg in filteredMessageList"
              :key="msg.id"
              :data-message-id="msg.id"
              :class="[
                'lan-msg-item',
                {
                  'is-self': msg.isSelf,
                  'is-recalled': msg.status === 'recalled',
                  'is-highlighted': highlightMessageId === msg.id,
                },
              ]"
              @contextmenu="handleOpenMessageMenu(msg, $event)"
            >
              <label v-if="multiSelectMode && msg.status !== 'recalled'" style="font-size: 11px; margin-bottom: 2px; cursor: pointer">
                <input type="checkbox" :checked="selectedMessageIds.includes(msg.id)" @change="toggleSelectMessage(msg.id)" />
                选择此条
              </label>
              <div v-if="msg.status === 'recalled'" class="lan-recalled-tip">
                {{ msg.isSelf ? '你撤回了一条消息' : `${msg.senderName} 撤回了一条消息` }}
              </div>
              <div v-else class="lan-bubble-wrap">
                <div class="lan-msg-meta">
                  <span>{{ msg.senderName }}</span>
                  <span>{{ formatMsgTime(msg.createdAt) }}</span>
                  <span v-if="msg.status === 'pending'" class="lan-waiting-tag">等待对方确认</span>
                  <span v-if="msg.status === 'waiting_online'" class="lan-waiting-tag">等待上线</span>
                  <span
                    v-if="msg.isSelf && msg.status === 'delivered' && activeConversation.kind === 'dm'"
                    class="lan-delivered-tag"
                  >
                    已送达
                  </span>
                  <span v-if="msg.status === 'failed'" class="lan-failed-tag">发送失败</span>
                </div>
                <div class="lan-bubble">
                  <div v-if="msg.meta.replyTo" class="lan-reply-quote">
                    <!-- 引用旧消息时隐藏历史表情来源前缀。 -->
                    <strong>{{ msg.meta.replyTo.senderName }}</strong>：{{ formatEmojiPreview(msg.meta.replyTo.preview) }}
                  </div>
                  <!-- 文件消息卡片：与文件中心共用同一 transferId 实时同步中文状态、进度条与操作（E2E-04） -->
                  <div v-if="msg.kind === 'file' && msg.meta.transferId && transferMap[msg.meta.transferId]" class="lan-file-card">
                    <div class="lan-file-card-head">
                      <strong class="lan-file-card-name" :title="transferMap[msg.meta.transferId].name">
                        {{ transferMap[msg.meta.transferId].name }}
                      </strong>
                      <span
                        :class="[
                          'lan-file-status-pill',
                          `is-${getTransferStatusTone(transferMap[msg.meta.transferId])}`,
                        ]"
                      >
                        {{ formatTransferStatusLabel(transferMap[msg.meta.transferId]) }}
                      </span>
                    </div>
                    <div class="lan-file-card-sub">
                      <span>{{ formatByteSize(transferMap[msg.meta.transferId].totalBytes) }}</span>
                      <!-- 只有正在传输时展示实际字节增量速度，暂停及终态隐藏。 -->
                      <span
                        v-if="transferMap[msg.meta.transferId].status === 'transferring' && !isWaitingPeerAccept(transferMap[msg.meta.transferId])"
                        class="lan-file-card-speed"
                      >{{ formatByteSize(transferSpeedMap[msg.meta.transferId] ?? 0) }}/s</span>
                      <span class="lan-file-card-pct">{{ getCardPercent(transferMap[msg.meta.transferId]) }}%</span>
                    </div>
                    <div
                      v-if="transferMap[msg.meta.transferId].status === 'transferring' || transferMap[msg.meta.transferId].status === 'paused' || transferMap[msg.meta.transferId].status === 'completed'"
                      class="lan-file-progress-track"
                    >
                      <div
                        :class="['lan-file-progress-fill', `is-${getTransferStatusTone(transferMap[msg.meta.transferId])}`]"
                        :style="{ width: `${getCardPercent(transferMap[msg.meta.transferId])}%` }"
                      />
                    </div>
                    <div v-if="isWaitingPeerAccept(transferMap[msg.meta.transferId])" class="lan-file-card-hint">
                      需对方点击「接收」后开始传输
                    </div>
                    <div v-else-if="transferMap[msg.meta.transferId].errorMessage" class="lan-file-card-error">
                      {{ transferMap[msg.meta.transferId].errorMessage }}
                    </div>
                    <div class="lan-file-card-actions">
                      <!-- 旧任务禁止恢复到新文件引擎。 -->
                      <span v-if="transferMap[msg.meta.transferId].fileProto !== 2 && transferMap[msg.meta.transferId].status !== 'completed'">旧版任务，请重新发送</span>
                      <template v-else-if="transferMap[msg.meta.transferId].status === 'pending_accept'">
                        <button type="button" class="lan-tool-chip" @click="emit('transfer-accept', msg.meta.transferId)">接收</button>
                        <button type="button" class="lan-tool-chip" @click="emit('transfer-save-as', transferMap[msg.meta.transferId])">另存为</button>
                        <button type="button" class="lan-tool-chip" @click="emit('transfer-action', msg.meta.transferId, 'reject')">拒绝</button>
                      </template>
                      <template v-else-if="transferMap[msg.meta.transferId].status === 'transferring'">
                        <button type="button" class="lan-tool-chip" @click="emit('transfer-action', msg.meta.transferId, 'pause')">暂停</button>
                        <button type="button" class="lan-tool-chip" @click="emit('transfer-action', msg.meta.transferId, 'cancel')">取消</button>
                      </template>
                      <template v-else-if="transferMap[msg.meta.transferId].status === 'paused'">
                        <button type="button" class="lan-tool-chip" @click="emit('transfer-action', msg.meta.transferId, 'resume')">继续</button>
                        <button type="button" class="lan-tool-chip" @click="emit('transfer-action', msg.meta.transferId, 'cancel')">取消</button>
                      </template>
                      <template v-else-if="transferMap[msg.meta.transferId].status === 'failed' || transferMap[msg.meta.transferId].status === 'cancelled'">
                        <!-- 冲突失败可保留临时内容并重新选择保存位置。 -->
                        <button v-if="transferMap[msg.meta.transferId].status === 'failed' && transferMap[msg.meta.transferId].direction === 'receive'" type="button" class="lan-tool-chip" @click="emit('transfer-save-as', transferMap[msg.meta.transferId])">另存为</button>
                        <button type="button" class="lan-tool-chip" @click="emit('transfer-action', msg.meta.transferId, 'retry')">重试</button>
                      </template>
                      <template v-else-if="transferMap[msg.meta.transferId].status === 'completed'">
                        <!-- 只传任务编号，实际路径由桌面宿主查询并交给系统定位。 -->
                        <button
                          type="button"
                          class="lan-tool-chip"
                          @click="openTransferDirectory(msg.meta.transferId)"
                        >打开目录</button>
                      </template>
                    </div>
                  </div>
                  <!-- 图片消息卡片（IN-09） -->
                  <div v-else-if="msg.kind === 'image' && msg.meta.imageUrl" class="lan-img-card">
                    <img
                      :src="msg.meta.imageUrl"
                      :alt="msg.meta.imageCaption || '聊天图片'"
                      class="lan-msg-thumb"
                      @click="imageLightbox = { url: msg.meta.imageUrl!, caption: msg.meta.imageCaption || '' }"
                    />
                    <div v-if="msg.meta.imageCaption" class="lan-file-card-sub">{{ msg.meta.imageCaption }}</div>
                  </div>
                  <!-- 任务卡片（E2E-01：与任务模块实时同步完成态） -->
                  <div v-else-if="msg.kind === 'task_card' && msg.meta.taskId" class="lan-file-card">
                    <div class="lan-file-card-head">
                      <strong>📋 {{ msg.meta.taskTitle || msg.content }}</strong>
                      <span class="lan-file-card-pct">
                        {{ taskMap.get(msg.meta.taskId)?.completedAt ? '已完成' : '进行中' }}
                      </span>
                    </div>
                    <div class="lan-file-card-actions">
                      <button type="button" class="lan-tool-chip" @click="emit('open-task', msg.meta.taskId)">查看任务</button>
                    </div>
                  </div>
                  <!-- 文档分享卡片（E2E-03：区分副本与只读，仅副本提供另存为独立文档） -->
                  <div v-else-if="msg.kind === 'doc_card'" class="lan-file-card">
                    <div class="lan-file-card-head">
                      <strong>📄 {{ msg.meta.docTitle || msg.content }}</strong>
                      <span class="lan-file-card-pct">{{ msg.meta.docShareMode === 'readonly' ? '只读分享' : '副本分享' }}</span>
                    </div>
                    <div v-if="msg.meta.docShareMode !== 'readonly'" class="lan-file-card-actions">
                      <button
                        type="button"
                        class="lan-tool-chip"
                        @click="emit('save-doc-copy', { title: msg.meta.docTitle || msg.content, content: msg.meta.docContentSnapshot || '<p></p>' })"
                      >
                        保存为独立副本
                      </button>
                    </div>
                  </div>
                  <!-- 合并转发记录卡片（MSG-09） -->
                  <div v-else-if="msg.kind === 'merged' && msg.meta.mergedItems" class="lan-file-card">
                    <strong>{{ msg.content }}</strong>
                    <div v-for="(entry, idx) in msg.meta.mergedItems" :key="idx" class="lan-file-card-sub">
                      <!-- 合并转发中的历史摘要同样只显示表情名称。 -->
                      {{ entry.senderName }}：{{ formatEmojiPreview(entry.preview) }}
                    </div>
                  </div>
                  <!-- 普通文本/广播/震动消息（IN-05 安全行内渲染，不执行外部 HTML） -->
                  <div v-else class="lan-bubble-text">
                    <span v-if="msg.meta.forwarded" class="lan-mini-badge" style="margin-right: 4px">转发</span>
                    <span v-if="msg.kind === 'broadcast'" class="lan-mini-badge" style="margin-right: 4px">广播</span>
                    <!-- 发送后的正文使用与输入框相同的格式规则，列表与代码围栏不会退回字面标记。 -->
                    <ChatMessageText :text="msg.content" />
                  </div>
                  <div v-if="msg.liked || msg.favorited" class="lan-bubble-badges">
                    <span v-if="msg.liked" class="lan-mini-badge">👍 已赞</span>
                    <span v-if="msg.favorited" class="lan-mini-badge">★ 已收藏</span>
                  </div>
                </div>
                <div class="lan-bubble-hover-tools">
                  <button type="button" class="lan-hover-btn" title="点赞" @click="emit('toggle-like', msg.id)">
                    <ThumbsUp :size="12" />
                  </button>
                  <button
                    type="button"
                    class="lan-hover-btn"
                    title="引用回复"
                    @click="replyingTo = { messageId: msg.id, senderName: msg.senderName, preview: msg.content.slice(0, 80) }"
                  >
                    <Reply :size="12" />
                  </button>
                  <button type="button" class="lan-hover-btn" title="复制" @click="handleCopyMessageText(msg.content)">
                    <Copy :size="12" />
                  </button>
                  <button type="button" class="lan-hover-btn" title="收藏" @click="emit('toggle-favorite', msg.id)">
                    <Bookmark :size="12" />
                  </button>
                  <button
                    v-if="msg.isSelf && msg.kind !== 'file'"
                    type="button"
                    class="lan-hover-btn"
                    title="撤回"
                    @click="emit('recall-message', msg.id)"
                  >
                    <RotateCcw :size="12" />
                  </button>
                </div>
              </div>
            </div>

            <button
              v-if="showScrollToBottom"
              type="button"
              class="lan-scroll-bottom-btn"
              @click="handleScrollToBottom"
            >
              <ArrowDown :size="13" />
              <span>最新消息</span>
            </button>
          </div>

          <!-- 浅色遮罩、蓝色细边与插画对齐参考图，动态提示真实收件人。 -->
          <div v-if="fileDragVisible" class="lan-chat-drop-overlay" role="status" aria-live="polite">
            <svg class="lan-chat-drop-art" viewBox="0 0 200 180" aria-hidden="true">
              <!-- 漂浮图片和文件纸张，以灰、蓝及青绿表达拖入文件的动作。 -->
              <path d="M31 135c34 15 102-18 137-5v13c-36-13-105 19-137 5Z" class="lan-drop-ribbon-blue" />
              <path d="m54 23 39-10 25 65-49 17Z" class="lan-drop-paper" />
              <path d="m65 45 20-5m-16 16 23-6m-19 17 20-6" class="lan-drop-paper-line" />
              <rect x="119" y="30" width="43" height="34" rx="3" transform="rotate(14 140 47)" class="lan-drop-picture" />
              <path d="m131 52 6-14 8 8-5 11Z" class="lan-drop-paper" />
              <rect x="38" y="83" width="42" height="44" rx="3" transform="rotate(-32 59 105)" class="lan-drop-picture" />
              <path d="m47 108 4-15 12 6 7 17-16 3Z" class="lan-drop-paper" />
              <!-- 手指轮廓与两段彩带传达“拖拽并放下”，不遮挡下方说明。 -->
              <path d="m135 150-9-30-25-18c-8-7-4-13 3-10l14 8-15-48c-3-11 4-14 8-4l13 31c3-8 11-7 15-1 5-5 13-2 15 4 8-1 13 5 14 12l6 29 14 28Z" class="lan-drop-hand" />
              <path d="m127 79 5 16m8-13 4 15m-77-79-5-7m-10 15-9-3m19 13-8 1" class="lan-drop-outline" />
              <path d="M71 157c29-14 89-5 116-17v13c-29 14-83 3-116 17Z" class="lan-drop-ribbon-green" />
            </svg>
            <strong>拖拽至此即可发送给 {{ activeConversation.title }}</strong>
          </div>
        </div>

        <!-- 底部输入栏（IN-01 ~ IN-10） -->
        <footer :class="['lan-composer', { 'is-expanded': composerExpanded }]">
          <!-- 图片发送前预览与标注条（IN-09） -->
          <div v-if="pendingImagePreview" class="lan-inchat-search-bar">
            <img :src="pendingImagePreview.dataUrl" alt="待发送图片预览" style="width: 48px; height: 48px; object-fit: cover; border-radius: 6px" />
            <input v-model="pendingImagePreview.caption" type="text" class="lan-search-input" placeholder="添加图片标注（可选）" />
            <ActionButton type="button" class="is-primary" @click="handleConfirmSendImage">发送图片</ActionButton>
            <ActionButton type="button" @click="pendingImagePreview = null">取消</ActionButton>
          </div>
          <div v-if="replyingTo" class="lan-reply-bar">
            <!-- 输入区引用预览与会话摘要使用相同的无前缀格式。 -->
            <span class="lan-reply-bar-text">回复 {{ replyingTo.senderName }}：{{ formatEmojiPreview(replyingTo.preview) }}</span>
            <button type="button" class="lan-reply-close" aria-label="取消引用" @click="replyingTo = null">
              <X :size="13" />
            </button>
          </div>
          <!-- 富文本模式中正文占上方整行，格式工具靠左、发送工具靠右；收起 Aa 时沿用紧凑输入布局。 -->
          <div :class="['lan-composer-toolbar', { 'has-format': formatBarVisible, 'has-content': Boolean(currentDraft.trim()) }]">
            <ChatRichEditor
              ref="composerTextareaRef"
              v-model="currentDraft"
              :key="activeConversation.id"
              class="lan-chat-draft"
              :placeholder="`发送给 ${activeConversation.title}`"
              :title="hotkeyHintText"
              @keydown="handleComposerKeydown"
              @paste="handleComposerPaste"
            />
            <!-- mousedown 阻止工具按钮抢走正文选区；实际命令在 click 执行，键盘点击仍可用。 -->
            <div v-if="formatBarVisible" class="lan-format-bar" role="toolbar" aria-label="消息格式">
              <button
                v-for="tool in composerFormatTools"
                :key="tool.name"
                type="button"
                :class="['lan-composer-icon-btn', { 'is-active': composerTextareaRef?.isActive(tool.name) }]"
                :title="tool.label"
                :aria-label="tool.label"
                :aria-pressed="composerTextareaRef?.isActive(tool.name) ?? false"
                :disabled="composerTextareaRef?.isDisabled(tool.name)"
                @mousedown.prevent
                @click="applyComposerFormat(tool.name)"
              >
                <component :is="tool.icon" :size="21" />
              </button>
            </div>
            <div class="lan-composer-tools">
              <input
                ref="attachImageInputRef"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                hidden
                @change="handleAttachImageChange"
              />
              <button
                type="button"
                :class="['lan-composer-icon-btn', { 'is-active': formatBarVisible }]"
                title="开关 Aa 格式栏"
                aria-label="格式"
                :aria-pressed="formatBarVisible"
                @click="formatBarVisible = !formatBarVisible"
              >
                <span class="lan-composer-format-icon" aria-hidden="true">Aa</span>
              </button>
              <div class="lan-attach-wrap">
                <button
                  type="button"
                  class="lan-composer-icon-btn"
                  ref="emojiButtonRef"
                  title="选择表情"
                  aria-label="选择表情"
                  @click="emojiPanelVisible = !emojiPanelVisible"
                >
                  <Smile :size="18" />
                </button>
                <EmojiPicker
                  v-if="emojiPanelVisible"
                  :common-ids="commonEmojiIds"
                  :trigger="emojiButtonRef"
                  @select="handleInsertEmoji"
                  @close="emojiPanelVisible = false"
                />
              </div>
              <div class="lan-attach-wrap">
                <button
                  type="button"
                  class="lan-composer-icon-btn"
                  title="提及成员"
                  aria-label="提及成员"
                  @click="mentionVisible = !mentionVisible; mentionFilter = ''; mentionActiveIndex = 0"
                >
                  <AtSign :size="18" />
                </button>
                <div v-if="mentionVisible && mentionCandidates.length > 0" class="lan-attach-popover" role="listbox">
                  <button
                    v-for="(cand, idx) in mentionCandidates"
                    :key="cand.id"
                    type="button"
                    :class="['lan-attach-item', { 'is-active': idx === mentionActiveIndex }]"
                    @click="handleSelectMention(cand.label)"
                  >
                    @{{ cand.label }}
                  </button>
                </div>
              </div>
              <div class="lan-attach-wrap">
                <button
                  type="button"
                  class="lan-composer-icon-btn"
                  title="添加图片、文件、文件夹或云文档"
                  aria-label="添加附件"
                  @click="attachMenuVisible = !attachMenuVisible"
                >
                  <CirclePlus :size="18" />
                </button>
                <div v-if="attachMenuVisible" class="lan-attach-popover" role="menu">
                  <button type="button" class="lan-attach-item" role="menuitem" @click="handleChooseAttachment(false)">发送文件</button>
                  <button type="button" class="lan-attach-item" role="menuitem" @click="handleChooseAttachment(true)">发送文件夹</button>
                  <!-- 图片发送复用已有选择器，收纳到加号中，不占用截图里没有的独立入口。 -->
                  <button
                    type="button"
                    class="lan-attach-item"
                    role="menuitem"
                    @click="handleChooseImageAttachment"
                  >发送图片</button>
                  <button
                    type="button"
                    class="lan-attach-item"
                    role="menuitem"
                    @click="attachMenuVisible = false; shareDocSelectedId = shareableDocList[0]?.id ?? ''; shareDocModalVisible = true"
                  >
                    分享云文档
                  </button>
                </div>
              </div>
              <button
                type="button"
                class="lan-composer-icon-btn"
                :title="composerExpanded ? '收起输入框' : '展开长文输入'"
                :aria-label="composerExpanded ? '收起输入框' : '展开长文输入'"
                :aria-expanded="composerExpanded"
                @click="composerExpanded = !composerExpanded"
              >
                <Minimize2 v-if="composerExpanded" :size="18" />
                <Maximize2 v-else :size="18" />
              </button>
              <button
                type="button"
                class="lan-composer-icon-btn lan-send-btn"
                aria-label="发送消息"
                :title="hotkeyHintText"
                :disabled="!currentDraft.trim()"
                @click="handleSubmitMessage"
              >
                <Send :size="18" />
              </button>
              <button
                type="button"
                class="lan-composer-icon-btn lan-send-mode-btn"
                aria-label="切换发送快捷键"
                :title="hotkeyHintText + '；选择发送快捷键'"
                aria-haspopup="menu"
                @click="handleOpenSendModeMenu"
              >
                <ChevronDown :size="12" />
              </button>
            </div>
          </div>
          <!-- 提示放在边框之外，与截图中的右下角位置一致。 -->
          <div v-if="formatBarVisible" class="lan-composer-hint">{{ sendHotkeyMode === 'enter' ? 'Shift + Enter 换行' : 'Ctrl + Enter 发送' }}</div>
        </footer>
      </template>
    </div>

    <ContextMenu
      v-if="contextMenu"
      :x="contextMenu.x"
      :y="contextMenu.y"
      :items="contextMenu.items"
      :return-focus="contextMenu.returnFocus"
      :toggle-trigger="Boolean(contextMenu.returnFocus)"
      :focus-on-open="contextMenu.focusOnOpen"
      @close="contextMenu = null"
    />

    <!-- 分享云文档弹窗（E2E-03：副本 / 只读） -->
    <div v-if="shareDocModalVisible" class="lark-modal-backdrop" @click.self="shareDocModalVisible = false">
      <div class="lark-modal-card" role="dialog" aria-modal="true" style="max-width: 440px">
        <div class="lark-modal-header">
          <h3><FileText :size="16" style="vertical-align: -2px; margin-right: 6px" />分享云文档到当前会话</h3>
          <ActionButton type="button" @click="shareDocModalVisible = false">取消</ActionButton>
        </div>
        <div style="display: flex; flex-direction: column; gap: 10px; margin-top: 10px">
          <select v-model="shareDocSelectedId" class="lan-search-input">
            <option v-for="doc in shareableDocList" :key="doc.id" :value="doc.id">{{ doc.title || '无标题文档' }}</option>
          </select>
          <select v-model="shareDocMode" class="lan-search-input">
            <option value="copy">发送副本（接收方可另存为独立文档，互不影响）</option>
            <option value="readonly">只读分享（仅查看，不提供另存副本按钮）</option>
          </select>
          <div style="display: flex; justify-content: flex-end; gap: 8px">
            <ActionButton type="button" class="is-primary" @click="handleConfirmShareDoc">发送文档卡</ActionButton>
          </div>
        </div>
      </div>
    </div>

    <!-- 转发目标会话选择弹窗（MSG-08 / MSG-09） -->
    <div v-if="forwardModalPayload" class="lark-modal-backdrop" @click.self="forwardModalPayload = null">
      <div class="lark-modal-card" role="dialog" aria-modal="true" style="max-width: 420px">
        <div class="lark-modal-header">
          <h3>选择转发目标会话</h3>
          <ActionButton type="button" @click="forwardModalPayload = null">取消</ActionButton>
        </div>
        <div style="display: flex; flex-direction: column; gap: 6px; margin-top: 10px; max-height: 240px; overflow-y: auto">
          <button
            v-for="conv in conversationList"
            :key="conv.id"
            type="button"
            class="lan-attach-item"
            @click="handleConfirmForwardTo(conv.id)"
          >
            {{ conv.title }}
          </button>
        </div>
      </div>
    </div>

    <!-- 图片大图与标注查看浮层（IN-09） -->
    <div v-if="imageLightbox" class="lark-modal-backdrop" @click.self="imageLightbox = null">
      <div class="lark-modal-card" role="dialog" aria-modal="true" style="max-width: 680px; text-align: center">
        <img :src="imageLightbox.url" :alt="imageLightbox.caption || '大图预览'" style="max-width: 100%; max-height: 65vh; border-radius: 8px" />
        <p v-if="imageLightbox.caption" style="margin: 10px 0 0; font-size: 13px">{{ imageLightbox.caption }}</p>
        <div style="margin-top: 12px">
          <ActionButton type="button" @click="imageLightbox = null">关闭</ActionButton>
        </div>
      </div>
    </div>

    <!-- 多人协作弹窗：建群 / 群管理 / 独立群发 / 局域网广播（LAN-06 ~ LAN-10） -->
    <div v-if="collabModalMode !== 'none'" class="lark-modal-backdrop" @click.self="collabModalMode = 'none'">
      <div class="lark-modal-card" role="dialog" aria-modal="true" style="max-width: 480px">
        <div class="lark-modal-header">
          <h3>
            {{
              collabModalMode === 'create_group'
                ? '新建局域网群聊'
                : collabModalMode === 'manage_group'
                  ? '群聊管理'
                  : collabModalMode === 'mass_send'
                    ? '独立群发（不建群）'
                    : '局域网广播'
            }}
          </h3>
          <ActionButton type="button" @click="collabModalMode = 'none'">关闭</ActionButton>
        </div>
        <div style="display: flex; flex-direction: column; gap: 10px; margin-top: 10px">
          <template v-if="collabModalMode === 'create_group' || collabModalMode === 'manage_group'">
            <input v-model="collabTitleInput" type="text" class="lan-search-input" placeholder="群聊名称（必填）" />
            <input v-model="collabAnnouncementInput" type="text" class="lan-search-input" placeholder="群公告（可选）" />
          </template>
          <template v-if="collabModalMode === 'mass_send' || collabModalMode === 'broadcast'">
            <textarea
              v-model="collabBodyInput"
              rows="3"
              class="lan-composer-textarea"
              :placeholder="collabModalMode === 'broadcast' ? '输入局域网广播通知（仅在线/忙碌同事收取）' : '输入独立群发内容（每人独立私聊，不暴露其他收件人）'"
            />
          </template>
          <div v-if="collabModalMode !== 'broadcast'" style="display: flex; justify-content: space-between; align-items: center; font-size: 12px">
            <span>已选 {{ collabSelectedIds.length }} 位同事（仅在线/忙碌可选）</span>
            <div style="display: flex; gap: 6px">
              <button type="button" class="lan-tool-chip" @click="collabSelectedIds = onlineDeviceList.map((d) => d.deviceId)">全选在线</button>
              <button type="button" class="lan-tool-chip" @click="collabSelectedIds = []">取消全选</button>
            </div>
          </div>
          <div v-else style="font-size: 12px; color: var(--text-secondary)">
            广播将自动发送给全部 {{ onlineDeviceList.length }} 位在线及忙碌同事（离线设备不收取）
          </div>
          <div v-if="collabModalMode !== 'broadcast'" style="max-height: 180px; overflow-y: auto; display: flex; flex-direction: column; gap: 4px">
            <label
              v-for="dev in deviceList"
              :key="dev.deviceId"
              style="display: flex; align-items: center; gap: 8px; font-size: 12.5px; padding: 4px 6px"
            >
              <input
                type="checkbox"
                :disabled="dev.status === 'offline' || dev.blocked"
                :checked="collabSelectedIds.includes(dev.deviceId)"
                @change="toggleCollabSelect(dev.deviceId)"
              />
              <span>{{ dev.remark || dev.displayName }}（{{ dev.ip }} · {{ dev.status === 'offline' ? '离线不可选' : '在线' }}）</span>
            </label>
          </div>
          <div style="display: flex; justify-content: flex-end; gap: 8px; margin-top: 6px">
            <ActionButton v-if="collabModalMode === 'manage_group'" type="button" class="is-danger" @click="handleLeaveActiveGroup">
              退出群聊
            </ActionButton>
            <ActionButton
              type="button"
              class="is-primary"
              :disabled="collabModalMode !== 'broadcast' && collabSelectedIds.length === 0"
              @click="handleSubmitCollabModal"
            >
              确认{{ collabModalMode === 'mass_send' ? `（${collabSelectedIds.length}人）` : '' }}
            </ActionButton>
          </div>
        </div>
      </div>
    </div>
    <!-- 只有已有有效授权时才挂载；发送前不创建聊天文件卡片。 -->
    <FileSendDialog
      v-if="pendingFileSelection"
      :recipient="pendingFileSelection.conversation.title"
      :conversation-id="pendingFileSelection.conversation.id"
      :item-list="pendingFileSelection.itemList"
      @confirm="handleConfirmFiles"
      @cancel="handleCancelFiles"
    />
  </section>
</template>

<style scoped>
.lan-chat-drop-surface { /* 在保持原有正文滚动布局的同时承载绝对定位的覆盖层。 */
  position: relative; /* 拖入提示始终相对正文定位。 */
  display: flex; /* 保留消息滚动区的伸展能力。 */
  flex-direction: column; /* 沿用原聊天区的纵向布局和宽度伸展行为。 */
  flex: 1; /* 占据标题与输入栏之间剩余空间。 */
  min-height: 0; /* 消息较多时滚动正文，不挤走输入栏。 */
  overflow: hidden; /* 防止覆盖层超出正文。 */
}
.lan-chat-drop-overlay { /* 参考图的浅色覆盖与圆角蓝色高亮边界。 */
  position: absolute; /* 不改变正文或滚动位置。 */
  inset: 16px 18px; /* 四周留出截图中的细小空隙。 */
  z-index: 20; /* 覆盖消息卡片但不覆盖原生确认弹窗。 */
  display: flex; /* 插画和说明纵向排列。 */
  flex-direction: column; /* 文案位于插画下方。 */
  align-items: center; /* 在正文横向居中。 */
  justify-content: center; /* 在正文纵向居中。 */
  gap: 14px; /* 插画与提示之间保留留白。 */
  padding: 20px; /* 长收件人名称不会贴住边框。 */
  border: 1px solid var(--border-drop); /* 参考图的浅蓝色细边。 */
  border-radius: 12px; /* 与参考图的放置区域圆角一致。 */
  outline: 3px solid var(--ring-drop); /* 柔和外沿加强放置反馈。 */
  background: var(--bg-drop-overlay); /* 原消息淡化到覆盖层后。 */
  color: var(--text-secondary); /* 深灰提示文字。 */
  text-align: center; /* 长收件人换行后仍居中。 */
  pointer-events: none; /* 不产生新的拖入目标，避免边框闪烁或抢走实际 drop。 */
}
.lan-chat-drop-overlay strong { /* 参考图中加粗的收件人提示。 */
  font-size: 22px; /* 以较大字号强调当前拖放动作。 */
  line-height: 30px; /* 长设备名能够自然换行。 */
}
.lan-chat-drop-art { /* 参考图比例的文件与手势插画。 */
  width: 180px; /* 在聊天正文保持适中的视觉占比。 */
  height: 162px; /* 与 SVG 画布比例一致。 */
  flex-shrink: 0; /* 矮窗口中不挤扁图形。 */
}
.lan-drop-ribbon-blue { /* 蓝色飘带。 */
  fill: var(--brand-primary); /* 与文件发送主题一致。 */
}
.lan-drop-ribbon-green { /* 青绿色飘带。 */
  fill: var(--illustration-accent); /* 使用主题中的插画强调色。 */
}
.lan-drop-paper { /* 插画里的灰色纸张与图片图形。 */
  fill: var(--border-color); /* 纸张在明暗主题均与覆盖层区分。 */
}
.lan-drop-paper-line { /* 文件纸张中的简短内容线。 */
  fill: none; /* 仅绘制线条。 */
  stroke: var(--text-muted); /* 灰色内容线。 */
  stroke-width: 1.5; /* 与插画轻量笔画一致。 */
}
.lan-drop-picture,
.lan-drop-hand { /* 漂浮图片和手势轮廓。 */
  fill: var(--bg-surface); /* 保留干净留白。 */
  stroke: var(--icon-document-fold); /* 与参考图一致的深蓝描边。 */
  stroke-width: 1.5; /* 轻量插画笔画。 */
  stroke-linejoin: round; /* 手指转角保持自然。 */
}
.lan-drop-outline { /* 手指细节和动作提示线。 */
  fill: none; /* 不覆盖纸张或手势底色。 */
  stroke: var(--icon-document-fold); /* 与手势外轮廓一致。 */
  stroke-width: 1.5; /* 统一插画线宽。 */
  stroke-linecap: round; /* 动作线使用圆端点。 */
}
.lan-messages-page {
  display: flex;
  height: 100%;
  width: 100%;
  background-color: var(--bg-page);
  color: var(--text-primary);
  overflow: hidden;
}

.lan-conv-sidebar {
  width: var(--sidebar-width, 284px); /* 使用统一的可拖动宽度。 */
  flex-shrink: 0;
  border-right: 1px solid var(--border-color);
  background-color: var(--bg-sidebar);
  display: flex;
  flex-direction: column;
  height: 100%;
}

.lan-conv-top {
  padding: 14px 12px 10px;
  border-bottom: 1px solid var(--border-color);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.lan-conv-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.lan-conv-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

.lan-local-ip-tag {
  font-size: 11px;
  padding: 2px 6px;
  border-radius: 999px;
  background-color: var(--bg-surface);
  border: 1px solid var(--border-color);
  color: var(--text-secondary);
}

.lan-search-box {
  position: relative;
  display: flex;
  align-items: center;
}

.lan-search-icon {
  position: absolute;
  left: 9px;
  color: var(--text-muted);
  pointer-events: none;
}

.lan-search-input {
  width: 100%;
  padding: 7px 10px 7px 28px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background-color: var(--bg-surface);
  color: var(--text-primary);
  font-size: 12px;
  outline: none;
}

.lan-search-input:focus {
  border-color: var(--brand-primary);
}

.lan-filter-tabs {
  display: flex;
  gap: 4px;
}

.lan-filter-btn {
  padding: 4px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  cursor: pointer;
}

.lan-filter-btn:hover {
  background-color: var(--bg-hover);
  color: var(--text-primary);
}

.lan-filter-btn.is-active {
  background-color: var(--bg-active);
  color: var(--brand-primary);
  font-weight: 600;
}

.lan-conv-scroll {
  flex: 1;
  overflow-y: auto;
  padding: 6px;
}

.lan-history-hits {
  margin-bottom: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--border-color);
}

.lan-hits-label {
  font-size: 11px;
  color: var(--text-muted);
  padding: 4px 8px;
}

.lan-hit-row {
  width: 100%;
  border: none;
  border-radius: 6px;
  padding: 6px 8px;
  background: transparent;
  color: var(--text-primary);
  text-align: left;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.lan-hit-row:hover {
  background-color: var(--bg-hover);
}

.lan-hit-title {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  font-weight: 500;
}

.lan-hit-title small {
  color: var(--text-muted);
  font-weight: 400;
}

.lan-hit-preview {
  font-size: 11.5px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lan-conv-empty {
  padding: 24px 12px;
  text-align: center;
  font-size: 12px;
  color: var(--text-muted);
}

.lan-conv-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 8px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-primary);
  cursor: pointer;
  text-align: left;
}

.lan-conv-row:hover {
  background-color: var(--bg-hover);
}

.lan-conv-row.is-active {
  background-color: var(--bg-active);
}

.lan-conv-avatar {
  position: relative;
  width: 34px;
  height: 34px;
  border-radius: 8px;
  background-color: var(--brand-primary);
  color: var(--text-on-brand);
  font-size: 14px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.lan-conv-unread {
  position: absolute;
  top: -5px;
  right: -5px;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 999px;
  background-color: var(--danger-color);
  color: var(--text-on-brand);
  font-size: 10px;
  line-height: 16px;
  text-align: center;
}

.lan-conv-unread.is-muted {
  min-width: 9px;
  width: 9px;
  height: 9px;
  padding: 0;
  top: -2px;
  right: -2px;
}

.lan-conv-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.lan-conv-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.lan-conv-name {
  font-size: 13px;
  font-weight: 500;
  display: flex;
  align-items: center;
  gap: 4px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lan-conv-pin-icon {
  color: var(--brand-primary);
  flex-shrink: 0;
}

.lan-conv-time {
  font-size: 11px;
  color: var(--text-muted);
  flex-shrink: 0;
}

.lan-conv-sub {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--text-secondary);
}

.lan-draft-tag {
  color: var(--danger-color);
  font-weight: 500;
  flex-shrink: 0;
}

.lan-conv-preview {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lan-conv-mute-icon {
  color: var(--text-muted);
  flex-shrink: 0;
}

.lan-chat-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  height: 100%;
  position: relative;
}

.lan-chat-empty {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
  font-size: 13px;
}

.lan-chat-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 18px;
  border-bottom: 1px solid var(--border-color);
}

.lan-chat-title-group {
  min-width: 0;
}

.lan-chat-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}

.lan-chat-sub {
  font-size: 12px;
  color: var(--text-muted);
}

.lan-chat-header-actions {
  display: flex;
  gap: 6px;
}

.lan-message-scroll {
  flex: 1;
  overflow-y: auto;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  position: relative;
}

.lan-msg-status-tip {
  text-align: center;
  padding: 28px 12px;
  color: var(--text-muted);
  font-size: 12px;
}

.lan-msg-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}

.lan-msg-item.is-self {
  align-items: flex-end;
}

.lan-msg-item.is-recalled {
  align-items: center;
}

.lan-msg-item.is-highlighted .lan-bubble {
  outline: 2px solid var(--brand-primary);
}

.lan-recalled-tip {
  font-size: 12px;
  color: var(--text-muted);
  padding: 4px 10px;
  border-radius: 999px;
  background-color: var(--bg-sidebar);
}

.lan-bubble-wrap {
  max-width: 72%;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.lan-msg-item.is-self .lan-bubble-wrap {
  align-items: flex-end;
}

.lan-msg-meta {
  display: flex;
  gap: 8px;
  font-size: 11px;
  color: var(--text-muted);
}

.lan-waiting-tag {
  color: var(--warning-color);
  font-weight: 500;
}

.lan-delivered-tag { /* 私聊消息收到对端确认回执后展示柔和的已送达标记。 */
  color: var(--text-muted);
  font-weight: 400;
}

.lan-failed-tag { /* 私聊消息遭遇永久拒绝时以红色状态标签提示用户。 */
  color: var(--danger-color, #d93025);
  font-weight: 500;
}

.lan-bubble {
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--border-color);
  background-color: var(--bg-surface);
  color: var(--text-primary);
  font-size: 13.5px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
}

.lan-msg-item.is-self .lan-bubble {
  background-color: var(--bg-active);
  border-color: var(--border-color);
}

.lan-reply-quote {
  margin-bottom: 6px;
  padding: 4px 8px;
  border-left: 3px solid var(--brand-primary);
  background-color: var(--bg-sidebar);
  border-radius: 4px;
  font-size: 12px;
  color: var(--text-secondary);
}

.lan-bubble-badges {
  display: flex;
  gap: 6px;
  margin-top: 6px;
}

.lan-mini-badge {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 999px;
  background-color: var(--bg-sidebar);
  color: var(--text-secondary);
}

.lan-bubble-hover-tools {
  display: flex;
  gap: 4px;
  opacity: 0;
  transition: opacity 120ms ease;
}

.lan-msg-item:hover .lan-bubble-hover-tools {
  opacity: 1;
}

.lan-hover-btn {
  padding: 3px 5px;
  border-radius: 5px;
  border: 1px solid var(--border-color);
  background-color: var(--bg-surface);
  color: var(--text-secondary);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
}

.lan-hover-btn:hover {
  color: var(--brand-primary);
  border-color: var(--brand-primary);
}

.lan-scroll-bottom-btn {
  position: sticky;
  bottom: 8px;
  align-self: flex-end;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 6px 10px;
  border-radius: 999px;
  border: 1px solid var(--border-color);
  background-color: var(--bg-surface);
  color: var(--brand-primary);
  font-size: 12px;
  cursor: pointer;
  box-shadow: var(--shadow-popup);
}

.lan-composer {
  padding: 8px 8px 16px; /* 参考图左右约八像素留白，底部保留呼吸空间。 */
  background-color: var(--bg-page);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.lan-reply-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 10px;
  border-radius: 6px;
  background-color: var(--bg-sidebar);
  font-size: 12px;
  color: var(--text-secondary);
}

.lan-reply-bar-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lan-reply-close {
  border: none;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  display: inline-flex;
}

.lan-composer-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap; /* 极窄窗口中工具自然换行，避免挤没输入内容。 */
  gap: 6px 12px; /* 正常窗口保持截图中的左右单行布局。 */
  min-height: 48px; /* 对齐参考图中的紧凑圆角输入条。 */
  padding: 6px 12px; /* 输入内容与右侧工具使用同一外框。 */
  border: 1px solid var(--border-color); /* 只绘制一个整体输入边框。 */
  border-radius: 8px; /* 采用参考图的轻量圆角。 */
  background: var(--bg-surface); /* 明暗主题下均与输入表面一致。 */
}

.lan-composer-tools { /* 所有已实现的输入操作排列在输入内容右侧。 */
  display: flex;
  align-items: center;
  flex: none; /* 保持图标清晰，不随文本空间被压扁。 */
  margin-left: auto; /* 工具换行后仍靠右，与参考布局一致。 */
  gap: 4px; /* 小图标保持紧凑但可区分的点击间距。 */
}

.lan-attach-wrap {
  position: relative;
}

.lan-attach-popover {
  position: absolute;
  bottom: calc(100% + 6px);
  left: 0;
  min-width: 140px;
  padding: 4px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background-color: var(--bg-surface);
  box-shadow: var(--shadow-popup);
  display: flex;
  flex-direction: column;
  gap: 2px;
  z-index: 20;
}

.lan-attach-item {
  width: 100%;
  padding: 7px 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-primary);
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}

.lan-attach-item:hover {
  background-color: var(--bg-hover);
}

.lan-file-card {
  min-width: 248px;
  max-width: 340px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.lan-file-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
}

.lan-file-card-name { /* 长文件名自动截断，避免撑破气泡宽度。 */
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lan-file-status-pill { /* 文件传输中文状态胶囊徽章。 */
  flex-shrink: 0;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.5;
}

.lan-file-status-pill.is-info {
  background-color: rgba(51, 112, 255, 0.12);
  color: var(--brand-primary);
}

.lan-file-status-pill.is-warning {
  background-color: rgba(245, 158, 11, 0.14);
  color: #b45309;
}

.lan-file-status-pill.is-success {
  background-color: rgba(22, 163, 74, 0.12);
  color: #15803d;
}

.lan-file-status-pill.is-danger {
  background-color: rgba(217, 48, 37, 0.12);
  color: var(--danger-color, #d93025);
}

.lan-file-status-pill.is-muted {
  background-color: var(--bg-sidebar);
  color: var(--text-muted);
}

.lan-file-card-pct {
  color: var(--brand-primary);
  font-weight: 600;
}

.lan-file-card-sub {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11.5px;
  color: var(--text-muted);
}

.lan-file-progress-track { /* 聊天气泡内嵌文件进度条轨道。 */
  height: 5px;
  border-radius: 999px;
  background-color: var(--border-color);
  overflow: hidden;
}

.lan-file-progress-fill { /* 进度条填充层随完成比例平滑过渡。 */
  height: 100%;
  border-radius: 999px;
  background-color: var(--brand-primary);
  transition: width 180ms ease;
}

.lan-file-progress-fill.is-success {
  background-color: #16a34a;
}

.lan-file-progress-fill.is-warning {
  background-color: #f59e0b;
}

.lan-file-card-hint { /* 等待对方接收时的温和引导说明。 */
  font-size: 11px;
  color: var(--text-secondary);
}

.lan-file-card-error { /* 传输失败原因明确红色反馈。 */
  font-size: 11px;
  color: var(--danger-color, #d93025);
}

.lan-file-card-actions {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.lan-tool-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 6px;
  border: 1px solid var(--border-color);
  background-color: var(--bg-surface);
  color: var(--text-secondary);
  font-size: 11.5px;
  cursor: pointer;
}

.lan-tool-chip:hover {
  color: var(--brand-primary);
  border-color: var(--brand-primary);
}

.lan-composer-textarea {
  flex: 1;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background-color: var(--bg-surface);
  color: var(--text-primary);
  font-family: inherit;
  font-size: 13.5px;
  line-height: 1.5;
  resize: none;
  field-sizing: content; /* 随长文本自动增长，高度达到上限后滚动。 */
  max-height: 220px;
  overflow-y: auto;
  outline: none;
}

.lan-composer-textarea:focus {
  border-color: var(--brand-primary);
}

.lan-composer-toolbar > .lan-chat-draft { /* 仅修改聊天输入，不影响群发和广播弹窗复用的 textarea。 */
  flex: 1 1 160px; /* 正常窗口占满工具栏左侧，窄窗口保留可输入空间后自然换行。 */
  min-width: 0; /* 长文本不能把右侧工具推出外框。 */
  min-height: 32px; /* 收起格式栏时与右侧操作按钮垂直居中。 */
  padding: 5px 0; /* 复用外框留白，不绘制第二层输入框。 */
  border: none; /* 整体边框由父级圆角条负责。 */
  border-radius: 0; /* 去掉内层圆角，避免双重边框感。 */
  background: transparent; /* 输入与工具共享同一表面。 */
  line-height: 22px; /* 单行输入与参考图的占位文字高度一致。 */
}
.lan-chat-draft::placeholder {
  color: var(--text-muted); /* 参考图占位使用辅助灰色，避免像已经输入的正文。 */
  opacity: 1; /* 不再叠加浏览器默认透明度，明暗主题保持一致。 */
}
.lan-composer.is-expanded .lan-chat-draft { /* 原长文模式只增高输入，不改变发送逻辑。 */
  min-height: 154px; /* 为七行文本提供实际编辑空间。 */
}
.lan-composer.is-expanded .lan-composer-toolbar {
  align-items: flex-end; /* 长文模式下工具停在输入框右下方。 */
}
.lan-composer-icon-btn { /* 参考图中的无边框线性图标按钮。 */
  display: inline-flex; /* 图标在点击区域内居中。 */
  align-items: center; /* 垂直居中。 */
  justify-content: center; /* 水平居中。 */
  flex: none; /* 不压缩图标热区。 */
  width: 26px; /* 小图标保留足够独立点击区域。 */
  height: 28px; /* 与单行输入高度协调。 */
  padding: 0; /* 不继承浏览器默认按钮内边距。 */
  border: none; /* 截图工具区没有独立按钮边框。 */
  border-radius: 4px; /* 悬停反馈使用轻量圆角。 */
  background: transparent; /* 默认只显示中性图标。 */
  color: var(--text-secondary); /* 复用主题辅助文字色。 */
  cursor: pointer; /* 标示真实可用功能。 */
}
.lan-composer-icon-btn:hover:not(:disabled) {
  background: var(--bg-hover); /* 悬停时只提示当前图标。 */
}
.lan-composer-icon-btn:focus-visible {
  outline: 2px solid var(--brand-primary); /* 键盘操作保留明确焦点。 */
  outline-offset: 1px; /* 焦点轮廓不覆盖图标。 */
}
.lan-composer-format-icon {
  font-size: 17px; /* Aa 与十八像素线性图标保持视觉等高。 */
  letter-spacing: -1px; /* 两个字母按参考图紧凑排列。 */
  line-height: 1; /* 避免字母撑高按钮。 */
}
.lan-send-btn:not(:disabled) {
  color: var(--brand-primary); /* 存在可发送正文时突出实际发送动作。 */
}
.lan-send-btn:disabled {
  color: var(--text-muted); /* 空正文显示截图中的灰色不可发送状态。 */
  opacity: 0.55; /* 与右侧普通工具明确区分。 */
  cursor: default; /* 禁用时不显示可点击手型。 */
}
.lan-send-btn > svg {
  fill: currentColor; /* 发送按钮使用参考图中的实心纸飞机。 */
  stroke-width: 1.2; /* 纸飞机细节保留轻量轮廓。 */
}
.lan-composer-tools > .lan-send-mode-btn {
  width: 22px; /* 末尾箭头比普通工具窄。 */
  border-left: 1px solid var(--border-color); /* 参考图中的发送与方式切换分隔线。 */
  border-radius: 0; /* 分隔线保持笔直。 */
  color: var(--text-muted); /* 次要切换入口弱化显示。 */
}
.lan-composer-tools .lan-attach-popover {
  left: auto; /* 保留原附件菜单从工具右侧向左展开的布局。 */
  right: 0; /* 附件菜单继续贴近自己的来源按钮。 */
}

.lan-inchat-search-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--border-color);
  background-color: var(--bg-sidebar);
}

.lan-format-bar {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}

/* 格式模式：正文占据上方整行，底部左侧格式工具与右侧发送工具共用同一圆角外框。 */
.lan-composer-toolbar.has-format {
  padding: 10px 12px 12px; /* 对齐截图中正文、工具与边框的留白。 */
  gap: 8px 12px; /* 正文与工具栏相隔 8 像素，两组工具间保留 12 像素。 */
  border-radius: 10px; /* 与截图的轻量圆角一致。 */
}
.lan-composer-toolbar.has-format > .lan-chat-draft {
  flex: 1 0 100%; /* 强制正文独占第一行，避免文字与格式按钮混排。 */
  padding: 0; /* 编辑内容自身负责内边距，避免两层叠加。 */
}
.lan-composer-toolbar:focus-within {
  border-color: var(--text-muted); /* 聚焦后边框轻微加深，保持截图中的中性外观。 */
}
.lan-composer-toolbar:not(.has-format) :deep(.lan-rich-input) {
  min-height: 28px; /* Aa 收起时恢复紧凑编辑高度。 */
  padding: 3px 0; /* 与右侧工具保持同一行的垂直节奏。 */
}
.lan-composer.is-expanded :deep(.lan-rich-input) {
  min-height: 154px; /* 展开长文时至少提供七行正文编辑空间。 */
}
.lan-composer-toolbar.has-format .lan-composer-icon-btn {
  width: 30px; /* 格式模式中增大点击热区，保持线性图标清晰。 */
  height: 30px; /* 各按钮以 30 像素正方形对齐。 */
  border-radius: 6px; /* 选中态蓝色背景使用截图中的圆角。 */
}
.lan-composer-icon-btn.is-active {
  color: var(--brand-primary); /* 当前文字样式与 Aa 开关显示蓝色。 */
  background: var(--bg-active); /* 浅蓝底表示格式已开启，与普通悬停区分。 */
}
.lan-composer-icon-btn:disabled {
  color: var(--text-muted); /* 代码块里不可用的普通样式弱化显示。 */
  opacity: 0.5; /* 禁用状态依然保留图标位置与辨识度。 */
  cursor: default; /* 禁用按钮不显示可操作指针。 */
}
.lan-composer-toolbar.has-content .lan-send-btn,
.lan-composer-toolbar.has-content .lan-send-mode-btn {
  background: var(--bg-active); /* 有正文时发送和下拉箭头组成同一浅蓝按钮组。 */
  color: var(--brand-primary); /* 两个操作共用品牌蓝，发送入口更容易辨认。 */
}
.lan-composer-toolbar.has-content .lan-send-btn {
  border-radius: 6px 0 0 6px; /* 左侧按钮只保留外侧圆角。 */
}
.lan-composer-toolbar.has-content .lan-send-mode-btn {
  margin-left: -4px; /* 抵消工具栏间距，让两个按钮连接。 */
  border-radius: 0 6px 6px 0; /* 下拉箭头只保留右侧圆角。 */
  width: 24px; /* 箭头热区窄于发送图标，维持截图中的比例。 */
}
.lan-composer-hint {
  text-align: right; /* 换行提示位于外框右下角。 */
  color: var(--text-muted); /* 辅助说明不抢正文与工具焦点。 */
  font-size: 11px; /* 比正文小一级，避免增加输入框视觉负担。 */
  line-height: 16px; /* 控制提示总高度，保留聊天记录可视空间。 */
}
.lan-bubble-text :deep(.lan-rich-message p) {
  margin: 0; /* 聊天段落依靠真实换行，不叠加浏览器默认段间距。 */
}
.lan-bubble-text :deep(.lan-rich-message ul),
.lan-bubble-text :deep(.lan-rich-message ol) {
  margin: 2px 0; /* 项目列表与上下文保留轻量间隔。 */
  padding-left: 24px; /* 为列表项目符号和序号预留空间。 */
}
.lan-bubble-text :deep(.lan-rich-message blockquote) {
  margin: 4px 0; /* 引用在聊天气泡内保持紧凑。 */
  padding-left: 10px; /* 正文与引用竖线相隔 10 像素。 */
  border-left: 3px solid var(--text-muted); /* 使用主题颜色区分引用内容。 */
}
.lan-bubble-text :deep(.lan-message-codeblock) {
  margin: 6px 0; /* 独立代码块上下保留 6 像素空隙。 */
  padding: 10px 12px; /* 代码内容与卡片边缘保持可读间距。 */
  border-radius: 8px; /* 与输入区代码卡片的圆角保持一致。 */
  background: var(--bg-code); /* 通过独立背景区分字面代码。 */
  white-space: pre-wrap; /* 代码换行和缩进保持原样，长行在气泡内折行。 */
  overflow-wrap: anywhere; /* 长代码标识符不撑开消息列。 */
}
.lan-bubble-text :deep(.lan-rich-message a) {
  color: var(--brand-primary); /* 链接正文使用主题强调色。 */
  text-decoration: underline; /* 使用下划线提供额外链接提示。 */
}

.lan-img-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.lan-msg-thumb {
  max-width: 220px;
  max-height: 160px;
  border-radius: 8px;
  cursor: pointer;
  object-fit: cover;
}

.lan-inline-code {
  padding: 1px 4px;
  border-radius: 4px;
  background-color: var(--bg-code);
  font-family: monospace;
  font-size: 12px;
}

@keyframes lan-nudge-shake {
  0%, 100% {
    transform: translateX(0);
  }
  25% {
    transform: translateX(-6px);
  }
  75% {
    transform: translateX(6px);
  }
}

.lan-chat-main.is-nudging {
  animation: lan-nudge-shake 120ms ease-in-out 3;
}
</style>
