/** 局域网工作台前端 HTTP 接口封装，统一复用 src/api/client.ts 传输层。 */
import { readJson, request } from './client'; // 引入公共请求与响应解析工具。
import type {
  AddManualDeviceReqParams,
  BroadcastReqParams,
  CreateLanGroupReqParams,
  CreateLanShareReqParams,
  CreateLanTransferReqParams,
  LanConversation,
  LanDevice,
  LanDiagnosticsResInfo,
  LanFileShare,
  LanFileTransfer,
  LanMessage,
  LanMessageKind,
  LanMessageSearchHit,
  LanNetworkInterface,
  LanSettings,
  MassSendReqParams,
  SendLanMessageReqParams,
  UpdateLanDeviceMetaReqParams,
  UpdateLanGroupReqParams,
  UpdateLanSettingsReqParams,
} from '@/types/lan'; // 引入共享局域网类型契约。

/** 无参打开本机目录对话框，返回绝对路径或取消时的空串，接口错误交给设置页处理。 */
export async function chooseLocalFolderApi(): Promise<string> {
  if (window.larkDesktop) return (await window.larkDesktop.chooseFolder()) || ''; // 桌面版使用原生窗口，取消统一返回空串。
  const response = await request('/api/lan/folder-picker', { // 本机用户主动点击后请求选择。
    method: 'POST', // 选择器会触发本机窗口，不使用可缓存的读取请求。
    headers: { 'X-Folder-Picker': 'local' }, // 禁止外站普通表单直接调用。
  });
  const result = await readJson<{ folder: string }>(response, '选择文件夹失败'); // folder 为用户确认后的完整目录。
  return result.folder; // 由调用方决定是否保存。
}

/**
 * 读取本机局域网工作台完整配置。
 * @returns 当前已持久化的配置对象。
 */
export async function fetchLanSettingsApi(): Promise<LanSettings> {
  const res = await request('/api/lan/settings'); // 发起 GET 请求。
  const data = await readJson<{ settings: LanSettings }>(res, '读取设置失败'); // 解析配置响应。
  return data.settings; // 返回配置对象。
}

/**
 * 保存局域网工作台配置补丁（服务端执行空姓名与数值边界校验）。
 * @param patch 待更新的局部配置字段。
 * @returns 保存后的完整配置对象。
 */
export async function updateLanSettingsApi(patch: UpdateLanSettingsReqParams): Promise<LanSettings> {
  const res = await request('/api/lan/settings', { // 发起 PUT 请求。
    method: 'PUT', // 更新方法。
    body: JSON.stringify(patch), // 序列化补丁。
  });
  const data = await readJson<{ settings: LanSettings }>(res, '保存设置失败'); // 解析最新配置或抛出 400 原因。
  return data.settings; // 返回配置对象。
}

/**
 * 读取本机实时可用 IPv4 网卡列表（SET-02）。
 * @returns 网卡信息数组。
 */
export async function fetchLanInterfacesApi(): Promise<LanNetworkInterface[]> {
  const res = await request('/api/lan/interfaces'); // 发起 GET 请求。
  const data = await readJson<{ interfaces: LanNetworkInterface[] }>(res, '读取本机网卡列表失败'); // 解析响应。
  return data.interfaces; // 返回网卡数组。
}

/**
 * 读取网络与设备诊断摘要（SET-02）。
 * @returns 诊断结果对象。
 */
export async function fetchLanDiagnosticsApi(): Promise<LanDiagnosticsResInfo> {
  const res = await request('/api/lan/diagnostics'); // 发起 GET 请求。
  const data = await readJson<{ diagnostics: LanDiagnosticsResInfo }>(res, '获取网络诊断失败'); // 解析诊断响应。
  return data.diagnostics; // 返回诊断对象。
}

/**
 * 查询通讯录中的全部局域网设备与联系人列表（LAN-01）。
 * @returns 设备对象数组。
 */
export async function fetchLanDevicesApi(): Promise<LanDevice[]> {
  const res = await request('/api/lan/devices'); // 发起 GET 请求。
  const data = await readJson<{ devices: LanDevice[] }>(res, '读取局域网设备列表失败'); // 解析响应。
  return data.devices; // 返回设备列表。
}

/**
 * 触发一次局域网 UDP 扫描并返回最新设备列表（LAN-05）。
 * @returns 扫描统计与最新设备数组。
 */
export async function scanLanDevicesApi(): Promise<{
  summary: { totalDevices: number; onlineDevices: number }; // 扫描后的总数与在线数。
  devices: LanDevice[]; // 最新设备列表。
}> {
  const res = await request('/api/lan/devices/scan', { method: 'POST' }); // 发起 POST 扫描请求。
  return readJson(res, '扫描局域网设备失败'); // 解析响应。
}

/**
 * 手动添加跨网段设备（LAN-04）。
 * @param params 目标 IPv4、端口与可选名称。
 * @returns 新建的设备对象。
 */
export async function addManualLanDeviceApi(params: AddManualDeviceReqParams): Promise<LanDevice> {
  const res = await request('/api/lan/devices/manual', { // 发起 POST 请求。
    method: 'POST', // 创建方法。
    body: JSON.stringify(params), // 序列化地址信息。
  });
  const data = await readJson<{ device: LanDevice }>(res, '手动添加设备失败'); // 解析结果或抛出 400 校验提示。
  return data.device; // 返回新建设备。
}

/**
 * 更新本地联系人备注、自定义分组、星标与屏蔽开关（LAN-03）。
 * @param deviceId 目标设备编号。
 * @param patch 本地维护字段补丁。
 * @returns 更新后的设备对象。
 */
export async function updateLanDeviceMetaApi(
  deviceId: string, // 设备编号。
  patch: UpdateLanDeviceMetaReqParams, // 本地维护补丁。
): Promise<LanDevice> {
  const res = await request(`/api/lan/devices/${encodeURIComponent(deviceId)}`, { // 发起 PUT 请求。
    method: 'PUT', // 更新方法。
    body: JSON.stringify(patch), // 序列化字段。
  });
  const data = await readJson<{ device: LanDevice }>(res, '更新联系人资料失败'); // 解析响应。
  return data.device; // 返回最新设备。
}

/**
 * 拉取全部未隐藏的局域网会话列表（MSG-01 / MSG-03）。
 * @returns 会话数组。
 */
export async function fetchLanConversationsApi(): Promise<LanConversation[]> {
  const res = await request('/api/lan/conversations'); // 发起 GET 请求。
  const data = await readJson<{ conversations: LanConversation[] }>(res, '拉取会话列表失败'); // 解析响应。
  return data.conversations; // 返回会话数组。
}

/**
 * 打开或恢复与指定联系人的私聊会话（保留原历史 MSG-04）。
 * @param peerDeviceId 目标联系人设备编号。
 * @returns 会话对象。
 */
export async function openDmConversationApi(peerDeviceId: string): Promise<LanConversation> {
  const res = await request('/api/lan/conversations/dm', { // 发起 POST 请求。
    method: 'POST', // 创建或恢复。
    body: JSON.stringify({ peerDeviceId }), // 传入对端 ID。
  });
  const data = await readJson<{ conversation: LanConversation }>(res, '打开私聊失败'); // 解析响应。
  return data.conversation; // 返回会话。
}

/**
 * 更新会话的置顶、免打扰、隐藏、未读数或独立草稿（MSG-02 / MSG-03 / MSG-04 / IN-04）。
 * @param conversationId 会话编号。
 * @param patch 更新补丁。
 * @returns 更新后的会话对象。
 */
export async function updateLanConversationApi(
  conversationId: string, // 会话 ID。
  patch: Partial<Pick<LanConversation, 'pinned' | 'muted' | 'hidden' | 'unreadCount' | 'draft' | 'title' | 'announcement'>>, // 更新字段。
): Promise<LanConversation> {
  const res = await request(`/api/lan/conversations/${encodeURIComponent(conversationId)}`, { // 发起 PUT 请求。
    method: 'PUT', // 更新方法。
    body: JSON.stringify(patch), // 序列化补丁。
  });
  const data = await readJson<{ conversation: LanConversation }>(res, '更新会话状态失败'); // 解析响应。
  return data.conversation; // 返回最新会话。
}

/**
 * 拉取指定会话的本地未删除消息列表。
 * @param conversationId 会话编号。
 * @returns 有序消息列表。
 */
export async function fetchConversationMessagesApi(conversationId: string): Promise<LanMessage[]> {
  const res = await request(`/api/lan/conversations/${encodeURIComponent(conversationId)}/messages`); // 发起 GET 请求。
  const data = await readJson<{ messages: LanMessage[] }>(res, '拉取聊天记录失败'); // 解析响应。
  return data.messages; // 返回消息列表。
}

/**
 * 在指定会话中发送一条消息（IN-02）。
 * @param conversationId 目标会话编号。
 * @param params 发送内容与元数据。
 * @returns 新建消息与更新后的会话。
 */
export async function sendConversationMessageApi(
  conversationId: string, // 目标会话 ID。
  params: SendLanMessageReqParams, // 消息体。
): Promise<{ message: LanMessage; conversation: LanConversation }> {
  const res = await request(`/api/lan/conversations/${encodeURIComponent(conversationId)}/messages`, { // 发起 POST 请求。
    method: 'POST', // 发送方法。
    body: JSON.stringify(params), // 序列化消息。
  });
  return readJson(res, '发送消息失败'); // 解析响应。
}

/**
 * 清空指定会话的本地聊天记录（保留文件传输队列 MSG-04）。
 * @param conversationId 目标会话编号。
 */
export async function clearConversationMessagesApi(conversationId: string): Promise<void> {
  const res = await request(`/api/lan/conversations/${encodeURIComponent(conversationId)}/messages`, { // 发起 DELETE 请求。
    method: 'DELETE', // 清空方法。
  });
  await readJson(res, '清空聊天记录失败'); // 校验响应。
}

/**
 * 切换单条消息的点赞状态（MSG-07）。
 * @param messageId 目标消息编号。
 * @returns 更新后的消息对象。
 */
export async function toggleMessageLikeApi(messageId: string): Promise<LanMessage> {
  const res = await request(`/api/lan/messages/${encodeURIComponent(messageId)}/like`, { method: 'POST' }); // 发起 POST 请求。
  const data = await readJson<{ message: LanMessage }>(res, '点赞操作失败'); // 解析响应。
  return data.message; // 返回最新消息。
}

/**
 * 切换单条消息的收藏状态（MSG-07）。
 * @param messageId 目标消息编号。
 * @returns 更新后的消息对象。
 */
export async function toggleMessageFavoriteApi(messageId: string): Promise<LanMessage> {
  const res = await request(`/api/lan/messages/${encodeURIComponent(messageId)}/favorite`, { method: 'POST' }); // 发起 POST 请求。
  const data = await readJson<{ message: LanMessage }>(res, '收藏操作失败'); // 解析响应。
  return data.message; // 返回最新消息。
}

/**
 * 撤回本人发送的非文件消息（MSG-10）。
 * @param messageId 目标消息编号。
 * @returns 撤回后的消息对象。
 */
export async function recallLanMessageApi(messageId: string): Promise<LanMessage> {
  const res = await request(`/api/lan/messages/${encodeURIComponent(messageId)}/recall`, { method: 'POST' }); // 发起 POST 请求。
  const data = await readJson<{ message: LanMessage }>(res, '撤回消息失败'); // 解析响应。
  return data.message; // 返回撤回后消息。
}

/**
 * 本地删除单条消息记录（MSG-10）。
 * @param messageId 目标消息编号。
 */
export async function deleteLocalLanMessageApi(messageId: string): Promise<void> {
  const res = await request(`/api/lan/messages/${encodeURIComponent(messageId)}`, { method: 'DELETE' }); // 发起 DELETE 请求。
  await readJson(res, '删除消息失败'); // 校验响应。
}

/**
 * 检索跨会话或会话内聊天记录（MSG-05 / MSG-06）。
 * @param params 检索过滤参数。
 * @returns 命中结果数组。
 */
export async function searchLanMessagesApi(params: {
  query?: string; // 搜索词。
  conversationId?: string; // 可选限定会话。
  kind?: LanMessageKind; // 可选消息类型。
  favorited?: boolean; // 可选仅收藏。
}): Promise<LanMessageSearchHit[]> {
  const searchParams = new URLSearchParams(); // 构造查询串。
  if (params.query) { // 附加关键词。
    searchParams.set('q', params.query);
  }
  if (params.conversationId) { // 附加会话编号。
    searchParams.set('conversationId', params.conversationId);
  }
  if (params.kind) { // 附加类型。
    searchParams.set('kind', params.kind);
  }
  if (params.favorited) { // 附加收藏过滤。
    searchParams.set('favorited', '1');
  }
  const res = await request(`/api/lan/messages/search?${searchParams.toString()}`); // 发起 GET 请求。
  const data = await readJson<{ hits: LanMessageSearchHit[] }>(res, '搜索聊天记录失败'); // 解析响应。
  return data.hits; // 返回命中列表。
}

/**
 * 拉取全部局域网文件直传任务列表（FILE-08）。
 * @returns 传输任务数组。
 */
export async function fetchLanTransfersApi(): Promise<LanFileTransfer[]> {
  const res = await request('/api/lan/transfers'); // 发起 GET 请求。
  const data = await readJson<{ transfers: LanFileTransfer[] }>(res, '读取文件传输列表失败'); // 解析响应。
  return data.transfers; // 返回数组。
}

/**
 * 创建文件或文件夹直传任务并同步生成聊天文件卡片（FILE-01 / FILE-02）。
 * @param params 创建参数。
 * @param source 已确认的文件或按清单顺序合并的二进制流。
 * @returns 新建传输任务对象。
 */
export async function createLanTransferApi(params: CreateLanTransferReqParams, source: Blob): Promise<LanFileTransfer> {
  const res = await request('/api/lan/transfers', { // 发起 POST 请求。
    method: 'POST', // 创建方法。
    body: JSON.stringify(params), // 序列化参数。
  });
  const data = await readJson<{ transfer: LanFileTransfer }>(res, '发起文件传输失败'); // 解析响应。
  const uploaded = await request('/api/lan/transfers/' + encodeURIComponent(data.transfer.id) + '/source', { // 绑定任务并传输真实字节。
    method: 'POST', // 单独传输二进制文件。
    headers: { 'Content-Type': 'application/octet-stream' }, // 避免当作 JSON 解析。
    body: source, // 浏览器流式提供已确认内容。
  });
  const result = await readJson<{ transfer: LanFileTransfer }>(uploaded, '文件上传失败'); // transfer 为本机最新任务。
  return result.transfer; // 不使用上传前的旧状态。
}

/**
 * 批量接收全部待接收文件任务（FILE-04）。
 * @returns 接收数量与最新任务列表。
 */
export async function acceptAllLanTransfersApi(): Promise<{ acceptedCount: number; transfers: LanFileTransfer[] }> {
  const res = await request('/api/lan/transfers/accept-all', { method: 'POST' }); // 发起批量接收请求。
  return readJson(res, '批量接收文件失败'); // 解析响应。
}

/**
 * 执行单条文件传输任务状态机动作（FILE-03 ~ FILE-08）。
 * @param id 任务编号。
 * @param action 目标动作。
 * @param options 附加参数（另存为路径、进度、错误信息）。
 * @returns 更新后的任务对象。
 */
export async function applyLanTransferActionApi(
  id: string, // 任务 ID。
  action: 'accept' | 'reject' | 'pause' | 'resume' | 'cancel' | 'retry' | 'progress' | 'fail' | 'toggle_favorite', // 状态机动作。
  options?: { savePath?: string; transferredBytes?: number; errorMessage?: string }, // 可选参数。
): Promise<LanFileTransfer> {
  const res = await request(`/api/lan/transfers/${encodeURIComponent(id)}/action`, { // 发起 POST 请求。
    method: 'POST', // 动作提交。
    body: JSON.stringify({ action, ...options }), // 序列化载荷。
  });
  const data = await readJson<{ transfer: LanFileTransfer }>(res, '更新传输状态失败'); // 解析响应。
  return data.transfer; // 返回更新后任务。
}

/** 创建局域网群聊（LAN-07）。 */
export async function createLanGroupApi(params: CreateLanGroupReqParams): Promise<LanConversation> {
  const res = await request('/api/lan/groups', { method: 'POST', body: JSON.stringify(params) }); // 发起建群请求。
  const data = await readJson<{ conversation: LanConversation }>(res, '创建群聊失败'); // 解析响应。
  return data.conversation; // 返回群会话。
}

/** 更新群聊名称、公告或成员列表（LAN-08）。 */
export async function updateLanGroupApi(groupId: string, patch: UpdateLanGroupReqParams): Promise<LanConversation> {
  const res = await request(`/api/lan/groups/${encodeURIComponent(groupId)}`, { method: 'PUT', body: JSON.stringify(patch) }); // 提交群设置。
  const data = await readJson<{ conversation: LanConversation }>(res, '更新群设置失败'); // 解析响应。
  return data.conversation; // 返回最新群会话。
}

/** 退出群聊（LAN-08）。 */
export async function leaveLanGroupApi(groupId: string): Promise<void> {
  const res = await request(`/api/lan/groups/${encodeURIComponent(groupId)}/leave`, { method: 'POST' }); // 提交退群。
  await readJson(res, '退出群聊失败'); // 校验响应。
}

/** 逐人独立群发（不建群 LAN-09）。 */
export async function sendMassDirectApi(params: MassSendReqParams): Promise<{ sentCount: number; conversationIds: string[] }> {
  const res = await request('/api/lan/mass-send', { method: 'POST', body: JSON.stringify(params) }); // 发起独立群发。
  return readJson(res, '独立群发失败'); // 返回分发统计。
}

/** 向全部在线/忙碌设备发送局域网广播（LAN-10）。 */
export async function sendLanBroadcastApi(params: BroadcastReqParams): Promise<{ sentCount: number; conversationIds: string[] }> {
  const res = await request('/api/lan/broadcast', { method: 'POST', body: JSON.stringify(params) }); // 发起广播。
  return readJson(res, '局域网广播失败'); // 返回分发统计。
}

/** 查询有效局域网共享列表（FILE-09 / FILE-10）。 */
export async function fetchLanSharesApi(ownerDeviceId?: string): Promise<LanFileShare[]> {
  const query = ownerDeviceId ? `?ownerDeviceId=${encodeURIComponent(ownerDeviceId)}` : ''; // 可选按人过滤。
  const res = await request(`/api/lan/shares${query}`); // 发起 GET 请求。
  const data = await readJson<{ shares: LanFileShare[] }>(res, '读取共享列表失败'); // 解析响应。
  return data.shares; // 返回共享数组。
}

/** 发布文件或目录共享（FILE-09）。 */
export async function createLanShareApi(params: CreateLanShareReqParams): Promise<LanFileShare> {
  const res = await request('/api/lan/shares', { method: 'POST', body: JSON.stringify(params) }); // 发起发布请求。
  const data = await readJson<{ share: LanFileShare }>(res, '发布共享失败'); // 解析响应。
  return data.share; // 返回新建共享。
}

/** 撤销指定共享（FILE-09）。 */
export async function revokeLanShareApi(shareId: string): Promise<void> {
  const res = await request(`/api/lan/shares/${encodeURIComponent(shareId)}`, { method: 'DELETE' }); // 发起撤销请求。
  await readJson(res, '撤销共享失败'); // 校验响应。
}

/** 下载指定共享并生成接收任务与私聊文件卡（FILE-10 / E2E-05）。 */
export async function downloadLanShareApi(shareId: string): Promise<LanFileTransfer> {
  const res = await request(`/api/lan/shares/${encodeURIComponent(shareId)}/download`, { method: 'POST' }); // 发起下载请求。
  const data = await readJson<{ transfer: LanFileTransfer }>(res, '下载共享失败'); // 解析响应。
  return data.transfer; // 返回接收任务。
}
