<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'; // 引入 Vue 组合式 API 与异步组件工具。
import { Database } from 'lucide-vue-next'; // 引入加载与连接异常屏图标。
import ActionButton from '@/components/common/ActionButton.vue'; // 引入公共操作按钮组件。
// 六个业务模块共享二级栏分隔条。
import SidebarResize from '@/components/layout/SidebarResize.vue';
import AppRail from '@/components/layout/AppRail.vue'; // 引入最左侧一级应用导航栏。
import Sidebar from '@/components/documents/sidebar/Sidebar.vue'; // 引入知识库多层级目录侧边栏。
import DocumentWorkspace from '@/components/documents/editor/DocumentWorkspace.vue'; // 引入文档编辑主工作区组件。
import DocumentHome from '@/components/documents/home/DocumentHome.vue'; // 引入飞书风格云文档主页组件。
import DocumentImport from '@/components/documents/modals/DocumentImport.vue'; // 手动选择文件的导入确认，保留原解析与目标设置。
import DocumentDropZone from '@/components/documents/DocumentDropZone.vue'; // 只在云文档主页和编辑区绑定拖放事件。
import DocumentUploadPanel from '@/components/documents/DocumentUploadPanel.vue'; // 拖入自动上传的后台任务列表。
import TasksWorkspace from '@/components/tasks/TasksWorkspace.vue'; // 引入任务主工作区组件。
import ReminderToast from '@/components/tasks/modals/ReminderToast.vue'; // 引入右下角站内任务提醒浮窗。
import type { AppModuleKey, WorkspaceView } from '@/types/document'; // 引入一级应用模块与主工作区视图联合类型。
import type {
  BroadcastReqParams,
  CreateLanGroupReqParams,
  CreateLanShareReqParams,
  LanDevice,
  LanFileShare,
  LanCollabAction, // 一级栏请求的现有消息协作动作。
  LanMessage,
  LanMessageSearchHit,
  MassSendReqParams,
  SendLanMessageReqParams,
  UpdateLanGroupReqParams,
} from '@/types/lan'; // 引入局域网协作共享类型。
import { createTaskApi } from '@/api/taskApi'; // 消息转任务复用现有任务创建接口（E2E-01）。
import { buildDocumentHtmlFromMessages } from '@/features/lan/messageFormatting'; // 聊天沉淀文档保序生成 HTML（E2E-02）。
import {
  createLanGroupApi,
  createLanShareApi,
  downloadLanShareApi,
  fetchLanSharesApi,
  leaveLanGroupApi,
  revokeLanShareApi,
  sendConversationMessageApi,
  sendLanBroadcastApi,
  sendMassDirectApi,
  updateLanGroupApi,
} from '@/api/lanApi'; // 引入阶段 E/F 局域网协作 API。
import { createDocumentApi, fetchTrashApi } from '@/api/documentApi'; // 引入新建文档与回收站查询接口。
import { resolveDocRefTarget, type ParsedDocRef } from '@/features/documents/docRef'; // 引入内部引用解析工具。
import { useDocuments } from '@/features/documents/useDocuments'; // 引入文档会话与保存队列 Hook。
import { useOpenedDocs } from '@/features/documents/useOpenedDocs'; // 引入已打开历史栏与最近浏览 Hook。
import { useDocumentActions } from '@/features/documents/useDocumentActions'; // 引入文档领域业务动作 Hook。
import { useDocumentImport } from '@/features/documents/useDocumentImport'; // 引入全局文档导入 Hook。
import { useDocumentExport, type DocumentExportFormat } from '@/features/documents/useDocumentExport'; // 引入 K11-K14 文档导出与下载编排 Hook。
import { htmlToMarkdown } from '@/features/documents/editor/markdown'; // 引入 Markdown 转换函数供「下载为 Markdown」复用。
import DocumentExportPanel from '@/components/documents/DocumentExportPanel.vue'; // 引入导出进度条、下载确认与任务面板。
import { useHistory } from '@/features/documents/history/useHistory'; // 引入历史版本管理 Hook。
import { useTrash } from '@/features/documents/trash/useTrash'; // 引入回收站管理 Hook。
import { useBackup } from '@/features/storage/useBackup'; // 引入本地备份与图库清理 Hook。
import { useTasks } from '@/features/tasks/useTasks'; // 引入任务与提醒状态 Hook。
import { useLanWorkbench } from '@/features/lan/useLanWorkbench'; // 引入局域网身份、设置与设备通讯录 Hook。
import { useLanMessages } from '@/features/lan/useLanMessages'; // 引入局域网私聊会话与消息管理 Hook。
import { useLanTransfers } from '@/features/lan/useLanTransfers'; // 引入局域网文件直传队列管理 Hook。
import { TaskReminderScheduler } from '@/features/tasks/taskReminder'; // 引入工作区级任务提醒调度器。
import { loadReadingPreference, loadTheme, saveActiveDocId, saveReadingPreference, saveTheme } from '@/utils/preferences/storage'; // 引入界面偏好持久化工具。
import { isImeKey } from '@/utils/ui/keyboard'; // 引入输入法按键识别工具。
import { showMessage } from '@/utils/ui/message'; // 引入轻量消息提示胶囊。

// 窄屏宽度阈值断点（单位：像素）。
const NARROW_VIEWPORT_MEDIA_QUERY = '(max-width: 1024px)'; // 两侧面板同时占位会挤压正文的视口断点。

// 一级应用栏初始自动收窄宽度阈值（单位：像素）。
const RAIL_COMPACT_INIT_WIDTH = 1025; // 与1024px窗口自动折叠断点保持一致。
const RAIL_WIDTH_STORAGE_KEY = 'lark_lite_rail_width_v1'; // 本地存储一级应用栏宽度的键名。
const SIDEBAR_WIDTH_STORAGE_KEY = 'lark_lite_sidebar_width_v1'; // 本地存储二级目录侧栏宽度的键名。
const RAIL_MIN_WIDTH = 160; // 展开栏最小逻辑宽度，避免头像和导航内容被挤成狭窄一列。
const RAIL_MAX_WIDTH = 280; // 一级应用栏最大宽度（像素）。
const RAIL_COMPACT_DRAG_THRESHOLD = 148; // 拖窄至此逻辑宽度后吸附到 68px，和展开阈值错开以防临界抖动。
const SIDEBAR_MIN_WIDTH = 196; // 二级目录侧栏最小宽度（像素）。
const SIDEBAR_MAX_WIDTH = 480; // 二级目录侧栏最大宽度（像素）。

// 任务截止时刻自动刷新周期（单位：毫秒）。
const TASK_CLOCK_INTERVAL_MS = 30_000; // 每 30 秒推进时间基准。

// 切换文档后等待编辑器渲染完成再定位章节的延迟（单位：毫秒）。
const HEADING_LOCATE_DELAY_MS = 100; // 留出编辑器挂载与渲染时间。

// 搜索命中切换文档后等待正文同步再高亮关键词的延迟（单位：毫秒）。
const SEARCH_LOCATE_DELAY_MS = 80; // 确保 setContent 完成后定位。

// 低频侧栏、页面与业务弹窗均按需异步加载，降低首屏脚本体积。
const TaskSidebar = defineAsyncComponent(() => import('@/components/tasks/TaskSidebar.vue')); // 首次切入任务模块时加载任务侧栏。
const ReminderCenterModal = defineAsyncComponent(() => import('@/components/tasks/modals/ReminderCenterModal.vue')); // 首次打开提醒中心时加载。
const TrashPage = defineAsyncComponent(() => import('@/components/documents/trash/TrashPage.vue')); // 首次打开回收站时加载。
const HistoryViewer = defineAsyncComponent(() => import('@/components/documents/history/HistoryViewer.vue')); // 首次打开历史记录时加载。
const GlobalSearchModal = defineAsyncComponent(() => import('@/components/layout/GlobalSearch.vue')); // 首次打开跨模块搜索时加载。
import type { GlobalSearchResult } from '@/types/globalSearch'; // 搜索结果定位契约。
const DocRefModal = defineAsyncComponent(() => import('@/components/documents/modals/DocRefModal.vue')); // 首次插入内部引用时加载。
const BackupModal = defineAsyncComponent(() => import('@/components/documents/modals/BackupModal.vue')); // 首次打开备份管理时加载。
const ConflictModal = defineAsyncComponent(() => import('@/components/documents/modals/ConflictModal.vue')); // 发生多窗口冲突时按需加载。
const DraftRecoveryModal = defineAsyncComponent(() => import('@/components/documents/modals/DraftRecoveryModal.vue')); // 检测到未提交草稿时按需加载。
const PdfPreviewModal = defineAsyncComponent(() => import('@/components/documents/PdfPreviewModal.vue')); // K07 PDF 分页预览按需加载。
const SettingsWorkspace = defineAsyncComponent(() => import('@/components/settings/SettingsWorkspace.vue')); // 首次进入设置模块时按需加载。
const ContactsWorkspace = defineAsyncComponent(() => import('@/components/contacts/ContactsWorkspace.vue')); // 首次进入通讯录模块时按需加载。
const MessagesWorkspace = defineAsyncComponent(() => import('@/components/messages/MessagesWorkspace.vue')); // 首次进入消息模块时按需加载。
const FilesWorkspace = defineAsyncComponent(() => import('@/components/files/FilesWorkspace.vue')); // 首次进入文件中心模块时按需加载。

// -------------------- 跨模块工作区基础状态 --------------------

// 文档会话与按文档隔离的串行保存队列（整个应用生命周期唯一实例）。
const workspace = useDocuments(); // 初始化文档会话核心状态。
const { documents, activeDocId, draftCandidates, loadedContentIds, syncServerVersions, saveManager } = workspace; // 解构工作区共享状态。

// 局域网工作台身份、设置与设备发现状态。
const lanWorkbench = useLanWorkbench(); // 初始化局域网工作台管理器。
const {
  lanSettings, // 本机局域网配置。
  interfaceList: lanInterfaceList, // 本机实时网卡列表。
  diagnostics: lanDiagnostics, // 网络诊断摘要。
  deviceList: lanDeviceList, // 通讯录设备列表。
  settingsSaving: lanSettingsSaving, // 设置保存加载态。
  scanLoading: lanScanLoading, // 扫描加载态。
  activeLocalIp: lanActiveLocalIp, // 当前生效本机 IP。
  initLanWorkbench, // 首屏初始化方法。
  saveLanSettings, // 保存配置方法。
  refreshDiagnostics: refreshLanDiagnostics, // 刷新诊断方法。
  scanDevices: scanLanDevices, // 主动扫描方法。
  addManualDevice: addManualLanDevice, // 手动添加设备方法。
  updateDeviceMeta: updateLanDeviceMeta, // 维护本地联系人资料方法。
} = lanWorkbench;

/** 手动添加跨网段设备并在成功后回调通知通讯录打开名片（LAN-04）。 */
async function handleAddManualLanDevice(
  params: { ip: string; port?: number; displayName?: string }, // 目标地址参数。
  onCreated: (device: LanDevice) => void, // 创建成功回调。
): Promise<void> {
  const created = await addManualLanDevice(params); // 执行校验与入库。
  if (created) { // 成功创建后通知打开名片。
    onCreated(created); // 派发给通讯录组件选中。
  }
}

// 局域网消息与会话状态管理器（阶段 C）。
const lanMessages = useLanMessages(); // 初始化会话与消息管理 Hook。
const nudgeMessageId = ref(''); // 已定位且待播放一次动画的实时震动编号，组件播放后立即消费。
const pendingCollabAction = ref<LanCollabAction | null>(null); // 消息组件尚未挂载时保留一级栏操作，打开后立即消费。

/** action 为加号菜单选择；先经过原有编辑器离开保护切到消息页，再交给消息组件打开原弹窗。 */
async function handleOpenRailCollab(action: LanCollabAction): Promise<void> {
  await handleSwitchAppModule('messages'); // 保存失败或冲突时沿用原导航阻断。
  if (activeView.value === 'messages') { // 只有导航成功才发出业务请求。
    pendingCollabAction.value = action; // 异步组件挂载后也能消费，不依赖固定延迟。
  }
}

/** action 为消息组件已打开的操作；只清除对应请求，不覆盖更新的菜单选择。 */
function handleRailCollabHandled(action: LanCollabAction): void {
  if (pendingCollabAction.value === action) { // 确认消费的是当前请求。
    pendingCollabAction.value = null; // 防止返回消息页时再次打开旧弹窗。
  }
}
let latestNudgeMessageId = ''; // 最新实时提醒的处理令牌，隔离切页和网络请求期间的旧响应。
let stopReceivedNudge: (() => void) | undefined; // 工作区拥有的桌面震动订阅，卸载时解绑。

/** payload 为桌面宿主收到的新震动目标；唤起后的页面定位与动画交给工作区，失败提示且不丢弃未保存文档。 */
async function handleReceivedNudge(payload: DesktopNudgePayload): Promise<void> {
  if (lanSettings.value?.allowWindowNudge === false) { // 再次尊重当前已加载的接收偏好。
    return; // 已禁用时不跳转或播放动画。
  }
  latestNudgeMessageId = payload.messageId; // 新提醒覆盖旧的在途定位，最终展示最近收件会话。
  try { // 复用普通模块切换和消息读取，保持现有保存边界。
    await handleSwitchAppModule('messages'); // 文档保存失败时原方法会阻止离开，避免为提醒丢失编辑。
    if (latestNudgeMessageId !== payload.messageId) { // 等待保存期间可能收到更晚的提醒。
      return; // 过期处理不得定位到旧发送人。
    }
    if (activeView.value !== 'messages') { // 保存或冲突尚未解决，不能强制覆盖视图。
      showMessage('收到震动提醒，请先处理文档保存问题后打开消息', 'info'); // 窗口已唤起，明确说明不能自动切页的原因。
      return; // 保留当前文档与草稿。
    }
    await lanMessages.refreshConversations(); // 接收方可能首次与该设备聊天，先同步刚创建的会话。
    if (latestNudgeMessageId !== payload.messageId) { // 会话刷新期间有新目标则停止旧定位。
      return; // 不干扰最新提醒。
    }
    await lanMessages.selectConversation(payload.conversationId, payload.messageId); // 打开对应发送人并滚动高亮该条震动消息。
    if (latestNudgeMessageId === payload.messageId && lanMessages.activeConversationId.value === payload.conversationId) { // 仅当前仍有效的目标允许播放。
      nudgeMessageId.value = payload.messageId; // 即使消息组件尚未异步挂载，也能在挂载后消费这一次提醒。
    }
  } catch { // 宿主事件回调不能产生未处理的 Promise 拒绝。
    showMessage('收到震动提醒，但自动定位失败，请打开消息查看', 'error'); // 提供可操作的失败提示。
  }
}

/** id 为组件已经处理的震动编号；无返回值，只消费相同目标，避免页面再次挂载重播历史。 */
function handleNudgeHandled(id: string): void {
  if (nudgeMessageId.value === id) { // 旧组件的完成回调不能清除新的提醒。
    nudgeMessageId.value = ''; // 播放请求是一次性的，不随页面切换保留。
  }
}

// 局域网文件直传队列管理器（阶段 D，与聊天文件卡片共用同一 transferId）。
const lanTransfers = useLanTransfers((conversationId) => { // 发起新文件传输后同步刷新会话列表与当前聊天流。
  void lanMessages.refreshConversations(); // 更新会话文件标记与摘要。
  if (lanMessages.activeConversationId.value === conversationId) { // 若正查看目标会话则刷新文件卡片。
    void lanMessages.selectConversation(conversationId); // 拉取新文件消息。
  }
});

// 局域网文件共享列表与按发布者过滤状态（阶段 E：FILE-09 / FILE-10 / E2E-05）。
const lanShareList = ref<LanFileShare[]>([]); // 有效共享列表。
const lanShareOwnerFilter = ref(''); // 从通讯录跳转查看他人共享时的过滤设备 ID。

/** 刷新局域网有效共享列表。 */
async function refreshLanShares(): Promise<void> {
  try {
    lanShareList.value = await fetchLanSharesApi();
  } catch (err) {
    console.error('刷新共享列表失败:', err);
  }
}

/** 从通讯录名片跳转到查看该联系人的局域网共享（E2E-05）。 */
async function handleViewDeviceShares(device: LanDevice): Promise<void> {
  lanShareOwnerFilter.value = device.deviceId;
  await handleSwitchAppModule('files');
  await refreshLanShares();
}

/** 创建局域网群聊（LAN-07）。 */
async function handleCreateLanGroup(params: CreateLanGroupReqParams): Promise<void> {
  try {
    const created = await createLanGroupApi(params);
    await lanMessages.refreshConversations();
    await lanMessages.selectConversation(created.id);
    showMessage(`已创建群聊「${created.title}」`, 'success');
  } catch (err) {
    showMessage(err instanceof Error ? err.message : '建群失败', 'error');
  }
}

/** 更新群聊设置（LAN-08）。 */
async function handleUpdateLanGroup(groupId: string, patch: UpdateLanGroupReqParams): Promise<void> {
  try {
    await updateLanGroupApi(groupId, patch);
    await lanMessages.refreshConversations();
    showMessage('群聊设置已更新', 'success');
  } catch (err) {
    showMessage(err instanceof Error ? err.message : '更新群设置失败', 'error');
  }
}

/** 退出群聊（LAN-08）。 */
async function handleLeaveLanGroup(groupId: string): Promise<void> {
  try {
    await leaveLanGroupApi(groupId);
    await lanMessages.refreshConversations();
    showMessage('已退出群聊', 'info');
  } catch (err) {
    showMessage(err instanceof Error ? err.message : '退出群聊失败', 'error');
  }
}

/** 逐人独立群发（LAN-09）。 */
async function handleMassSend(params: MassSendReqParams): Promise<void> {
  try {
    const res = await sendMassDirectApi(params);
    await lanMessages.refreshConversations();
    showMessage(`已独立群发给 ${res.sentCount} 位同事`, 'success');
  } catch (err) {
    showMessage(err instanceof Error ? err.message : '独立群发失败', 'error');
  }
}

/** 局域网广播（LAN-10）。 */
async function handleLanBroadcast(params: BroadcastReqParams): Promise<void> {
  try {
    const res = await sendLanBroadcastApi(params);
    await lanMessages.refreshConversations();
    showMessage(`已向 ${res.sentCount} 位在线同事发送广播`, 'success');
  } catch (err) {
    showMessage(err instanceof Error ? err.message : '发送广播失败', 'error');
  }
}

/** params 为桌面授权及范围、有效期；返回发布是否成功，失败提示并保留表单选择，成功刷新共享列表。 */
async function handleCreateLanShare(params: CreateLanShareReqParams): Promise<boolean> {
  try { // 仅成功响应才允许组件释放本次授权。
    await createLanShareApi(params); // 服务端根据授权绑定真实源，不信任页面名称或大小。
    await refreshLanShares(); // 更新文件中心共享列表。
    showMessage('已发布局域网共享', 'success'); // 展示持久化结果。
    return true; // 通知表单清空本次选择。
  } catch (err) { // err 为发布接口异常，保留用户选择以便重试。
    showMessage(err instanceof Error ? err.message : '发布共享失败', 'error'); // 使用统一提示。
    return false; // 不清空授权摘要。
  }
}

/** 撤销共享（FILE-09）。 */
async function handleRevokeLanShare(shareId: string): Promise<void> {
  try {
    await revokeLanShareApi(shareId);
    await refreshLanShares();
    showMessage('已撤销共享', 'info');
  } catch (err) {
    showMessage(err instanceof Error ? err.message : '撤销共享失败', 'error');
  }
}

/** 下载共享并在文件中心与私聊同步生成接收任务（FILE-10 / E2E-05）。 */
async function handleDownloadLanShare(shareId: string): Promise<void> {
  try {
    await downloadLanShareApi(shareId);
    await lanTransfers.refreshTransfers();
    await lanMessages.refreshConversations();
    showMessage('已加入文件接收队列并同步私聊文件卡', 'success');
  } catch (err) {
    showMessage(err instanceof Error ? err.message : '下载共享失败', 'error');
  }
}

/** 右键消息转为任务，并在会话中同步插入可联动完成状态的任务卡（E2E-01）。 */
async function handleCreateTaskFromMessage(msg: LanMessage): Promise<void> {
  const defaultListId = taskLists.value.find((l) => l.isDefault)?.id ?? taskLists.value[0]?.id; // 归入默认清单。
  if (!defaultListId) {
    showMessage('当前暂无可用任务清单', 'error');
    return;
  }
  try {
    const title = (msg.content || '来自聊天的待办').trim().slice(0, 80); // 截取合法任务标题。
    const created = await createTaskApi({
      title,
      description: `来源消息（${msg.senderName}）：${msg.content}`,
      assignee: lanSettings.value?.displayName || '我',
      listId: defaultListId,
      isAllDay: false,
      reminderPreset: 'none',
    });
    await refreshTasksData(); // 刷新任务列表。
    await lanMessages.sendMessage({
      kind: 'task_card',
      content: created.title,
      meta: { taskId: created.id, taskTitle: created.title, taskCompleted: false },
    });
    showMessage('已创建任务并同步发送任务卡', 'success');
  } catch (err) {
    showMessage(err instanceof Error ? err.message : '消息转任务失败', 'error');
  }
}

/** 多选聊天消息保序沉淀为一篇新云文档并打开编辑（E2E-02）。 */
async function handleSaveMessagesToDocument(messages: LanMessage[]): Promise<void> {
  try {
    const title = `聊天摘录_${new Date().toISOString().slice(0, 10)}`;
    const html = buildDocumentHtmlFromMessages(messages);
    await handleCreateFromTemplate({ title, content: html });
    showMessage('已将选中消息沉淀为云文档', 'success');
  } catch (err) {
    showMessage(err instanceof Error ? err.message : '保存到云文档失败', 'error');
  }
}

/** 将文档副本卡另存为独立新文档，修改副本不影响原文（E2E-03）。 */
async function handleSaveSharedDocCopy(payload: { title: string; content: string }): Promise<void> {
  await handleCreateFromTemplate({
    title: `${payload.title}（分享副本）`,
    content: payload.content,
  });
  showMessage('已保存为独立文档副本', 'success');
}

/** 单条或合并转发消息到目标会话（MSG-08 / MSG-09）。 */
async function handleForwardToConversation(targetConvId: string, params: SendLanMessageReqParams): Promise<void> {
  try {
    await sendConversationMessageApi(targetConvId, params);
    await lanMessages.refreshConversations();
    showMessage('已写入目标会话，跨设备送达以回执为准', 'info'); // 本机保存不能证明对端收到。
  } catch (err) {
    showMessage(err instanceof Error ? err.message : '转发失败', 'error');
  }
}

/** 从聊天任务卡点击跳转至任务模块定位任务（E2E-01）。 */
async function handleOpenTaskFromCard(taskId: string): Promise<void> {
  await handleOpenReminderTask(taskId);
}

/** 从通讯录名片点击「发消息」跳转到与该同事的私聊会话（LAN-02 / MSG-04）。 */
async function handleStartChatWithDevice(device: LanDevice): Promise<void> {
  await handleSwitchAppModule('messages'); // 切入消息模块。
  if (activeView.value !== 'messages') { // 切页被文档保存失败拦截时中止。
    return; // 留在原页。
  }
  await lanMessages.openDmWithDevice(device.deviceId); // 打开或恢复私聊会话。
}

/** 点击名片时立即打开文件选择器。device 为目标联系人，取消无副作用，确认后仅向对应私聊发文件。 */
async function chooseContactFiles(device: LanDevice): Promise<void> {
  const desktop = window.larkDesktop; // 桌面受限文件能力。
  if (!desktop) { // 不再使用浏览器上传。
    showMessage('请使用桌面客户端发送文件', 'info'); // 告知入口限制。
    return; // 不创建会话和任务。
  }
  try {
    const items = await desktop.chooseFilesForSend(); // 保留本次联系人点击目标。
    if (!items.length) { // 取消不创建私聊。
      return; // 无副作用结束。
    }
    await handleStartChatWithDevice(device); // 复用私聊定位。
    const conversation = lanMessages.activeConversation.value; // 实际打开的会话。
    if (activeView.value !== 'messages' || conversation?.peerDeviceId !== device.deviceId) { // 切页失败或目标变化不误发。
      await desktop.releaseSources(items.map((item) => item.sourceToken)); // item 为未使用授权。
      return; // 保持当前页面。
    }
    await lanTransfers.sendAuthorizedItems(conversation, items); // 统一确认收件人、名称和总长。
  } catch {
    showMessage('选择或授权文件失败，请重试', 'error'); // 不透传本机路径。
  }
}

/** 供消息工作区调用的历史消息防抖检索回调（MSG-05）。 */
async function handleSearchLanHistory(
  query: string, // 搜索关键词。
  cb: (hits: LanMessageSearchHit[]) => void, // 命中结果回调。
): Promise<void> {
  const hits = await lanMessages.searchMessages({ query }); // 调用后端检索。
  cb(hits); // 返回给消息侧栏渲染。
}

// 首屏连接本地 SQLite 服务的加载态。
const initialLoading = ref(true); // 初始化为加载中。

// 首屏连接失败时的提示信息。
const loadError = ref<string | null>(null); // 连接正常时为空。

// 主工作区当前激活的一级视图模式（云文档主页 / 文档编辑 / 回收站 / 任务）。
const activeView = ref<WorkspaceView>('home'); // 默认进入飞书风格云文档主页。

// 侧栏中最近点击的文件夹编号，用作下一次导入的默认目标目录。
const selectedFolderId = ref<string | null>(null); // 打开文档或切换模块后清空。

// 全局浅色/暗黑主题状态。
const theme = ref<'light' | 'dark'>(loadTheme()); // 读取持久化的主题偏好。

// 一级应用导航栏是否处于紧凑窄栏状态。
const railCompact = ref(typeof window !== 'undefined' ? window.innerWidth < RAIL_COMPACT_INIT_WIDTH : false); // 根据首屏宽度确定默认形态。

/** 从 localStorage 读取并钳制侧栏宽度，读取失败时回退默认值。 */
function loadSavedPaneWidth(storageKey: string, fallback: number, min: number, max: number): number {
  try { // 防御禁用存储或非法数值。
    const raw = Number(localStorage.getItem(storageKey)); // 读取历史宽度。
    if (Number.isFinite(raw) && raw >= min && raw <= max) { // 仅接受合理范围内的数值。
      return Math.round(raw); // 取整避免亚像素模糊。
    }
  } catch { // 忽略本地存储异常。
    return fallback; // 回退默认宽度。
  }
  return fallback; // 默认宽度。
}

// 一级应用栏宽度与二级目录侧栏宽度（单位：像素，支持拖拽调宽与刷新记忆）。
const railWidth = ref(loadSavedPaneWidth(RAIL_WIDTH_STORAGE_KEY, 176, RAIL_MIN_WIDTH, RAIL_MAX_WIDTH)); // 首次使用原型的176px展开宽度。
const sidebarWidth = ref(loadSavedPaneWidth(SIDEBAR_WIDTH_STORAGE_KEY, 284, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH)); // 六个模块共用的二级侧栏宽度。
const resizingPane = ref<'rail' | 'sidebar' | null>(null); // 当前正在拖动的边界标识，用于高亮蓝线。
// 将拖动状态共享给所有分隔条，高亮随鼠标释放自动结束。
provide('resizingPane', resizingPane);
// event 为分隔条按下事件，启动二级栏拖动并由原有松手逻辑保存宽度，无返回值。
provide('startSidebarResize', (event: MouseEvent) => {
  handleStartPaneResize('sidebar', event); // 复用现有边界计算和监听清理。
});
let resizeStartX = 0; // 拖动按下时的鼠标横坐标（像素）。
let resizeStartWidth = 0; // 拖动按下时的目标栏初始宽度（像素）。

/** 派发给根壳层的动态 CSS 变量，驱动一级应用栏与二级侧栏实时调宽。 */
const workspaceLayoutStyle = computed(() => {
  return { // 通过 CSS 变量无闪烁同步两栏宽度。
    '--rail-width': `${railWidth.value}px`, // 一级应用栏宽度变量。
    '--sidebar-width': `${sidebarWidth.value}px`, // 二级侧栏宽度变量。
  };
});

/** 拖动过程中实时更新目标菜单栏宽度，event 为鼠标移动事件，无返回值。 */
function handlePaneResizeMove(event: MouseEvent): void {
  const target = resizingPane.value; // 读取当前拖动目标。
  if (!target) { // 非拖动状态直接返回。
    return; // 防御空调用。
  }
  const deltaX = event.clientX - resizeStartX; // 计算水平拖动位移。
  const nextWidth = resizeStartWidth + deltaX; // 推算目标宽度。
  if (target === 'rail') { // 调节最左侧一级应用栏。
    if (!railCompact.value && nextWidth < RAIL_COMPACT_DRAG_THRESHOLD) { // 展开时低于收起阈值才切入窄栏。
      railCompact.value = true; // 切换窄栏。
    } else if (nextWidth >= RAIL_MIN_WIDTH) { // 收起后必须拖到展开最小宽度才展开，避免阈值附近反复切换。
      railCompact.value = false; // 恢复宽栏。
      railWidth.value = Math.min(RAIL_MAX_WIDTH, Math.max(RAIL_MIN_WIDTH, Math.round(nextWidth))); // 钳制有效范围。
    } else if (!railCompact.value) { // 已展开且鼠标位于吸附缓冲区时保持最小可读宽度。
      railWidth.value = RAIL_MIN_WIDTH; // 先守住最小宽度，继续向左才收起。
    }
    return; // 结束本次更新。
  }
  sidebarWidth.value = Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(nextWidth))); // 钳制二级侧栏有效范围。
}

/** 松开鼠标或组件卸载时结束拖动、恢复文本选择并持久化宽度，无返回值。 */
function stopPaneResize(): void {
  const target = resizingPane.value; // 读取刚结束拖动的栏。
  if (!target) { // 未在拖动中直接返回。
    return; // 无需清理。
  }
  resizingPane.value = null; // 取消高亮蓝线。
  document.body.style.cursor = ''; // 恢复默认光标。
  document.body.style.userSelect = ''; // 恢复正文划词选择。
  window.removeEventListener('mousemove', handlePaneResizeMove); // 解绑移动监听。
  window.removeEventListener('mouseup', stopPaneResize); // 解绑松手监听。
  try { // 将新宽度持久化到本地存储。
    if (target === 'rail') { // 保存一级应用栏宽度。
      localStorage.setItem(RAIL_WIDTH_STORAGE_KEY, String(railWidth.value)); // 写入宽栏宽度。
    } else { // 保存二级侧栏宽度。
      localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(sidebarWidth.value)); // 写入侧栏宽度。
    }
  } catch { // 存储失败不影响当前会话。
    // 静默忽略本地存储异常。
  }
}

/** 按下左侧两栏边缘分割条时启动拖拽调宽，target 指定调节哪一栏，无返回值。 */
function handleStartPaneResize(target: 'rail' | 'sidebar', event: MouseEvent): void {
  if (narrowEditor.value) { // 窄屏浮动面板模式下不启用桌面拖拽。
    return; // 保持窄屏体验。
  }
  resizingPane.value = target; // 激活对应分割条的蓝色高亮线。
  resizeStartX = event.clientX; // 记录起始横坐标。
  resizeStartWidth = target === 'rail' ? (railCompact.value ? 68 : railWidth.value) : sidebarWidth.value; // 记录当前实际宽度。
  document.body.style.cursor = 'col-resize'; // 拖动期间全屏锁定左右缩放光标。
  document.body.style.userSelect = 'none'; // 防止拖动时意外选中文档文字。
  window.addEventListener('mousemove', handlePaneResizeMove); // 监听水平拖动。
  window.addEventListener('mouseup', stopPaneResize); // 监听松手结束。
}

// 桌面端工作区阅读偏好开关（按模块独立记忆侧栏折叠状态 NAV-02）。
const docsSidebarOpen = ref(loadReadingPreference('sidebar')); // 云文档模块左侧目录栏开关。
const tasksSidebarOpen = ref(loadReadingPreference('sidebar')); // 任务模块左侧清单栏开关。
const messagesSidebarOpen = ref(true); // 消息模块会话列表栏开关（不随文档或任务目录隐藏）。
const contactsSidebarOpen = ref(true); // 通讯录模块部门树侧栏开关。
const filesSidebarOpen = ref(true); // 文件模块分类侧栏开关。
const outlineOpen = ref(loadReadingPreference('outline')); // 右侧文档大纲开关。
const wideReading = ref(loadReadingPreference('wide')); // 宽版正文开关。
const largeReading = ref(loadReadingPreference('large')); // 大号正文字号开关。

// 当前激活的一级应用模块（NAV-01）。
const activeModule = computed<AppModuleKey>(() => {
  if (activeView.value === 'tasks') { // 任务视图归属任务模块。
    return 'tasks'; // 返回任务模块标识。
  }
  if (activeView.value === 'messages') { // 消息视图。
    return 'messages'; // 返回消息模块标识。
  }
  if (activeView.value === 'contacts') { // 通讯录视图。
    return 'contacts'; // 返回通讯录模块标识。
  }
  if (activeView.value === 'files') { // 文件视图。
    return 'files'; // 返回文件模块标识。
  }
  if (activeView.value === 'settings') { // 设置视图。
    return 'settings'; // 返回设置模块标识。
  }
  return 'docs'; // 主页、编辑器、回收站均归属云文档模块。
});

// 当前模块对应的左侧二级侧栏展开状态（各模块独立保存与恢复 NAV-02）。
const sidebarOpen = computed<boolean>({
  get() { // 读取当前模块独立的侧栏开关。
    if (activeModule.value === 'tasks') { // 任务模块侧栏状态。
      return tasksSidebarOpen.value; // 返回任务侧栏开关。
    }
    if (activeModule.value === 'messages') { // 消息模块侧栏状态。
      return messagesSidebarOpen.value; // 返回消息侧栏开关。
    }
    if (activeModule.value === 'contacts') { // 通讯录模块侧栏状态。
      return contactsSidebarOpen.value; // 返回通讯录侧栏开关。
    }
    if (activeModule.value === 'files') { // 文件模块侧栏状态。
      return filesSidebarOpen.value; // 返回文件侧栏开关。
    }
    return docsSidebarOpen.value; // 云文档模块侧栏状态。
  },
  set(nextValue: boolean) { // 仅修改当前模块的侧栏开关，不影响其他模块。
    if (activeModule.value === 'tasks') { // 更新任务模块侧栏状态。
      tasksSidebarOpen.value = nextValue; // 写入任务侧栏引用。
      return; // 结束。
    }
    if (activeModule.value === 'messages') { // 更新消息模块侧栏状态。
      messagesSidebarOpen.value = nextValue; // 写入消息侧栏引用。
      return; // 结束。
    }
    if (activeModule.value === 'contacts') { // 更新通讯录模块侧栏状态。
      contactsSidebarOpen.value = nextValue; // 写入通讯录侧栏引用。
      return; // 结束。
    }
    if (activeModule.value === 'files') { // 更新文件模块侧栏状态。
      filesSidebarOpen.value = nextValue; // 写入文件侧栏引用。
      return; // 结束。
    }
    docsSidebarOpen.value = nextValue; // 更新云文档模块侧栏状态。
  },
});

// 阅读偏好映射表，供统一开关函数读写与持久化。
const readingSwitchMap = {
  sidebar: sidebarOpen, // 当前模块独立的左侧栏开关引用。
  outline: outlineOpen, // 右侧大纲开关引用。
  wide: wideReading, // 宽版正文开关引用。
  large: largeReading, // 大号正文开关引用。
};

// 窄屏文档编辑页的响应式媒体查询与临时抽屉状态。
const narrowQuery = window.matchMedia(NARROW_VIEWPORT_MEDIA_QUERY); // 监听视口宽度跨越断点。
const narrowViewport = ref(narrowQuery.matches); // 当前是否处于窄屏范围。
const currentDrawer = ref<'sidebar' | 'outline' | null>(null); // 窄屏下当前临时展开的抽屉面板。

// 仅在文档编辑页启用窄屏抽屉布局。
const narrowEditor = computed<boolean>(() => {
  return narrowViewport.value && activeView.value === 'editor'; // 窄屏且位于文档页时为真。
});

// 左侧目录栏实际可见状态（窄屏走临时抽屉，桌面端读持久偏好）。
const sidebarVisible = computed<boolean>(() => {
  return narrowEditor.value ? currentDrawer.value === 'sidebar' : sidebarOpen.value; // 同步目录与顶栏按钮。
});

// 右侧大纲面板实际可见状态（窄屏与目录互斥抽屉，桌面端读持久偏好）。
const outlineVisible = computed<boolean>(() => {
  return narrowEditor.value ? currentDrawer.value === 'outline' : outlineOpen.value; // 同步大纲与顶栏按钮。
});

// 子组件实例引用，用于跨模块命令调用。
const sidebarRef = ref<InstanceType<typeof Sidebar> | null>(null); // 持有目录侧栏实例供搜索定位。
const documentWorkspaceRef = ref<InstanceType<typeof DocumentWorkspace> | null>(null); // 持有文档工作区实例供快捷键与引用定位。

// 顶栏局部浮层与各业务弹窗显隐开关。
const failedPopoverVisible = ref(false); // 顶栏其他待同步文档浮层开关。
const moreMenuVisible = ref(false); // 顶栏更多操作菜单开关。
const trashFindBarStub = ref(false); // 兼容 useTrash 参数签名的查找条引用。
const globalSearchVisible = ref(false); // 全局搜索文档弹窗开关。
const docRefModalVisible = ref(false); // 插入文档与章节引用弹窗开关。

// 工作区级任务定时器与提醒调度器句柄。
let lanTimer: number | undefined; // 轮询本机接收状态的句柄，卸载时清除。
let lanRefreshRunning = false; // 防止慢请求跨越轮询周期后重叠执行，保持摘要、正文和速度采样顺序。
let lanDeviceRefreshAt = 0; // 上次设备刷新时间（毫秒），设备仍按两秒刷新，避免增加发现查询频率。
let taskClockTimer: number | null = null; // 30 秒刷新任务截止基准时刻的定时器。
let taskReminderScheduler: TaskReminderScheduler | null = null; // 跨页面持续运行的任务提醒调度器。

// -------------------- 业务领域 Hook 装配 --------------------

// 左侧已打开文档历史栏与最近浏览管理器。
const openedDocs = useOpenedDocs(documents, activeDocId, activeView); // 绑定全量目录、激活 ID 与当前视图。

// 文档领域核心状态与动作管理器。
const documentActions = useDocumentActions({
  workspace, // 注入文档会话与保存队列。
  openedDocs, // 注入历史栏与最近浏览管理器。
  activeView, // 注入主视图模式。
  selectedFolderId, // 注入导入默认目录。
  failedPopoverVisible, // 注入待同步浮层开关。
  onCloseDrawer: handleCloseDrawer, // 切换文档时收起窄屏抽屉。
  onRefreshTrash: handleRefreshTrashItems, // 删除文档后若在回收站则刷新列表。
});

const {
  draftModalVisible, // 草稿恢复弹窗显隐状态。
  migrationIssue, // 旧版数据迁移异常状态。
  retryingMigration, // 旧版数据迁移重试态。
  activeDoc, // 当前激活文档对象。
  activeSaveSnapshot, // 当前文档保存快照。
  activeSaveLabel, // 当前文档保存文案。
  conflictContext, // 多窗口冲突上下文。
  otherIssueDocList, // 其他待同步文档列表。
  activeFolderList, // 正常文件夹列表。
  breadcrumbFolderList, // 当前文档面包屑路径链。
  documentRevision, // 文档修订签名。
  invalidateContentLoad, // 正文按需加载竞态失效方法。
  setDraftModalVisible, // 设置草稿弹窗显隐方法。
  setMigrationIssue, // 设置迁移异常状态方法。
  setConflictModalDocId, // 设置冲突弹窗文档编号方法。
  ensureDocContentLoaded, // 按需加载文档正文方法。
  getCompleteDocument, // 强制加载完整正文方法。
  initWorkspaceDocuments, // 首屏初始化文档与草稿方法。
  handleSelectDoc, // 切换打开文档方法。
  updateActiveDoc, // 乐观更新与入队保存方法。
  handleRetrySave, // 手动重试保存方法。
  handleLocateIssueDoc, // 定位异常文档方法。
  ensureCanLeaveEditor, // 离开编辑页保存校验方法。
  handleRestoreDraft, // 恢复草稿方法。
  handleSaveDraftAsCopy, // 草稿另存副本方法（DOC-18）。
  handleDiscardDraft, // 丢弃草稿方法。
  handleRetryLegacyMigration, // 重试旧版数据迁移方法。
  handleConflictSaveAsCopy, // 冲突另存副本方法。
  handleConflictForceOverwrite, // 冲突强制覆盖方法。
  handleConflictUseServer, // 冲突采用服务端版本方法。
  handleCreateDoc, // 新建文档方法。
  handleCreateFolder, // 新建文件夹方法。
  handleRenameNode, // 重命名节点方法。
  handleDuplicateDoc, // 复制文档副本方法。
  handleMoveNode, // 拖拽移动节点方法。
  handleReorderNode, // 拖拽重排节点方法。
  handleDeleteDoc, // 删除文档或文件夹方法。
  handleTogglePin, // 切换置顶收藏方法。
  handleExportSpecificDoc, // 导出指定文档方法。
  handleExportCurrentMarkdown, // 导出当前文档方法。
} = documentActions;

// 任务模块与提醒中心状态管理。
const {
  tasks, // 全量任务列表。
  taskLists, // 全量任务清单列表。
  taskScope, // 当前任务侧栏范围。
  taskSubTab, // 当前任务子页签（列表/仪表盘）。
  taskStatusFilter, // 任务状态筛选条件。
  taskGroupMode, // 任务分组模式。
  taskSearchQuery, // 任务搜索关键词。
  taskNowMs, // 任务当前时间基准（毫秒）。
  reminderCenterOpen, // 提醒中心弹窗显隐状态。
  reminderInbox, // 提醒收件箱记录列表。
  desktopNotifPermission, // 桌面通知权限状态。
  activeToast, // 右下角站内提醒浮窗数据。
  unreadReminderCount, // 未读提醒数量。
  refreshTasksData, // 刷新任务与清单数据方法。
  handleSelectTaskScope, // 切换任务侧栏范围方法。
  handleCreateTaskList, // 新建任务清单方法。
  handleRenameTaskList, // 重命名任务清单方法。
  handleArchiveTaskList, // 归档任务清单方法。
  handleDeleteTaskList, // 删除任务清单方法。
  handleQuickCreateTask, // 快捷新建任务方法。
  handleInlineUpdateTask, // 行内更新任务方法。
  handleCreateAndAssignList, // 新建并指派清单方法。
  handleDeleteTask, // 删除任务方法。
  handleToggleTaskComplete, // 切换任务完成态方法。
  handleClaimedReminders, // 接收已触发到期提醒方法。
  markReminderReadLocal, // 本地标记提醒已读方法。
  handleOpenReminderTask, // 从提醒定位任务详情方法。
  handleCompleteTaskFromReminder, // 从提醒直接完成任务方法。
  handleSnoozeTaskFromReminder, // 从提醒延后 10 分钟方法。
  handleClearTriggeredReminders, // 批量清除已触发提醒方法（TASK-10）。
  handleEnableDesktopNotification, // 请求开启桌面通知权限方法。
  handlePreviewReminderToast, // 预览站内提醒浮窗方法。
} = useTasks(activeView, handleSwitchAppModule);

// 文档历史版本管理。
const {
  hasOlder, // 是否存在更早历史版本。
  loadOlder, // 加载更早历史摘要分页。
  historyOpen, // 历史查看器弹窗显隐状态。
  historyVersions, // 当前文档历史版本列表。
  historyLoading, // 历史版本加载态。
  historyRestoring, // 历史版本还原执行态。
  handleOpenHistoryViewer, // 打开历史记录查看器方法。
  handleSaveManualVersion, // 另存为手动命名版本方法。
  handleRestoreHistoryVersion, // 还原指定历史版本方法。
} = useHistory(workspace, activeDoc, moreMenuVisible);

// 回收站子树管理。
const {
  trashItems, // 回收站全部已删除节点。
  trashBusy, // 回收站操作执行态。
  trashTopEntries, // 回收站顶层展示条目。
  handleOpenTrashPage, // 打开回收站页面方法。
  handleRestoreTrashItems, // 恢复回收站条目方法。
  handlePurgeTrashItems, // 彻底删除回收站条目方法。
} = useTrash(workspace, activeView, activeDoc, trashFindBarStub, failedPopoverVisible);

// 本地数据库备份与无引用图片清理管理。
const {
  handleImageCleanup, // 预览并清理无引用图片方法。
  backupModalOpen, // 备份与恢复弹窗显隐状态。
  backupList, // 本地备份校验列表。
  scheduleStatus, // 定时备份状态说明文案。
  backupBusy, // 备份恢复执行态。
  handleOpenBackupModal, // 打开备份与恢复弹窗方法。
  handleCreateBackup, // 创建完整热备份方法。
  handleRestoreBackup, // 校验并恢复备份方法。
} = useBackup(workspace, initialLoading, refreshTasksData, invalidateContentLoad, () => {
  return documentImport.importLoading.value || documentImport.uploadPaused.value; // 上传及暂停队列与整库恢复互斥，避免继续时复用失效目录缓存。
});

// 云文档文件与文件夹导入队列，拖放监听由实际接收区域拥有。
const documentImport = useDocumentImport({
  getDefaultParentId: () => { // 确定当前导入的默认目标目录。
    if (activeView.value !== 'editor') { // 非文档编辑页默认导入根目录。
      return null; // 返回根目录标识。
    }
    return selectedFolderId.value ?? activeDoc.value?.parentId ?? null; // 优先采用选中的文件夹，其次当前文档所在目录。
  },
  isBlocked: () => { // 首屏加载、连接异常或备份恢复期间禁止写入。
    return initialLoading.value || backupBusy.value || Boolean(loadError.value); // 返回阻塞标记。
  },
  onCreated: (doc) => { // 导入成功后登记新文档正文缓存与服务端版本基线。
    if (!documents.value.some((item) => item.id === doc.id)) { // 避免重复插入同一文档。
      documents.value = [doc, ...documents.value]; // 追加至目录头部。
      loadedContentIds.add(doc.id); // 导入文档已含完整正文。
      syncServerVersions([doc]); // 登记版本基线供后续乐观锁保存使用。
    }
  },
  onOpen: handleSelectDoc, // 导入完成后点击打开沿用标准文档切换流程。
});

// -------------------- 响应式监听 --------------------

// 切换一级视图模块时清除之前手动选中的导入目录。
watch(activeView, () => {
  selectedFolderId.value = null; // 避免跨模块残留旧文件夹选择。
});

// 当前激活文档变化时持久化刷新恢复偏好并记录访问历史。
watch(
  () => activeDoc.value?.id, // 监听当前文档编号变化。
  (docId) => { // 变化时同步偏好与访问记录。
    if (!docId) { // 空编号忽略。
      return; // 无效值退出。
    }
    saveActiveDocId(docId); // 记录刷新恢复的激活文档编号。
    openedDocs.recordDocVisit(docId); // 更新最近浏览与左侧历史栏顺序。
  },
);

// 主题状态变化时同步写入根 HTML 属性并持久化偏好。
watch(
  theme, // 监听浅色/暗黑主题切换。
  (nextTheme) => { // 立即生效并落盘。
    document.documentElement.setAttribute('data-theme', nextTheme); // 驱动 CSS 变量切换主题。
    saveTheme(nextTheme); // 持久化主题选择。
  },
  { immediate: true }, // 首屏立即应用主题避免闪烁。
);

// -------------------- 工作区交互协调 --------------------

/**
 * 关闭窄屏模式下的临时抽屉面板。
 */
function handleCloseDrawer(): void {
  currentDrawer.value = null; // 收起目录或大纲临时抽屉。
}

/**
 * 响应视口断点变化，更新窄屏状态并收起临时抽屉。
 * @param event 媒体查询变化事件。
 */
function handleViewportChange(event: MediaQueryListEvent): void {
  narrowViewport.value = event.matches; // 同步当前视口断点状态。
  railCompact.value = event.matches; // 窗口跨断点自动收放一级栏。
  currentDrawer.value = null; // 跨断点时重置临时抽屉防遮挡正文。
}

/**
 * 切换指定名称的工作区阅读偏好（窄屏下侧栏与大纲走临时抽屉不写偏好）。
 * @param name 偏好项键名。
 */
function handleToggleReading(name: keyof typeof readingSwitchMap): void {
  if (narrowEditor.value && (name === 'sidebar' || name === 'outline')) { // 窄屏文档页仅临时切换单一抽屉。
    currentDrawer.value = currentDrawer.value === name ? null : name; // 再次点击收起，切换另一侧互斥。
    return; // 不覆盖桌面端保存的面板偏好。
  }
  const targetSwitch = readingSwitchMap[name]; // 获取目标响应式开关。
  targetSwitch.value = !targetSwitch.value; // 反转开关状态。
  if (!saveReadingPreference(name, targetSwitch.value)) { // 存储失败时保留本次效果并温和提示。
    showMessage('阅读设置仅在本次打开期间生效', 'error'); // 不影响正常编辑与文档保存。
  }
}

/**
 * 切换浅色与暗黑界面主题。
 */
function handleToggleTheme(): void {
  theme.value = theme.value === 'light' ? 'dark' : 'light'; // 反转明暗主题。
}

/**
 * 刷新回收站列表，供删除文档后同步视图使用。
 */
async function handleRefreshTrashItems(): Promise<void> {
  trashItems.value = await fetchTrashApi(); // 拉取最新回收站节点列表。
}

/**
 * 记录侧栏中用户点击的文件夹，作为下一次导入的默认目标位置。
 * @param folderId 被点击的文件夹编号。
 */
function handleSelectImportFolder(folderId: string): void {
  selectedFolderId.value = folderId; // 仅更新默认导入目录，不打断当前文档编辑。
}

/**
 * 打开回收站页面前先收起文档编辑区的局部浮层。
 */
function handleEnterTrashPage(): void {
  documentWorkspaceRef.value?.closeEditorOverlays(); // 关闭文档内查找栏与反向链接弹窗。
  void handleOpenTrashPage(); // 切入回收站并刷新列表。
}

// 记忆云文档模块上次停留的子视图（主页 / 编辑器 / 回收站），切回云文档时恢复。
const lastDocsSubView = ref<'home' | 'editor' | 'trash'>('home'); // 默认回到云文档主页。

/**
 * 根据当前激活视图同步浏览器标签页标题，确保始终包含当前模块名称（NAV-01）。
 */
function syncDocumentWindowTitle(): void {
  const titleMap: Record<AppModuleKey, string> = { // 六大模块中文标题映射。
    messages: '消息 - FlyNote飞笺', // 消息模块标题。
    contacts: '通讯录 - FlyNote飞笺', // 通讯录模块标题。
    files: '文件 - FlyNote飞笺', // 文件模块标题。
    docs: activeView.value === 'editor' && activeDoc.value?.title ? `${activeDoc.value.title} - 云文档 - FlyNote飞笺` : '云文档 - FlyNote飞笺', // 云文档模块标题。
    tasks: '任务 - FlyNote飞笺', // 任务模块标题。
    settings: '设置 - FlyNote飞笺', // 设置模块标题。
  };
  document.title = titleMap[activeModule.value]; // 更新浏览器窗口标题。
}

// 监听模块或激活文档变化，实时同步窗口标题（NAV-01）。
watch([activeView, () => activeDoc.value?.title ?? ''], () => {
  if (activeView.value === 'home' || activeView.value === 'editor' || activeView.value === 'trash') { // 记录云文档最近子视图。
    lastDocsSubView.value = activeView.value; // 便于从其他模块切回时恢复。
  }
  syncDocumentWindowTitle(); // 同步浏览器标签页标题。
}, { immediate: true });

/**
 * 切换一级应用模块（消息 / 通讯录 / 文件 / 云文档 / 任务 / 设置），切出文档页前执行保存校验（NAV-01/NAV-02）。
 * @param targetModule 目标一级模块标识。
 */
async function handleSwitchAppModule(targetModule: AppModuleKey): Promise<void> {
  if (targetModule === activeModule.value) { // 点击当前已激活模块时，云文档切回主页，其余保持不变。
    if (targetModule === 'docs' && activeView.value !== 'home') { // 再次点击云文档回到云文档主页。
      if (!(await ensureCanLeaveEditor())) { // 离开编辑页前先确认保存成功。
        return; // 保存失败时留在编辑页。
      }
      activeView.value = 'home'; // 回到云文档主页。
    }
    return; // 无需切换。
  }
  if (!(await ensureCanLeaveEditor())) { // 文档保存失败或存在冲突时停留在原页。
    return; // 阻断切换保护数据。
  }
  documentWorkspaceRef.value?.closeEditorOverlays(); // 收起文档工作区查找栏与弹窗。
  failedPopoverVisible.value = false; // 收起待同步文档浮层。
  if (targetModule === 'docs') { // 切回云文档模块。
    activeView.value = lastDocsSubView.value; // 恢复云文档最近子视图。
    return; // 结束切换。
  }
  activeView.value = targetModule; // 切换到目标模块视图。
  if (targetModule === 'tasks') { // 切入任务模块时同步时钟与兜底刷新。
    taskNowMs.value = Date.now(); // 同步任务时间基准。
    if (taskLists.value.length === 0) { // 清单尚未加载时兜底补拉。
      void refreshTasksData(); // 异步刷新任务数据。
    }
  }
}

/**
 * 从左侧应用栏打开“我的任务统计”快捷入口。
 */
async function handleRailOpenTaskStats(): Promise<void> {
  await handleSwitchAppModule('tasks'); // 先切入任务模块（含保存校验）。
  if (activeView.value !== 'tasks') { // 保存失败留在文档页时不修改任务页签。
    return; // 中止跳转。
  }
  taskScope.value = 'mine'; // 统计覆盖全部个人任务清单。
  taskSubTab.value = 'dashboard'; // 切换到统计仪表盘页签。
}

/**
 * 点击左侧历史栏中的文档，置顶并切回文档视图打开。
 * @param docId 目标文档编号。
 */
function handleRailOpenDoc(docId: string): void {
  openedDocs.recordOpenedDoc(docId); // 确保历史记录存在并置顶。
  handleSelectDoc(docId); // 切回文档编辑页并打开目标文档。
}

/**
 * 关闭左侧历史栏中的单条已打开文档记录。
 * @param docId 待关闭记录的文档编号。
 */
function handleRailCloseDoc(docId: string): void {
  openedDocs.handleCloseOpenedDoc(docId, handleSelectDoc); // 移除记录并按需切换至下一篇。
}

/** 通过浏览器临时链接发起单文件下载并立即释放对象地址，无返回值。 */
function triggerBrowserFileDownload(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob); // 生成临时内存下载地址。
  const anchor = document.createElement('a'); // 创建隐藏下载链接。
  anchor.href = objectUrl; // 指向导出文件。
  anchor.download = fileName; // 设置文档标题与扩展名。
  document.body.appendChild(anchor); // 挂载到 DOM 以确保各浏览器触发下载。
  anchor.click(); // 发起浏览器下载。
  document.body.removeChild(anchor); // 移除临时节点。
  URL.revokeObjectURL(objectUrl); // 释放对象 URL 防止内存泄漏。
}

// 当前文档多格式导出控制器（K11-K14：导出进度、下载确认、PDF 预览与下载任务面板）。
const documentExport = useDocumentExport({
  loadCompleteDocument: getCompleteDocument, // 复用按需加载完整文档正文入口。
  convertMarkdown: htmlToMarkdown, // 复用现有 Markdown 转换逻辑与降级提示。
  triggerBrowserDownload: triggerBrowserFileDownload, // 浏览器默认下载管理器降级触发器。
  onMessage: (text, type) => { // 透传提示到工作区统一消息胶囊。
    showMessage(text, type); // 统一展示操作结果。
  },
});

/** 通过顶栏「下载为」二级菜单导出当前激活文档，format 为目标格式，无返回值。 */
function handleDownloadCurrentAs(format: DocumentExportFormat): void {
  if (!activeDoc.value) { // 无打开文档时忽略。
    return; // 防御空调用。
  }
  void documentExport.startExport(activeDoc.value, format); // 进入统一导出与下载确认流程。
}

/**
 * 从云文档主页预置模板快速创建新文档并打开编辑页。
 */
async function handleCreateFromTemplate(payload: { title: string; content: string }): Promise<void> {
  try { // 提交新建请求并登记正文缓存与版本基线。
    const created = await createDocumentApi({
      title: payload.title, // 模板标题。
      content: payload.content, // 模板 HTML 正文。
      parentId: null, // 新建于根目录。
      isFolder: false, // 普通文档。
    });
    documents.value = [created, ...documents.value]; // 插入目录顶部。
    loadedContentIds.add(created.id); // 标记正文已就绪。
    syncServerVersions([created]); // 登记服务端版本基线。
    openedDocs.recordOpenedDoc(created.id); // 记录已打开文档历史。
    activeDocId.value = created.id; // 激活新文档。
    activeView.value = 'editor'; // 切换到编辑器。
    showMessage(`已从模板新建「${created.title}」`, 'success'); // 提示创建成功。
  } catch (error) { // 网络或服务端异常反馈。
    showMessage(error instanceof Error ? error.message : '模板创建失败，请重试', 'error'); // 展示失败原因。
  }
}

/**
 * 切换到云文档主页前先检查并保存编辑页未落盘修改。
 */
async function handleEnterHomePage(): Promise<void> {
  if (activeView.value === 'home') { // 已在主页时不重复处理。
    return; // 忽略重复点击。
  }
  if (!await ensureCanLeaveEditor()) { // 离开编辑页前确保未保存更改已处理。
    return; // 保存失败时留在原编辑页。
  }
  failedPopoverVisible.value = false; // 收起待同步文档浮层。
  activeView.value = 'home'; // 切入云文档主页视图。
}

/**
 * 响应斜杠命令或右键菜单事件打开文档引用选择器弹窗。
 */
function handleOpenDocRefPicker(): void {
  if (activeView.value !== 'editor') { // 仅在文档编辑页响应。
    return; // 非编辑视图忽略。
  }
  docRefModalVisible.value = true; // 打开内部引用选择弹窗。
}

/**
 * 将用户在引用弹窗中选中的内部链接插入当前编辑器光标处。
 * @param payload 内部链接地址与显示标签。
 */
function handleInsertDocRef(payload: { href: string; label: string }): void {
  docRefModalVisible.value = false; // 关闭引用选择弹窗。
  documentWorkspaceRef.value?.insertDocRef(payload); // 委托文档工作区写入编辑器。
}

/**
 * 点击正文中的内部文档或章节引用链接，按稳定编号跳转并按需定位章节。
 * @param target 解析后的内部引用目标。
 */
async function handleOpenDocRef(target: ParsedDocRef): Promise<void> {
  let resolved = resolveDocRefTarget(target, documents.value, trashItems.value); // 先基于内存数据解析目标状态。
  if (resolved.status === 'missing') { // 未在正常目录命中时拉取最新回收站以区分已回收与彻底删除。
    try { // 容错刷新回收站列表。
      const latestTrash = await fetchTrashApi(); // 请求最新回收站数据。
      trashItems.value = latestTrash; // 同步回收站状态。
      resolved = resolveDocRefTarget(target, documents.value, latestTrash); // 重新解析引用状态。
    } catch { // 网络异常时兜底按缺失提示。
      // 保留缺失状态。
    }
  }

  if (resolved.status === 'trashed') { // 目标已移入回收站时提示用户先恢复。
    showMessage(`引用的文档「${resolved.doc.title || '无标题文档'}」已移入回收站，恢复后即可跳转`, 'error'); // 明确提示原因。
    return; // 终止跳转。
  }

  if (resolved.status === 'missing') { // 目标已被彻底删除时提示无法跳转。
    showMessage('引用的目标文档已被删除，无法跳转', 'error'); // 明确提示原因。
    return; // 终止跳转。
  }

  handleSelectDoc(resolved.doc.id); // 按稳定编号切换打开目标文档。
  await ensureDocContentLoaded(resolved.doc.id, { forActiveSwitch: true }); // 确保目标文档正文已加载。

  if (!target.headingText) { // 未指定章节时结束。
    return; // 仅打开目标文档即可。
  }
  const wantedHeading = target.headingText; // 保存目标章节纯文本。
  const targetTitle = resolved.doc.title; // 保存目标文档标题。
  window.setTimeout(() => { // 等待编辑器渲染新文档正文后定位章节。
    documentWorkspaceRef.value?.locateHeading(wantedHeading, targetTitle); // 委托工作区滚动高亮目标标题。
  }, HEADING_LOCATE_DELAY_MS);
}

/**
 * 响应全局搜索命中点击：切换文档并等待正文加载后高亮定位首个命中关键词。
 * @param payload 命中文档编号与搜索关键词。
 */
async function handleSelectSearchHit(payload: { id: string; keyword: string }): Promise<void> {
  if (payload.id === activeDocId.value) { // 命中同一文档时单独恢复侧栏目录滚动位置。
    void sidebarRef.value?.locateActiveDoc(); // 定位侧栏条目。
  }
  handleSelectDoc(payload.id); // 切换打开目标文档。
  await ensureDocContentLoaded(payload.id, { forActiveSwitch: true }); // 确保完整正文已就绪。
  if (!payload.keyword) { // 无关键词时无需正文定位。
    return; // 结束处理。
  }
  window.setTimeout(() => { // 等待编辑器内容同步后高亮选中关键词。
    documentWorkspaceRef.value?.locateKeyword(payload.keyword); // 委托文档工作区执行定位。
  }, SEARCH_LOCATE_DELAY_MS);
}

/** 无参数，提供当前联系人、群组、共享和任务摘要供搜索。 */
const globalSearchItems = computed<GlobalSearchResult[]>(() => [
  ...lanDeviceList.value.map((device) => ({
    id: device.deviceId, // 联系人真实编号。
    category: '联系人', // 所属类别。
    title: device.remark || device.displayName, // 优先展示备注。
    detail: [device.displayName, device.ip, device.hostname, device.department].join(' '), // 支持原名及地址检索。
  })),
  ...lanMessages.conversationList.value.filter((conversation) => conversation.kind === 'group').map((conversation) => ({
    id: conversation.id, // 群会话编号。
    category: '群组', // 所属类别。
    title: conversation.title, // 群名。
    detail: conversation.announcement, // 公告摘要。
  })),
  ...tasks.value.filter((task) => !taskLists.value.find((list) => list.id === task.listId)?.archived).map((task) => ({
    id: task.id, // 任务编号。
    category: '任务', // 所属类别。
    title: task.title, // 任务标题。
    detail: task.description || '', // 任务说明。
  })),
  ...lanShareList.value.map((share) => ({
    id: share.id, // 共享编号。
    category: '文件', // 文件搜索包含共享资源。
    title: share.name, // 授权文件名。
    detail: '局域网共享', // 来源说明。
  })),
]); // 各模块保留原数据所有权。

/** result 为选中记录，keyword 为定位关键词，切页失败时保留搜索入口。 */
async function handleGlobalSearchSelect(result: GlobalSearchResult, keyword: string): Promise<void> {
  if (result.category === '云文档') {
    await handleSelectSearchHit({ id: result.id, keyword }); // 复用文档保存和正文加载流程。
  } else if (result.category === '任务') {
    await handleOpenTaskFromCard(result.id); // 复用任务详情。
  } else if (result.category === '联系人') {
    const device = lanDeviceList.value.find((item) => item.deviceId === result.id); // 从当前通讯录核验目标。
    if (!device) {
      return; // 已删除设备不误跳转。
    }
    await handleStartChatWithDevice(device); // 打开该联系人的私聊。
  } else if (result.category === '群组' || result.conversationId) {
    await handleSwitchAppModule('messages'); // 按现有流程保存当前编辑。
    if (activeView.value !== 'messages') {
      return; // 保存失败时保留当前位置。
    }
    await lanMessages.selectConversation(result.conversationId || result.id, result.conversationId ? result.id : undefined); // 定位命中消息。
  } else {
    await handleSwitchAppModule('files'); // 共享文件在文件中心查看。
    const share = lanShareList.value.find((item) => item.id === result.id); // 核验当前共享仍然存在。
    if (activeView.value !== 'files' || !share) {
      return; // 导航受阻时保留搜索结果。
    }
    lanShareOwnerFilter.value = share.ownerDeviceId; // 将共享列表定位到文件所有者。
  }
  globalSearchVisible.value = false; // 导航完成后关闭搜索。
}

/**
 * 从草稿恢复弹窗切换查看对应文档的服务端版本。
 * @param docId 目标文档编号。
 */
function handleViewDraftServerDoc(docId: string): void {
  handleSelectDoc(docId); // 切换到目标文档。
  setDraftModalVisible(false); // 关闭草稿恢复弹窗。
}

/**
 * 关闭右下角任务提醒浮窗，并在存在任务编号时本地标记已读。
 */
function handleCloseReminderToast(): void {
  const currentToast = activeToast.value; // 读取当前浮窗数据。
  if (currentToast?.taskId) { // 单条任务提醒关闭时同步标记已读。
    markReminderReadLocal(currentToast.taskId, currentToast.planVersion); // 消除未读红点。
  }
  activeToast.value = null; // 清空浮窗数据收起提示。
}

/**
 * 从批量提醒浮窗打开提醒中心弹窗。
 */
function handleOpenCenterFromToast(): void {
  activeToast.value = null; // 先收起站内浮窗。
  reminderCenterOpen.value = true; // 打开提醒中心弹窗。
}

/**
 * 重新加载页面以尝试重连本地 SQLite 服务。
 */
function handleReloadPage(): void {
  window.location.reload(); // 刷新当前窗口。
}

// -------------------- 全局事件与工作区生命周期 --------------------

/**
 * 页面关闭或刷新前冲刷未落盘修改，存在文档、设置保存或导入任务时拦截提醒。
 * @param event 浏览器卸载前事件。
 */
function handleBeforeUnload(event: BeforeUnloadEvent): void {
  if (saveManager.hasAnyUnsavedChanges() || lanSettingsSaving.value
    || documentImport.importLoading.value || documentImport.uploadPaused.value) { // 设置页离开后仍保护排队中的保存，暂停上传也不代表完成。
    void saveManager.flushAll(); // 尽力触发异步冲刷保存。
    event.preventDefault(); // 触发浏览器默认离开确认提示。
    event.returnValue = ''; // 兼容旧版浏览器拦截协议。
  }
}

/**
 * 全局快捷键分发：Ctrl+Shift+F / Ctrl+K 搜索、Ctrl+F 查找、Ctrl+H 替换、Ctrl+S 立即保存。
 * @param event 键盘事件对象。
 */
function handleGlobalKeydown(event: KeyboardEvent): void {
  if (isImeKey(event)) { // 输入法选词期间不拦截任何快捷命令。
    return; // 交还给输入法处理。
  }
  const isMod = event.ctrlKey || event.metaKey; // 兼容 Windows Ctrl 与 macOS Command。
  if (!isMod) { // 非组合键直接忽略。
    return; // 结束分发。
  }
  const key = event.key.toLowerCase(); // 统一小写按键名。
  if ((key === 'f' && event.shiftKey) || key === 'k') { // 全局搜索快捷键按当前模块分流。
    event.preventDefault(); // 阻止浏览器默认行为。
    globalSearchVisible.value = true; // 所有模块使用统一全局搜索。
    return; // 完成分发。
  }
  if (activeView.value !== 'editor') { // 以下快捷键仅在文档编辑页生效。
    return; // 非编辑页忽略。
  }
  if (key === 'f') { // Ctrl+F 打开查找栏并聚焦查找框。
    event.preventDefault(); // 拦截浏览器原生查找。
    documentWorkspaceRef.value?.openFindReplace(false); // 打开查找替换条。
  } else if (key === 'h') { // Ctrl+H 打开查找栏并聚焦替换框。
    event.preventDefault(); // 拦截浏览器原生历史页。
    documentWorkspaceRef.value?.openFindReplace(true); // 打开并聚焦替换框。
  } else if (key === 's') { // Ctrl+S 立即冲刷保存当前文档。
    event.preventDefault(); // 拦截浏览器保存网页弹窗。
    if (activeDoc.value) { // 存在激活文档时立即落盘。
      void saveManager.flush(activeDoc.value.id); // 提交当前文档待发修改。
    }
  }
}

// 挂载后启动全局监听、首屏加载文档目录与任务数据，并开启工作区级提醒调度。
onMounted(async () => {
  narrowQuery.addEventListener('change', handleViewportChange); // 监听视口宽度跨越断点。
  window.addEventListener('beforeunload', handleBeforeUnload); // 注册关闭前未保存保护。
  window.addEventListener('keydown', handleGlobalKeydown); // 注册全局快捷键。
  window.addEventListener('lark:open-doc-ref', handleOpenDocRefPicker); // 注册编辑器斜杠命令引用选择事件。

  try { // 首屏并行或顺序初始化核心业务数据。
    await initWorkspaceDocuments(); // 加载目录元数据、旧版迁移、首篇正文与草稿检测。
    loadError.value = null; // 清除连接异常提示。
    await refreshTasksData(); // 拉取任务与清单数据。
    void initLanWorkbench(); // 异步初始化局域网身份、网卡与设备通讯录，不阻塞首屏文档展示。
    void lanMessages.refreshConversations(); // 异步拉取会话列表与未读角标。
    void lanTransfers.refreshTransfers(); // 异步拉取文件直传任务队列。
    void refreshLanShares(); // 异步拉取局域网有效共享列表。
    // 无参定时同步对端已提交的消息与文件，不触发重新选择、清空草稿或强制滚动。
    lanTimer = window.setInterval(async () => { // 无参数回调，串行同步本机消息，失败时仍释放轮询锁。
      if (lanRefreshRunning) { // 上轮未完成时跳过，避免旧响应覆盖新状态。
        return; // 不堆积轮询请求。
      }
      lanRefreshRunning = true; // 占用本轮同步。
      try { // 在同一轮内先更新摘要，再判断正文是否需要刷新。
        if (Date.now() - lanDeviceRefreshAt >= 2000) { // 设备维持原有刷新间隔。
          lanDeviceRefreshAt = Date.now(); // 记录本轮设备查询时间。
          void lanWorkbench.refreshDevices(); // 接收发现结果与离线变化。
        }
        await Promise.all([lanMessages.refreshConversations(), lanTransfers.refreshTransfers()]); // 同步摘要与任务，两者无顺序依赖。
        if (activeView.value === 'messages') { // 只在可见私聊读正文，避免后台误标已读。
          await lanMessages.refreshActiveMessages(); // 使用本轮最新摘要，避免额外等待一个轮询周期。
        }
      } finally { // 成功或异常均允许下轮继续。
        lanRefreshRunning = false; // 释放同步锁。
      }
    }, 500); // 半秒刷新本机状态，兼顾消息响应与传输速度采样。
    taskClockTimer = window.setInterval(() => { // 定时刷新任务时间基准。
      taskNowMs.value = Date.now(); // 跨截止时刻自动刷新列表与仪表盘。
    }, TASK_CLOCK_INTERVAL_MS);
    taskReminderScheduler = new TaskReminderScheduler({ // 启动工作区级任务提醒调度器。
      onClaimed: handleClaimedReminders, // 收到到期提醒时弹出站内浮窗并记录收件箱。
      onFocusTask: (taskId, planVersion) => { // 点击系统桌面通知时切入任务模块定位详情。
        void handleOpenReminderTask(taskId, planVersion); // 定位目标任务。
      },
    });
    taskReminderScheduler.start(); // 启动轮询并补查错过的提醒。
  } catch (err) { // 本地后端连接失败时给出友好提示。
    console.error('连接 SQLite 后端失败:', err); // 打印连接错误详情。
    loadError.value = '无法连接到本地 SQLite 服务（请确认已通过 npm run dev 启动前后端）'; // 展示可重连错误屏。
  } finally { // 结束首屏加载遮罩。
    initialLoading.value = false; // 允许渲染主工作区或错误屏。
  }
  if (!loadError.value) { // 只有工作区初始化成功后才声明可以处理实时提醒。
    stopReceivedNudge = window.larkDesktop?.onReceivedNudge(handleReceivedNudge); // 注册跨页面监听，宿主会补发启动期间暂存的最新提醒。
  }
});

// 卸载前释放全部事件监听、定时器、提醒调度器、导入监听及保存队列。
onBeforeUnmount(() => {
  stopReceivedNudge?.(); // 释放工作区的桌面震动监听，不依赖消息页面是否挂载。
  latestNudgeMessageId = ''; // 使卸载前在途的会话定位失效。
  stopPaneResize(); // 卸载前清理可能残留的侧栏拖拽全局监听。
  narrowQuery.removeEventListener('change', handleViewportChange); // 释放媒体查询监听。
  documentImport.dispose(); // 释放文件拖拽监听并隔离未完成导入。
  documentExport.dispose(); // 中止在途导出任务并释放暂存文件。
  window.removeEventListener('beforeunload', handleBeforeUnload); // 解绑离开拦截。
  window.removeEventListener('keydown', handleGlobalKeydown); // 解绑全局快捷键。
  window.removeEventListener('lark:open-doc-ref', handleOpenDocRefPicker); // 解绑引用选择事件。
  if (taskClockTimer !== null) { // 存在任务时钟定时器时清理。
    window.clearInterval(taskClockTimer); // 清除定时器防止泄漏。
  }
  taskReminderScheduler?.dispose(); // 停止工作区级提醒调度器。
  window.clearInterval(lanTimer); // 停止后台同步。
  lanMessages.dispose(); // 清理消息草稿防抖定时器。
  saveManager.dispose(); // 清理防抖保存队列定时器。
});
</script>

<template>
  <!-- 队列的手动确认与上传列表可独立于页面显示，本身不监听窗口拖放。 -->
  <DocumentImport
    :state="documentImport"
    :document-list="documents"
    @open-document="handleSelectDoc"
  />
  <DocumentUploadPanel
    :state="documentImport"
    @open-document="handleSelectDoc"
  />

  <!-- K12-K14 顶部导出进度、下载确认弹窗与右下角下载任务面板。 -->
  <DocumentExportPanel :state="documentExport" />

  <!-- K07 按需加载的 PDF 分页预览弹窗。 -->
  <PdfPreviewModal
    v-if="documentExport.pdfPreviewDoc.value"
    :title="documentExport.pdfPreviewDoc.value.title"
    :content="documentExport.pdfPreviewDoc.value.content"
    @close="documentExport.closePdfPreview"
    @printed="documentExport.recordPdfPrintInitiated"
  />

  <!-- 首屏加载态与连接失败兜底屏。 -->
  <div
    v-if="initialLoading"
    class="lark-status-screen"
  >
    <Database :size="28" />
    <span>正在连接本地 SQLite 数据库...</span>
  </div>

  <div
    v-else-if="loadError || !activeDoc"
    class="lark-status-screen is-error"
  >
    <Database :size="28" />
    <span>{{ loadError || '未能加载文档数据' }}</span>
    <ActionButton
      type="button"
      @click="handleReloadPage"
    >
      重新连接
    </ActionButton>
  </div>

  <!-- 工作区主壳层：仅窄屏文档编辑视图启用浮动面板布局。 -->
  <div
    v-else
    class="lark-app-shell"
    :class="{ 'is-narrow-editor': narrowEditor }"
    :style="workspaceLayoutStyle"
    @click="moreMenuVisible = false"
  >
    <!-- 最左侧一级应用导航栏 -->
    <AppRail
      :active-module="activeModule"
      :active-doc-id="activeView === 'editor' ? activeDoc.id : ''"
      :is-task-stats-active="activeView === 'tasks' && taskSubTab === 'dashboard' && taskScope === 'mine'"
      :compact="narrowEditor || railCompact"
      :resizing="resizingPane === 'rail'"
      :opened-docs="openedDocs.railOpenedDocList.value"
      :unread-message-count="lanMessages.totalUnreadCount.value"
      :profile-name="lanSettings?.displayName"
      :profile-status="lanSettings?.status"
      @select-module="handleSwitchAppModule"
      @open-collab="handleOpenRailCollab"
      @open-search="globalSearchVisible = true"
      :theme="theme"
      @toggle-theme="handleToggleTheme"
      @toggle-compact="railCompact = !railCompact"
      @open-doc="handleRailOpenDoc"
      @close-doc="handleRailCloseDoc"
      @close-all-docs="openedDocs.handleCloseAllOpenedDocs"
      @open-task-stats="handleRailOpenTaskStats"
    />

    <!-- 一级应用栏右侧拖拽调宽分割条（悬停与拖动时亮起 2px 飞书蓝竖线） -->
    <div
      v-if="!narrowEditor"
      :class="['pane-resize-handle', { 'is-dragging': resizingPane === 'rail' }]"
      title="左右拖动调节导航栏宽度"
      role="separator"
      aria-orientation="vertical"
      aria-label="调节一级导航栏宽度"
      @mousedown.prevent="handleStartPaneResize('rail', $event)"
    />

    <!-- 第二栏随当前一级模块切换：任务模式展示任务目录，文档与回收站展示知识库目录 -->
    <TaskSidebar
      v-if="activeView === 'tasks'"
      :is-open="sidebarOpen"
      :tasks="tasks"
      :lists="taskLists"
      :active-scope="taskScope"
      :now-ms="taskNowMs"
      @select-scope="handleSelectTaskScope"
      @create-list="handleCreateTaskList"
      @rename-list="handleRenameTaskList"
      @archive-list="handleArchiveTaskList"
      @delete-list="handleDeleteTaskList"
    />

    <Sidebar
      v-else-if="activeModule === 'docs'"
      data-document-drop
      @dragenter.capture="documentImport.handleDragEnter"
      @dragover.capture="documentImport.handleDragOver"
      @dragleave.capture="documentImport.handleDragLeave"
      @drop.capture="documentImport.handleDrop"
      @dragend="documentImport.resetDrag"
      ref="sidebarRef"
      :documents="documents"
      :active-doc-id="activeView === 'editor' ? activeDoc.id : ''"
      :is-open="sidebarVisible"
      :is-home-active="activeView === 'home'"
      :is-trash-active="activeView === 'trash'"
      @select-doc="handleSelectDoc"
      @select-folder="handleSelectImportFolder"
      @open-global-search="globalSearchVisible = true"
      @create-doc="handleCreateDoc"
      @create-folder="handleCreateFolder"
      @rename-node="handleRenameNode"
      @duplicate-doc="handleDuplicateDoc"
      @export-doc="handleExportSpecificDoc"
      @move-node="handleMoveNode"
      @reorder-node="handleReorderNode"
      @delete-doc="handleDeleteDoc"
      @toggle-pin="handleTogglePin"
      @open-home="handleEnterHomePage"
      @open-trash="handleEnterTrashPage"
    />

    <!-- 二级侧栏右侧拖拽调宽分割条（悬停与拖动时亮起 2px 飞书蓝竖线） -->
    <SidebarResize v-if="!narrowEditor && ((activeView === 'tasks' && sidebarOpen) || (activeModule === 'docs' && sidebarVisible))" />

    <!-- 第三栏主工作区：六大一级模块对称切换 -->
    <div class="lark-main-workspace">
      <SettingsWorkspace
        v-if="activeView === 'settings'"
        :settings="lanSettings"
        :interface-list="lanInterfaceList"
        :diagnostics="lanDiagnostics"
        :saving="lanSettingsSaving"
        :devices="lanDeviceList"
        :scanning="lanScanLoading"
        @scan="scanLanDevices"
        :on-save="saveLanSettings"
        @refresh-diagnostics="refreshLanDiagnostics"
        @open-backup="handleOpenBackupModal"
      />

      <ContactsWorkspace
        v-else-if="activeView === 'contacts'"
        :device-list="lanDeviceList"
        :scan-loading="lanScanLoading"
        :local-ip="lanActiveLocalIp"
        @scan="scanLanDevices"
        @add-manual="handleAddManualLanDevice"
        @update-meta="updateLanDeviceMeta"
        @start-chat="handleStartChatWithDevice"
        @send-file="chooseContactFiles"
        @view-shares="handleViewDeviceShares"
      />

      <MessagesWorkspace
        v-else-if="activeView === 'messages'"
        :conversation-list="lanMessages.conversationList.value"
        :active-conversation="lanMessages.activeConversation.value"
        :message-list="lanMessages.currentMessageList.value"
        :messages-loading="lanMessages.messagesLoading.value"
        :draft-map="lanMessages.draftMap.value"
        :scroll-top-map="lanMessages.scrollTopMap.value"
        :highlight-message-id="lanMessages.highlightMessageId.value"
        :nudge-message-id="nudgeMessageId"
        :collab-action="pendingCollabAction"
        @collab-handled="handleRailCollabHandled"
        @nudge-handled="handleNudgeHandled"
        :device-list="lanDeviceList"
        :transfer-map="lanTransfers.transferMap.value"
        :transfer-speed-map="lanTransfers.transferSpeedMap.value"
        :document-list="documents"
        :task-list="tasks"
        :allow-window-nudge="lanSettings?.allowWindowNudge ?? true"
        :local-ip="lanActiveLocalIp"
        :sidebar-open="messagesSidebarOpen"
        @select-conversation="lanMessages.selectConversation"
        @update-draft="lanMessages.setConversationDraft"
        @update-scroll="lanMessages.setConversationScrollTop"
        @send-message="lanMessages.sendMessage"
        @send-authorized-items="lanTransfers.sendAuthorizedItems"
        @transfer-accept="lanTransfers.acceptTransfer"
        @transfer-save-as="lanTransfers.saveAsTransfer"
        @transfer-action="lanTransfers.runTransferAction"
        @patch-conversation="lanMessages.patchConversation"
        @clear-history="lanMessages.clearConversationHistory"
        @toggle-like="lanMessages.toggleLike"
        @toggle-favorite="lanMessages.toggleFavorite"
        @recall-message="lanMessages.recallMessage"
        @delete-message="lanMessages.deleteMessage"
        @search-history="handleSearchLanHistory"
        @create-group="handleCreateLanGroup"
        @update-group="handleUpdateLanGroup"
        @leave-group="handleLeaveLanGroup"
        @mass-send="handleMassSend"
        @broadcast="handleLanBroadcast"
        @create-task-from-msg="handleCreateTaskFromMessage"
        @save-messages-to-doc="handleSaveMessagesToDocument"
        @save-doc-copy="handleSaveSharedDocCopy"
        @forward-to-conversation="handleForwardToConversation"
        @open-task="handleOpenTaskFromCard"
      />

      <FilesWorkspace
        v-else-if="activeView === 'files'"
        :transfer-list="lanTransfers.transferList.value"
        :transfer-speed-map="lanTransfers.transferSpeedMap.value"
        :pending-accept-count="lanTransfers.pendingAcceptCount.value"
        :share-list="lanShareList"
        :self-device-id="lanSettings?.deviceId ?? ''"
        :share-owner-filter="lanShareOwnerFilter"
        @accept="lanTransfers.acceptTransfer"
        @save-as="lanTransfers.saveAsTransfer"
        @accept-all="lanTransfers.acceptAllPending"
        @action="lanTransfers.runTransferAction"
        :on-create-share="handleCreateLanShare"
        @revoke-share="handleRevokeLanShare"
        @download-share="handleDownloadLanShare"
        @clear-share-filter="lanShareOwnerFilter = ''"
      />

      <TasksWorkspace
        v-else-if="activeView === 'tasks'"
        v-model:active-tab="taskSubTab"
        v-model:status-filter="taskStatusFilter"
        v-model:group-mode="taskGroupMode"
        v-model:search-query="taskSearchQuery"
        :tasks="tasks"
        :lists="taskLists"
        :scope="taskScope"
        :now-ms="taskNowMs"
        :unread-reminder-count="unreadReminderCount"
        :sidebar-open="sidebarOpen"
        :theme="theme"
        @toggle-sidebar="handleToggleReading('sidebar')"
        @toggle-theme="handleToggleTheme"
        @open-reminder-center="reminderCenterOpen = true"
        @update-task="handleInlineUpdateTask"
        @create-and-assign-list="handleCreateAndAssignList"
        @delete-task="handleDeleteTask"
        @toggle-complete="handleToggleTaskComplete"
        @quick-create="handleQuickCreateTask"
      />

      <TrashPage
        v-else-if="activeView === 'trash'"
        :entries="trashTopEntries"
        :active-folders="activeFolderList"
        :busy="trashBusy"
        :sidebar-open="sidebarOpen"
        :theme="theme"
        @toggle-sidebar="handleToggleReading('sidebar')"
        @toggle-theme="handleToggleTheme"
        @restore-items="handleRestoreTrashItems"
        @purge-items="handlePurgeTrashItems"
      />

      <DocumentDropZone
        v-else-if="activeView === 'home'"
        :state="documentImport"
      >
        <DocumentHome
          :documents="documents"
          :recent-entries="openedDocs.recentBrowseDocList.value"
          :theme="theme"
          :backup-busy="backupBusy"
          @select-doc="handleSelectDoc"
          @create-doc="handleCreateDoc"
          @create-folder="handleCreateFolder"
          @import-files="documentImport.openFiles($event)"
          @import-folder="documentImport.openFiles($event, true)"
          @create-from-template="handleCreateFromTemplate"
          @toggle-pin="handleTogglePin"
          @duplicate-doc="handleDuplicateDoc"
          @export-doc="handleExportSpecificDoc"
          @delete-doc="handleDeleteDoc"
          @toggle-theme="handleToggleTheme"
          @open-backup="handleOpenBackupModal"
        />
      </DocumentDropZone>

      <DocumentDropZone
        v-else
        :state="documentImport"
      >
        <DocumentWorkspace
          ref="documentWorkspaceRef"
          v-model:failed-popover-visible="failedPopoverVisible"
          v-model:more-menu-visible="moreMenuVisible"
          :active-doc="activeDoc"
          :breadcrumb-folder-list="breadcrumbFolderList"
          :active-save-snapshot="activeSaveSnapshot"
          :active-save-label="activeSaveLabel"
          :other-issue-doc-list="otherIssueDocList"
          :document-revision="documentRevision"
          :sidebar-visible="sidebarVisible"
          :outline-visible="outlineVisible"
          :wide-reading="wideReading"
          :large-reading="largeReading"
          :theme="theme"
          :content-loaded="loadedContentIds.has(activeDoc.id)"
          :migration-issue="migrationIssue"
          :retrying-migration="retryingMigration"
          :draft-candidate-count="draftCandidates.length"
          :draft-modal-visible="draftModalVisible"
          @close-drawer="handleCloseDrawer"
          @toggle-sidebar="handleToggleReading('sidebar')"
          @toggle-outline="handleToggleReading('outline')"
          @toggle-wide="handleToggleReading('wide')"
          @toggle-large="handleToggleReading('large')"
          @toggle-theme="handleToggleTheme"
          @open-conflict="setConflictModalDocId($event)"
          @retry-save="handleRetrySave"
          @locate-issue-doc="handleLocateIssueDoc"
          @open-global-search="globalSearchVisible = true"
          @import-files="documentImport.openFiles($event)"
          @export-markdown="handleExportCurrentMarkdown"
          @download-as="handleDownloadCurrentAs"
          @save-manual-version="handleSaveManualVersion"
          @open-history="handleOpenHistoryViewer"
          @open-backup="handleOpenBackupModal"
          @open-trash="handleEnterTrashPage"
          @retry-migration="handleRetryLegacyMigration"
          @dismiss-migration="setMigrationIssue(null)"
          @open-draft-modal="setDraftModalVisible(true)"
          @reload-content="ensureDocContentLoaded($event, { forActiveSwitch: true })"
          @update-doc="updateActiveDoc"
          @open-doc-ref="handleOpenDocRef"
          @request-insert-doc-ref="docRefModalVisible = true"
          @open-backlink-source="handleSelectDoc"
        />
      </DocumentDropZone>
    </div>

    <!-- 按需加载的草稿恢复、冲突处理、备份、历史、搜索、引用与提醒弹窗 -->
    <DraftRecoveryModal
      v-if="draftModalVisible && draftCandidates.length > 0"
      :candidate-list="draftCandidates"
      @close="setDraftModalVisible(false)"
      @view-server="handleViewDraftServerDoc"
      @restore="handleRestoreDraft"
      @save-as-copy="handleSaveDraftAsCopy"
      @discard="handleDiscardDraft"
    />

    <ConflictModal
      v-if="conflictContext"
      :local-doc="conflictContext.localDoc"
      :server-doc="conflictContext.serverDoc"
      @close="setConflictModalDocId(null)"
      @use-server="handleConflictUseServer"
      @save-as-copy="handleConflictSaveAsCopy"
      @force-overwrite="handleConflictForceOverwrite"
    />

    <BackupModal
      v-if="backupModalOpen"
      :backup-list="backupList"
      :schedule-status="scheduleStatus"
      :backup-busy="backupBusy"
      @close="backupModalOpen = false"
      @create="handleCreateBackup"
      @restore="handleRestoreBackup"
      @cleanup-images="handleImageCleanup"
    />

    <HistoryViewer
      v-if="historyOpen"
      :versions="historyVersions"
      :has-older="hasOlder"
      :is-loading="historyLoading"
      :is-restoring="historyRestoring"
      @older="loadOlder"
      @close="historyOpen = false"
      @restore="handleRestoreHistoryVersion"
      @save-manual-version="handleSaveManualVersion"
    />

    <GlobalSearchModal
      v-if="globalSearchVisible"
      :items="globalSearchItems"
      @close="globalSearchVisible = false"
      @select="handleGlobalSearchSelect"
    />

    <DocRefModal
      v-if="docRefModalVisible"
      :is-open="docRefModalVisible"
      :documents="documents"
      @close="docRefModalVisible = false"
      @insert="handleInsertDocRef"
    />

    <ReminderCenterModal
      v-if="reminderCenterOpen"
      :is-open="reminderCenterOpen"
      :tasks="tasks"
      :inbox="reminderInbox"
      :now-ms="taskNowMs"
      :desktop-permission="desktopNotifPermission"
      @close="reminderCenterOpen = false"
      @enable-desktop="handleEnableDesktopNotification"
      @open-task="handleOpenReminderTask"
      @complete-task="handleCompleteTaskFromReminder"
      @snooze-task="handleSnoozeTaskFromReminder"
      @clear-triggered="handleClearTriggeredReminders"
      @preview-toast="handlePreviewReminderToast"
    />

    <ReminderToast
      v-if="activeToast"
      :toast="activeToast"
      @open-task="handleOpenReminderTask"
      @complete-task="handleCompleteTaskFromReminder"
      @snooze-task="handleSnoozeTaskFromReminder"
      @open-center="handleOpenCenterFromToast"
      @close="handleCloseReminderToast"
    />
  </div>
</template>
