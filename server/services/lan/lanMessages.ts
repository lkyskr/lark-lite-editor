/** 局域网消息、会话管理、撤回删除与历史检索的 SQLite 持久化服务（阶段 C / 预留阶段 E 群聊字段）。 */
import crypto from 'node:crypto'; // 生成全局唯一消息与群聊编号。
import type { DatabaseSync } from 'node:sqlite'; // 原生 SQLite 连接类型。
import { getDb, runInTransaction } from '../../db/connection'; // 唯一连接与同步事务。
import type {
  LanConversation,
  LanConversationKind,
  LanMessage,
  LanMessageKind,
  LanMessageMeta,
  LanMessageSearchHit,
  LanMessageStatus,
  SendLanMessageReqParams,
} from '../../../src/types/lan'; // 引入共享消息与会话类型。
import { getLanSettings, LanValidationError, listLanDevices } from './lanStore'; // 复用本机身份与设备信息。

/** 内置文件传输助手固定会话编号（MSG-12）。 */
export const ASSISTANT_CONVERSATION_ID = 'assistant:self'; // 文件传输助手唯一会话 ID。

/**
 * 在数据库迁移事务内创建会话表与消息表（向后兼容旧库）。
 * @param db 当前事务数据库连接。
 */
export function migrateLanMessageSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS lan_conversations (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL DEFAULT 'dm',
      title TEXT NOT NULL,
      peer_device_id TEXT DEFAULT NULL,
      announcement TEXT NOT NULL DEFAULT '',
      member_ids TEXT NOT NULL DEFAULT '[]',
      member_version INTEGER NOT NULL DEFAULT 1,
      pinned INTEGER NOT NULL DEFAULT 0,
      muted INTEGER NOT NULL DEFAULT 0,
      hidden INTEGER NOT NULL DEFAULT 0,
      unread_count INTEGER NOT NULL DEFAULT 0,
      draft TEXT NOT NULL DEFAULT '',
      last_message_preview TEXT NOT NULL DEFAULT '',
      last_message_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_lan_conv_sort ON lan_conversations (hidden, pinned DESC, last_message_at DESC);
    CREATE TABLE IF NOT EXISTS lan_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      sender_device_id TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      is_self INTEGER NOT NULL DEFAULT 1,
      kind TEXT NOT NULL DEFAULT 'text',
      content TEXT NOT NULL DEFAULT '',
      meta_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'delivered',
      liked INTEGER NOT NULL DEFAULT 0,
      favorited INTEGER NOT NULL DEFAULT 0,
      recalled_at INTEGER DEFAULT NULL,
      deleted_local INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_lan_msg_conv_seq ON lan_messages (conversation_id, deleted_local, seq ASC);
    CREATE INDEX IF NOT EXISTS idx_lan_msg_kind ON lan_messages (conversation_id, kind, deleted_local);
  `); // 创建表与复合索引。
}

/**
 * 确保内置「文件传输助手」会话存在（MSG-12）。
 * @param db 当前 SQLite 连接。
 */
function ensureAssistantConversation(db: DatabaseSync): void {
  const exists = db.prepare('SELECT id FROM lan_conversations WHERE id = ?').get(ASSISTANT_CONVERSATION_ID) as { id?: string } | undefined; // 查询助手是否存在。
  if (exists) { // 已存在直接返回。
    return; // 幂等跳过。
  }
  const now = Date.now(); // 当前时间。
  db.prepare( // 写入内置文件传输助手会话。
    `INSERT INTO lan_conversations
     (id, kind, title, peer_device_id, announcement, member_ids, member_version, pinned, muted, hidden, unread_count, draft, last_message_preview, last_message_at, created_at, updated_at)
     VALUES (?, 'assistant', '文件传输助手', NULL, '', '[]', 1, 0, 0, 0, 0, '', '可在此向自己发送文本与文件备忘', ?, ?, ?)`,
  ).run(ASSISTANT_CONVERSATION_ID, now, now, now);
}

/**
 * 安全反序列化消息扩展元数据 JSON。
 * @param raw JSON 字符串。
 * @returns 解析后的元数据对象。
 */
function parseMessageMeta(raw: unknown): LanMessageMeta {
  if (typeof raw !== 'string' || !raw) { // 空值返回空对象。
    return {}; // 兜底空元数据。
  }
  try { // 容错解析。
    const parsed = JSON.parse(raw) as LanMessageMeta; // 解析对象。
    return parsed && typeof parsed === 'object' ? parsed : {}; // 收窄为对象。
  } catch { // 损坏 JSON 兜底。
    return {}; // 防止读取崩溃。
  }
}

/**
 * 将数据库行映射为标准 LanConversation 对象。
 * @param row 数据库行。
 * @param hasFiles 历史消息中是否包含文件消息。
 * @returns 标准化会话对象。
 */
function mapConversationRow(row: Record<string, unknown>, hasFiles: boolean): LanConversation {
  let memberIds: string[] = []; // 解析群成员列表。
  try { // 容错解析 JSON 数组。
    const parsed = JSON.parse(String(row.member_ids ?? '[]')) as unknown; // 反序列化。
    if (Array.isArray(parsed)) { // 仅保留字符串元素。
      memberIds = parsed.filter((id): id is string => typeof id === 'string'); // 类型收窄。
    }
  } catch { // 解析失败兜底空数组。
    memberIds = []; // 兜底。
  }
  const rawKind = String(row.kind ?? 'dm'); // 读取会话类型。
  const kind: LanConversationKind = rawKind === 'group' || rawKind === 'assistant' ? rawKind : 'dm'; // 归一化类型。
  return { // 返回完整会话对象。
    id: String(row.id ?? ''), // 会话 ID。
    kind, // 会话类型。
    title: String(row.title ?? '未命名会话'), // 展示标题。
    peerDeviceId: row.peer_device_id ? String(row.peer_device_id) : null, // 对端设备 ID。
    announcement: String(row.announcement ?? ''), // 群公告。
    memberIds, // 成员列表。
    memberVersion: Number(row.member_version ?? 1), // 成员版本。
    pinned: Number(row.pinned ?? 0) === 1, // 置顶状态。
    muted: Number(row.muted ?? 0) === 1, // 免打扰状态。
    hidden: Number(row.hidden ?? 0) === 1, // 隐藏状态。
    unreadCount: Number(row.unread_count ?? 0), // 未读计数。
    draft: String(row.draft ?? ''), // 独立草稿。
    hasFiles, // 是否含历史文件。
    lastMessagePreview: String(row.last_message_preview ?? ''), // 最新摘要。
    lastMessageAt: Number(row.last_message_at ?? 0), // 最近活动时间。
    createdAt: Number(row.created_at ?? 0), // 创建时间。
    updatedAt: Number(row.updated_at ?? 0), // 更新时间。
  };
}

/**
 * 将数据库行映射为标准 LanMessage 对象。
 * @param row 数据库行。
 * @returns 标准化消息对象。
 */
function mapMessageRow(row: Record<string, unknown>): LanMessage {
  const rawKind = String(row.kind ?? 'text'); // 读取类型。
  const validKinds: LanMessageKind[] = ['text', 'file', 'image', 'task_card', 'doc_card', 'merged', 'broadcast', 'nudge']; // 合法类型表。
  const kind: LanMessageKind = validKinds.includes(rawKind as LanMessageKind) ? (rawKind as LanMessageKind) : 'text'; // 归一化类型。
  const rawStatus = String(row.status ?? 'delivered'); // 读取投递状态。
  const validStatuses: LanMessageStatus[] = ['pending', 'sending', 'delivered', 'waiting_online', 'failed', 'recalled']; // 合法状态表。
  const status: LanMessageStatus = validStatuses.includes(rawStatus as LanMessageStatus) ? (rawStatus as LanMessageStatus) : 'delivered'; // 归一化状态。
  return { // 返回完整消息实体。
    id: String(row.id ?? ''), // 消息编号。
    conversationId: String(row.conversation_id ?? ''), // 所属会话。
    seq: Number(row.seq ?? 0), // 会话内递增序号。
    senderDeviceId: String(row.sender_device_id ?? ''), // 发送方设备 ID。
    senderName: String(row.sender_name ?? ''), // 发送方名称。
    isSelf: Number(row.is_self ?? 0) === 1, // 是否本人。
    kind, // 类型。
    content: String(row.content ?? ''), // 正文。
    meta: parseMessageMeta(row.meta_json), // 扩展元数据。
    status, // 投递状态。
    liked: Number(row.liked ?? 0) === 1, // 是否点赞。
    favorited: Number(row.favorited ?? 0) === 1, // 是否收藏。
    recalledAt: row.recalled_at !== null && row.recalled_at !== undefined ? Number(row.recalled_at) : null, // 撤回时刻。
    createdAt: Number(row.created_at ?? 0), // 发送时刻。
  };
}

/**
 * 生成用于会话列表显示的简短消息摘要文本。
 * @param kind 消息类型。
 * @param content 正文文本。
 * @param meta 扩展元数据。
 * @returns 简短摘要字符串。
 */
function buildMessagePreview(kind: LanMessageKind, content: string, meta?: LanMessageMeta): string {
  if (kind === 'file') { // 文件卡片摘要。
    return `[文件] ${content || '未命名文件'}`; // 标注文件类型。
  }
  if (kind === 'image') { // 图片摘要。
    return meta?.imageCaption ? `[图片] ${meta.imageCaption}` : '[图片]'; // 带标注时附摘要。
  }
  if (kind === 'task_card') { // 任务卡摘要。
    return `[任务] ${meta?.taskTitle || content}`; // 标注任务卡。
  }
  if (kind === 'doc_card') { // 文档卡摘要。
    return `[文档] ${meta?.docTitle || content}`; // 标注文档卡。
  }
  if (kind === 'merged') { // 合并转发摘要。
    return `[聊天记录] ${content || '多条消息'}`; // 标注合并转发。
  }
  if (kind === 'broadcast') { // 局域网广播摘要。
    return `[广播] ${content}`; // 标注广播标记。
  }
  if (kind === 'nudge') { // 窗口震动摘要。
    return '[窗口震动]'; // 震动提示。
  }
  return content.replace(/\s+/g, ' ').trim().slice(0, 60); // 普通文本折叠空白并截断。
}

/**
 * 查询全部未隐藏会话列表（置顶区在前，同分区按最近活动时间倒序 MSG-01 / MSG-03）。
 * @returns 有序会话对象数组。
 */
export function listConversations(): LanConversation[] {
  const db = getDb(); // 获取连接。
  ensureAssistantConversation(db); // 保证内置文件传输助手存在。
  const fileConvRows = db.prepare( // 查询历史上存在未删除文件消息的会话集合（MSG-01）。
    "SELECT DISTINCT conversation_id FROM lan_messages WHERE deleted_local = 0 AND kind = 'file'",
  ).all() as Array<{ conversation_id?: string }>;
  const hasFilesSet = new Set(fileConvRows.map((row) => String(row.conversation_id ?? ''))); // 构建查找集合。
  const rows = db.prepare( // 查询所有未隐藏会话，置顶优先、最新消息优先。
    `SELECT id, kind, title, peer_device_id, announcement, member_ids, member_version, pinned, muted, hidden, unread_count, draft, last_message_preview, last_message_at, created_at, updated_at
     FROM lan_conversations
     WHERE hidden = 0
     ORDER BY pinned DESC, last_message_at DESC, created_at DESC`,
  ).all() as Array<Record<string, unknown>>;
  return rows.map((row) => mapConversationRow(row, hasFilesSet.has(String(row.id ?? '')))); // 映射返回。
}

/**
 * 获取或创建与指定联系人的私聊会话（若此前被隐藏则恢复显示且完整保留原历史 MSG-04）。
 * @param peerDeviceId 对端设备编号。
 * @returns 会话实体。
 */
export function ensureDmConversation(peerDeviceId: string): LanConversation {
  return runInTransaction((db) => { // 原子创建或恢复会话。
    ensureAssistantConversation(db); // 确保助手存在。
    const devices = listLanDevices(); // 读取设备列表。
    const peer = devices.find((item) => item.deviceId === peerDeviceId); // 查找目标联系人。
    if (!peer) { // 目标设备不存在。
      throw new LanValidationError('目标联系人不存在'); // 抛出 400 校验异常。
    }
    const convId = `dm:${peer.deviceId}`; // 稳定私聊会话编号。
    const title = peer.remark.trim() || peer.displayName; // 优先使用本地备注。
    const now = Date.now(); // 当前时间。
    const existing = db.prepare('SELECT * FROM lan_conversations WHERE id = ?').get(convId) as Record<string, unknown> | undefined; // 查询是否已有记录。
    if (existing) { // 已存在：解除隐藏并同步最新名称，保留全部历史消息。
      db.prepare('UPDATE lan_conversations SET hidden = 0, title = ?, updated_at = ? WHERE id = ?').run(title, now, convId); // 恢复显示。
      const refreshed = db.prepare('SELECT * FROM lan_conversations WHERE id = ?').get(convId) as Record<string, unknown>; // 重读记录。
      const hasFileRow = db.prepare("SELECT 1 FROM lan_messages WHERE conversation_id = ? AND deleted_local = 0 AND kind = 'file' LIMIT 1").get(convId); // 检查历史文件。
      return mapConversationRow(refreshed, Boolean(hasFileRow)); // 返回恢复后的会话。
    }
    db.prepare( // 首次建立私聊会话。
      `INSERT INTO lan_conversations
       (id, kind, title, peer_device_id, announcement, member_ids, member_version, pinned, muted, hidden, unread_count, draft, last_message_preview, last_message_at, created_at, updated_at)
       VALUES (?, 'dm', ?, ?, '', '[]', 1, 0, 0, 0, 0, '', '', ?, ?, ?)`,
    ).run(convId, title, peer.deviceId, now, now, now);
    const created = db.prepare('SELECT * FROM lan_conversations WHERE id = ?').get(convId) as Record<string, unknown>; // 读取新会话。
    return mapConversationRow(created, false); // 返回新建会话。
  });
}

/**
 * 更新会话状态（置顶、免打扰、隐藏、未读数、独立草稿 MSG-02 / MSG-03 / MSG-04 / IN-04）。
 * @param conversationId 目标会话编号。
 * @param patch 待更新字段。
 * @returns 更新后的会话对象，不存在时返回 null。
 */
export function updateConversation(
  conversationId: string, // 目标会话 ID。
  patch: Partial<Pick<LanConversation, 'pinned' | 'muted' | 'hidden' | 'unreadCount' | 'draft' | 'title' | 'announcement'>>, // 局部补丁。
): LanConversation | null {
  const db = getDb(); // 获取连接。
  const row = db.prepare('SELECT * FROM lan_conversations WHERE id = ?').get(conversationId) as Record<string, unknown> | undefined; // 查询原会话。
  if (!row) { // 不存在返回空。
    return null; // 404。
  }
  const hasFileRow = db.prepare("SELECT 1 FROM lan_messages WHERE conversation_id = ? AND deleted_local = 0 AND kind = 'file' LIMIT 1").get(conversationId); // 检查文件标记。
  const existing = mapConversationRow(row, Boolean(hasFileRow)); // 映射原对象。
  const nextPinned = patch.pinned !== undefined ? Boolean(patch.pinned) : existing.pinned; // 置顶。
  const nextMuted = patch.muted !== undefined ? Boolean(patch.muted) : existing.muted; // 免打扰。
  const nextHidden = patch.hidden !== undefined ? Boolean(patch.hidden) : existing.hidden; // 隐藏。
  const nextUnread = patch.unreadCount !== undefined ? Math.max(0, Math.floor(Number(patch.unreadCount))) : existing.unreadCount; // 未读数非负取整。
  const nextDraft = patch.draft !== undefined ? String(patch.draft).slice(0, 4000) : existing.draft; // 独立草稿。
  const nextTitle = patch.title !== undefined ? (String(patch.title).trim() || existing.title) : existing.title; // 标题。
  const nextAnnouncement = patch.announcement !== undefined ? String(patch.announcement).slice(0, 500) : existing.announcement; // 群公告。
  const now = Date.now(); // 更新时间。

  db.prepare( // 写入更新字段。
    `UPDATE lan_conversations
     SET pinned = ?, muted = ?, hidden = ?, unread_count = ?, draft = ?, title = ?, announcement = ?, updated_at = ?
     WHERE id = ?`,
  ).run(nextPinned ? 1 : 0, nextMuted ? 1 : 0, nextHidden ? 1 : 0, nextUnread, nextDraft, nextTitle, nextAnnouncement, now, conversationId);

  return { // 返回更新后的会话对象。
    ...existing, // 保留未改字段。
    pinned: nextPinned,
    muted: nextMuted,
    hidden: nextHidden,
    unreadCount: nextUnread,
    draft: nextDraft,
    title: nextTitle,
    announcement: nextAnnouncement,
    updatedAt: now,
  };
}

/**
 * 读取指定会话的本地未删除消息列表（按本地递增 seq 升序）。
 * @param conversationId 目标会话编号。
 * @returns 有序消息列表。
 */
export function listConversationMessages(conversationId: string): LanMessage[] {
  const db = getDb(); // 获取连接。
  const rows = db.prepare( // 按会话内递增序号升序查询。
    `SELECT id, conversation_id, seq, sender_device_id, sender_name, is_self, kind, content, meta_json, status, liked, favorited, recalled_at, created_at
     FROM lan_messages
     WHERE conversation_id = ? AND deleted_local = 0
     ORDER BY seq ASC, created_at ASC`,
  ).all(conversationId) as Array<Record<string, unknown>>;
  return rows.map(mapMessageRow); // 映射返回。
}

/**
 * 在指定会话中发送一条本地消息（自动校验非空文本、清空当前草稿并更新会话摘要 IN-02 / IN-04 / MSG-03）。
 * @param conversationId 目标会话编号。
 * @param input 发送参数。
 * @returns 新建消息与更新后的会话对象。
 */
export function sendConversationMessage(
  conversationId: string, // 目标会话编号。
  input: SendLanMessageReqParams, // 发送参数。
  connection?: DatabaseSync, // 文件任务创建时复用外层事务，省略时独立提交。
): { message: LanMessage; conversation: LanConversation } {
  return withMessageTransaction(connection, (db) => { // db 为当前事务连接，消息与卡片一起提交。
    ensureAssistantConversation(db); // 确保助手存在。
    const convRow = db.prepare('SELECT * FROM lan_conversations WHERE id = ?').get(conversationId) as Record<string, unknown> | undefined; // 查询会话。
    if (!convRow) { // 会话不存在拦截。
      throw new LanValidationError('目标会话不存在'); // 抛出 400。
    }
    const kind: LanMessageKind = input.kind ?? 'text'; // 默认文本消息。
    const rawContent = String(input.content ?? ''); // 读取正文。
    if (kind === 'text' && rawContent.trim().length === 0) { // 纯空白文本不可发送（IN-02）。
      throw new LanValidationError('消息内容不能为空'); // 拦截空消息。
    }
    const self = getLanSettings(); // 读取本机身份。
    const peerDeviceId = convRow.peer_device_id ? String(convRow.peer_device_id) : null; // 读取对端设备 ID。
    let status: LanMessageStatus = peerDeviceId && kind !== 'file' ? 'pending' : 'delivered'; // 私聊等待对端回执，文件卡片由传输队列独立跟踪。
    if (peerDeviceId) { // 私聊检查对端是否离线，离线时标记等待上线（LAN-05）。
      const peerRow = db.prepare('SELECT status FROM lan_devices WHERE device_id = ?').get(peerDeviceId) as { status?: string } | undefined; // 查询对端状态。
      if (peerRow?.status === 'offline') { // 对端离线则留在本机待补发。
        status = 'waiting_online'; // 等待上线状态。
      }
    }
    const maxSeqRow = db.prepare('SELECT MAX(seq) AS max_seq FROM lan_messages WHERE conversation_id = ?').get(conversationId) as { max_seq?: number } | undefined; // 读取会话最大序号。
    const nextSeq = Number(maxSeqRow?.max_seq ?? 0) + 1; // 单调递增序号。
    const now = Date.now(); // 当前时间。
    const messageId = `msg_${now.toString(36)}_${crypto.randomUUID().slice(0, 8)}`; // 生成唯一消息编号。
    const meta: LanMessageMeta = input.meta ?? {}; // 扩展元数据。
    const preview = buildMessagePreview(kind, rawContent, meta); // 计算会话摘要。

    db.prepare( // 写入消息记录。
      `INSERT INTO lan_messages
       (id, conversation_id, seq, sender_device_id, sender_name, is_self, kind, content, meta_json, status, liked, favorited, recalled_at, deleted_local, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 0, 0, NULL, 0, ?)`,
    ).run(
      messageId,
      conversationId,
      nextSeq,
      self.deviceId,
      self.displayName,
      kind,
      rawContent,
      JSON.stringify(meta),
      status,
      now,
    );

    db.prepare( // 更新会话最近活动时间、摘要并清空当前会话草稿（不影响其他会话草稿 IN-04）。
      `UPDATE lan_conversations
       SET hidden = 0, draft = '', last_message_preview = ?, last_message_at = ?, updated_at = ?
       WHERE id = ?`,
    ).run(preview, now, now, conversationId);

    const updatedConvRow = db.prepare('SELECT * FROM lan_conversations WHERE id = ?').get(conversationId) as Record<string, unknown>; // 读取更新后的会话。
    const hasFileRow = db.prepare("SELECT 1 FROM lan_messages WHERE conversation_id = ? AND deleted_local = 0 AND kind = 'file' LIMIT 1").get(conversationId); // 计算文件标记。
    const msgRow = db.prepare('SELECT * FROM lan_messages WHERE id = ?').get(messageId) as Record<string, unknown>; // 读取新消息。
    return { // 返回新消息与更新后的会话。
      message: mapMessageRow(msgRow),
      conversation: mapConversationRow(updatedConvRow, Boolean(hasFileRow)),
    };
  });
}

/**
 * 接收对端推送的消息并按 (senderDeviceId, id) 幂等去重，防止确认丢失重发产生重复消息（阶段 C 可靠投递）。
 * @param input 对端投递载荷。
 * @returns 去重后的消息对象与是否首次落库标记。
 */
export function receivePeerMessage(input: {
  id: string; // 对端消息唯一编号。
  conversationId: string; // 目标会话 ID。
  senderDeviceId: string; // 发送设备 ID。
  senderName: string; // 发送人名称。
  kind?: LanMessageKind; // 消息类型。
  content: string; // 正文。
  meta?: LanMessageMeta; // 元数据。
  createdAt?: number; // 发送时间。
}, connection?: DatabaseSync): { message: LanMessage; duplicate: boolean } { // connection 为可选外层事务连接。
  return withMessageTransaction(connection, (db) => { // db 为当前事务连接，幂等写入接收卡。
    const existingRow = db.prepare( // 按消息编号与发送方查重。
      'SELECT * FROM lan_messages WHERE id = ? AND sender_device_id = ?',
    ).get(input.id, input.senderDeviceId) as Record<string, unknown> | undefined;
    if (existingRow) { // 重复投递直接返回原消息，不重复计数未读。
      return { message: mapMessageRow(existingRow), duplicate: true }; // 幂等返回。
    }
    const now = input.createdAt ?? Date.now(); // 记录时间。
    const convRow = db.prepare('SELECT * FROM lan_conversations WHERE id = ?').get(input.conversationId) as Record<string, unknown> | undefined; // 检查会话存在。
    if (!convRow) { // 自动建立私聊会话。
      db.prepare(
        `INSERT INTO lan_conversations
         (id, kind, title, peer_device_id, announcement, member_ids, member_version, pinned, muted, hidden, unread_count, draft, last_message_preview, last_message_at, created_at, updated_at)
         VALUES (?, 'dm', ?, ?, '', '[]', 1, 0, 0, 0, 0, '', '', ?, ?, ?)`,
      ).run(input.conversationId, input.senderName, input.senderDeviceId, now, now, now);
    }
    const maxSeqRow = db.prepare('SELECT MAX(seq) AS max_seq FROM lan_messages WHERE conversation_id = ?').get(input.conversationId) as { max_seq?: number } | undefined; // 递增本地序号。
    const nextSeq = Number(maxSeqRow?.max_seq ?? 0) + 1; // 计算序号。
    const kind: LanMessageKind = input.kind ?? 'text'; // 类型。
    const meta: LanMessageMeta = input.meta ?? {}; // 元数据。
    const preview = buildMessagePreview(kind, input.content, meta); // 摘要。

    db.prepare( // 插入接收消息。
      `INSERT INTO lan_messages
       (id, conversation_id, seq, sender_device_id, sender_name, is_self, kind, content, meta_json, status, liked, favorited, recalled_at, deleted_local, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, 'delivered', 0, 0, NULL, 0, ?)`,
    ).run(input.id, input.conversationId, nextSeq, input.senderDeviceId, input.senderName, kind, input.content, JSON.stringify(meta), now);

    db.prepare( // 递增未读计数并置顶最近活动时间。
      `UPDATE lan_conversations
       SET hidden = 0, unread_count = unread_count + 1, last_message_preview = ?, last_message_at = ?, updated_at = ?
       WHERE id = ?`,
    ).run(preview, now, now, input.conversationId);

    const inserted = db.prepare('SELECT * FROM lan_messages WHERE id = ?').get(input.id) as Record<string, unknown>; // 读取新行。
    return { message: mapMessageRow(inserted), duplicate: false }; // 返回首次落库结果。
  });
}

/**
 * 清空指定会话的本地聊天记录（不删除文件传输队列记录 MSG-04）。
 * @param conversationId 目标会话编号。
 */
export function clearConversationMessages(conversationId: string): void {
  runInTransaction((db) => { // 原子清空消息并重置摘要。
    db.prepare('UPDATE lan_messages SET deleted_local = 1 WHERE conversation_id = ?').run(conversationId); // 软删本地记录。
    db.prepare("UPDATE lan_conversations SET last_message_preview = '', unread_count = 0, updated_at = ? WHERE id = ?").run(Date.now(), conversationId); // 清空摘要与未读。
  });
}

/**
 * 切换单条消息的点赞或收藏标记（MSG-07）。
 * @param messageId 目标消息编号。
 * @param field 要翻转的字段（liked 或 favorited）。
 * @returns 更新后的消息，不存在返回 null。
 */
export function toggleMessageFlag(messageId: string, field: 'liked' | 'favorited'): LanMessage | null {
  const db = getDb(); // 获取连接。
  const row = db.prepare('SELECT * FROM lan_messages WHERE id = ? AND deleted_local = 0').get(messageId) as Record<string, unknown> | undefined; // 查询原消息。
  if (!row) { // 不存在。
    return null; // 返回空。
  }
  const existing = mapMessageRow(row); // 映射对象。
  const nextVal = field === 'liked' ? !existing.liked : !existing.favorited; // 翻转状态。
  const column = field === 'liked' ? 'liked' : 'favorited'; // 白名单列名。
  db.prepare(`UPDATE lan_messages SET ${column} = ? WHERE id = ?`).run(nextVal ? 1 : 0, messageId); // 落库更新。
  return { ...existing, [field]: nextVal }; // 返回最新消息。
}

/**
 * 撤回本人发送的非文件消息（MSG-10）：清空原内容并标注已撤回。
 * @param messageId 目标消息编号。
 * @returns 撤回后的消息对象。
 */
export function recallConversationMessage(messageId: string): LanMessage {
  return runInTransaction((db) => { // 原子撤回并更新会话摘要。
    const row = db.prepare('SELECT * FROM lan_messages WHERE id = ? AND deleted_local = 0').get(messageId) as Record<string, unknown> | undefined; // 查询消息。
    if (!row) { // 不存在。
      throw new LanValidationError('消息不存在或已删除'); // 抛出异常。
    }
    const existing = mapMessageRow(row); // 映射对象。
    if (!existing.isSelf) { // 仅本人消息可撤回。
      throw new LanValidationError('只能撤回自己发送的消息'); // 拦截他人消息。
    }
    if (existing.kind === 'file') { // 文件消息不支持撤回（MSG-10）。
      throw new LanValidationError('文件消息不支持撤回，请前往文件中心取消传输'); // 拦截文件消息。
    }
    const now = Date.now(); // 撤回时间戳。
    db.prepare("UPDATE lan_messages SET content = '', meta_json = '{}', status = 'recalled', recalled_at = ? WHERE id = ?").run(now, messageId); // 清空原正文。
    db.prepare("UPDATE lan_conversations SET last_message_preview = '你撤回了一条消息', updated_at = ? WHERE id = ?").run(now, existing.conversationId); // 更新摘要。
    const updated = db.prepare('SELECT * FROM lan_messages WHERE id = ?').get(messageId) as Record<string, unknown>; // 重读记录。
    return mapMessageRow(updated); // 返回撤回后消息。
  });
}

/**
 * 本地删除单条消息（仅从本机视图隐藏，不产生远端删除指令 MSG-10）。
 * @param messageId 目标消息编号。
 */
export function deleteLocalMessage(messageId: string): void {
  const db = getDb(); // 获取连接。
  db.prepare('UPDATE lan_messages SET deleted_local = 1 WHERE id = ?').run(messageId); // 仅标记本机删除。
}

/**
 * 按关键词、会话范围、消息类型或收藏状态检索本地聊天记录（MSG-05 / MSG-06）。
 * @param params 检索参数。
 * @returns 命中结果列表（含所属会话标题与消息实体）。
 */
export function searchLanMessages(params: {
  query?: string; // 可选关键词。
  conversationId?: string; // 可选限定单个会话。
  kind?: LanMessageKind; // 可选限定消息类型。
  onlyFavorited?: boolean; // 可选仅查收藏。
  limit?: number; // 返回条数上限，默认 50。
}): LanMessageSearchHit[] {
  const db = getDb(); // 获取连接。
  const conditions: string[] = ['m.deleted_local = 0', "m.status != 'recalled'"]; // 排除已删除和已撤回消息。
  const values: Array<string | number> = []; // 参数绑定数组。
  if (params.conversationId) { // 限定会话内搜索。
    conditions.push('m.conversation_id = ?');
    values.push(params.conversationId);
  }
  if (params.kind) { // 按消息类型筛选（文件/图片/文档等）。
    conditions.push('m.kind = ?');
    values.push(params.kind);
  }
  if (params.onlyFavorited) { // 仅查已收藏消息。
    conditions.push('m.favorited = 1');
  }
  const trimmed = (params.query ?? '').trim(); // 规范化关键词。
  if (trimmed) { // 模糊匹配正文、发送者姓名或元数据文本（文件名/卡片标题）。
    const pattern = `%${trimmed}%`; // 构造 LIKE 模式。
    conditions.push('(m.content LIKE ? OR m.sender_name LIKE ? OR m.meta_json LIKE ?)');
    values.push(pattern, pattern, pattern);
  }
  const limit = Math.min(200, Math.max(1, Number(params.limit ?? 50))); // 限制返回条数。
  values.push(limit); // 绑定上限。
  const rows = db.prepare( // 联查会话标题按时间倒序返回命中记录。
    `SELECT m.*, c.title AS conv_title, c.kind AS conv_kind
     FROM lan_messages m
     JOIN lan_conversations c ON c.id = m.conversation_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY m.created_at DESC
     LIMIT ?`,
  ).all(...values) as Array<Record<string, unknown>>;

  return rows.map((row) => { // 映射为带会话上下文的命中结果。
    const rawKind = String(row.conv_kind ?? 'dm'); // 会话类型。
    const conversationKind: LanConversationKind = rawKind === 'group' || rawKind === 'assistant' ? rawKind : 'dm'; // 归一化。
    return { // 返回单条命中项。
      message: mapMessageRow(row), // 消息实体。
      conversationTitle: String(row.conv_title ?? '会话'), // 所属会话名称。
      conversationKind, // 所属会话类型。
    };
  });
}

/**
 * 设备重新上线时，将其私聊中所有 waiting_online 状态消息解除等待标记（LAN-05）。
 * @param peerDeviceId 重新上线的对端设备编号。
 * @returns 解除等待的消息数量。
 */
export function flushWaitingMessagesForDevice(peerDeviceId: string): number {
  const db = getDb(); // 获取连接。
  const convId = `dm:${peerDeviceId}`; // 定位私聊会话。
  const res = db.prepare( // 上线仅恢复排队，不能代替对端确认。
    "UPDATE lan_messages SET status = 'pending' WHERE conversation_id = ? AND status = 'waiting_online'",
  ).run(convId);
  return Number(res.changes ?? 0); // 返回补发条数。
}

/** 读取每个私聊最早一条待发消息，返回按会话隔离的队列头，数据库异常交调度层处理。 */
export function pendingDirectMessages(): LanMessage[] {
  const rows = getDb().prepare( // rows 为未被删除且仍待确认的本机消息。
    "SELECT * FROM lan_messages WHERE is_self=1 AND deleted_local=0 AND status='pending' AND kind!='file' GROUP BY conversation_id HAVING seq=MIN(seq)",
  ).all(); // 每轮每个设备只发送最早一条，避免同会话乱序。
  return rows.map(mapMessageRow); // 复用元数据解析逻辑。
}

/** id 为对端已持久化的消息号，仅更新仍在排队的记录，无返回值，数据库异常向上传递。 */
export function acknowledgeDirectMessage(id: string): void {
  getDb().prepare("UPDATE lan_messages SET status='delivered' WHERE id=? AND status='pending'").run(id); // 不覆盖已撤回的消息。
}

/** id 为遭遇永久投递失败的消息号，仅将排队中记录标记为失败以放行同会话后续消息。 */
export function failDirectMessage(id: string): void {
  getDb().prepare("UPDATE lan_messages SET status='failed' WHERE id=? AND status='pending'").run(id); // 保留已撤回或已送达的终态。
}

/** connection 为外层事务连接，work 为同步数据库过程；返回过程结果，异常交外层回滚或本方法事务处理。 */
function withMessageTransaction<T>(connection: DatabaseSync | undefined, work: (db: DatabaseSync) => T): T {
  return connection ? work(connection) : runInTransaction(work); // 只有无外层事务时才开启新事务。
}
