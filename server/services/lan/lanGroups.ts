/** 局域网群聊、独立群发与局域网广播后端领域服务（阶段 E：LAN-06~10 / E2E-06）。 */
import crypto from 'node:crypto'; // 生成群聊唯一编号。
import { runInTransaction } from '../../db/connection'; // 唯一同步事务入口。
import type {
  BroadcastReqParams,
  CreateLanGroupReqParams,
  LanConversation,
  MassSendReqParams,
  UpdateLanGroupReqParams,
} from '../../../src/types/lan'; // 共享协作类型。
import { LanValidationError, listLanDevices } from './lanStore'; // 设备列表与校验异常。
import { ensureDmConversation, listConversations, sendConversationMessage } from './lanMessages'; // 复用私聊与消息发送。
import { createLanTransfer } from './lanTransfers'; // 复用独立文件传输任务。

/**
 * 创建局域网多人小群（LAN-07）：校验非空群名且至少选择 2 位同事（含本人共 >= 3 人）。
 * @param params 建群入参。
 * @returns 新建群会话对象。
 */
export function createGroupConversation(params: CreateLanGroupReqParams): LanConversation {
  const title = String(params.title ?? '').trim(); // 清洗群名。
  if (!title) { // 拦截空群名。
    throw new LanValidationError('群聊名称不能为空'); // 抛出 400。
  }
  const uniqueMembers = Array.from(new Set((params.memberIds ?? []).map((id) => String(id).trim()).filter(Boolean))); // 去重成员列表。
  if (uniqueMembers.length < 2) { // 至少选择 2 位同事（含本人共 3 人）。
    throw new LanValidationError('建群至少需要选择 2 位同事'); // 抛出 400。
  }
  const announcement = String(params.announcement ?? '').trim().slice(0, 500); // 规整公告。
  const groupId = `group:${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 8)}`; // 稳定群编号。

  return runInTransaction((db) => { // 写入群会话记录。
    const now = Date.now(); // 当前时间。
    db.prepare( // 插入群聊会话。
      `INSERT INTO lan_conversations
       (id, kind, title, peer_device_id, announcement, member_ids, member_version, pinned, muted, hidden, unread_count, draft, last_message_preview, last_message_at, created_at, updated_at)
       VALUES (?, 'group', ?, NULL, ?, ?, 1, 0, 0, 0, 0, '', '群聊已创建', ?, ?, ?)`,
    ).run(groupId, title, announcement, JSON.stringify(uniqueMembers), now, now, now);
    const list = listConversations(); // 读取标准化群会话。
    const created = list.find((item) => item.id === groupId); // 定位新建群。
    if (!created) { // 防御兜底。
      throw new Error('群聊创建后读取失败'); // 意外故障。
    }
    return created; // 返回群会话。
  });
}

/**
 * 维护群聊名称、群公告与成员列表（LAN-08：至少保留 1 位同事，成员变更递增 memberVersion）。
 * @param groupId 群会话编号。
 * @param patch 更新补丁。
 * @returns 更新后的群会话对象。
 */
export function updateGroupConversation(groupId: string, patch: UpdateLanGroupReqParams): LanConversation {
  return runInTransaction((db) => { // 原子更新群信息。
    const row = db.prepare("SELECT * FROM lan_conversations WHERE id = ? AND kind = 'group'").get(groupId) as Record<string, unknown> | undefined; // 查询群记录。
    if (!row) { // 群不存在。
      throw new LanValidationError('群聊不存在'); // 抛出 400。
    }
    const nextTitle = patch.title !== undefined ? String(patch.title).trim() : String(row.title ?? ''); // 校验群名。
    if (!nextTitle) { // 拦截空群名。
      throw new LanValidationError('群聊名称不能为空'); // 抛出 400。
    }
    const nextAnnouncement = patch.announcement !== undefined ? String(patch.announcement).trim().slice(0, 500) : String(row.announcement ?? ''); // 公告。
    let nextMembersJson = String(row.member_ids ?? '[]'); // 默认保持原成员。
    let nextVersion = Number(row.member_version ?? 1); // 默认保持原版本。
    if (patch.memberIds !== undefined) { // 成员变更校验。
      const uniqueMembers = Array.from(new Set(patch.memberIds.map((id) => String(id).trim()).filter(Boolean))); // 去重。
      if (uniqueMembers.length < 1) { // 至少保留一位同事（LAN-08）。
        throw new LanValidationError('群聊至少需要保留 1 位同事'); // 拦截清空成员。
      }
      nextMembersJson = JSON.stringify(uniqueMembers); // 序列化新成员。
      nextVersion += 1; // 递增成员版本。
    }
    const now = Date.now(); // 更新时间。
    db.prepare( // 持久化群设置。
      'UPDATE lan_conversations SET title = ?, announcement = ?, member_ids = ?, member_version = ?, updated_at = ? WHERE id = ?',
    ).run(nextTitle, nextAnnouncement, nextMembersJson, nextVersion, now, groupId);
    const updated = listConversations().find((item) => item.id === groupId); // 重读标准对象。
    if (!updated) { // 防御兜底。
      throw new LanValidationError('群聊不存在'); // 异常。
    }
    return updated; // 返回最新群会话。
  });
}

/**
 * 退出群聊并从会话列表与群组列表移除（LAN-08）。
 * @param groupId 群会话编号。
 */
export function leaveGroupConversation(groupId: string): void {
  runInTransaction((db) => { // 原子隐藏群聊与记录。
    db.prepare("UPDATE lan_conversations SET hidden = 1, updated_at = ? WHERE id = ? AND kind = 'group'").run(Date.now(), groupId); // 从会话与群组移除。
  });
}

/**
 * 独立群发（LAN-09 / E2E-06）：为每位选中收件人创建独立私聊消息与独立文件传输任务，不建群、互不暴露其他收件人。
 * @param params 群发参数。
 * @returns 实际分发收件人数与受影响会话编号列表。
 */
export function sendMassDirectMessages(params: MassSendReqParams): { sentCount: number; conversationIds: string[] } {
  const recipientIds = Array.from(new Set((params.recipientDeviceIds ?? []).map((id) => String(id).trim()).filter(Boolean))); // 去重收件人。
  if (recipientIds.length === 0) { // 空收件人拦截（LAN-06）。
    throw new LanValidationError('请至少选择 1 位收件人'); // 抛出 400。
  }
  const text = String(params.content ?? '').trim(); // 清洗正文。
  const attachment = params.attachment; // 读取可选附件。
  if (!text && !attachment?.name?.trim()) { // 无文字且无附件拦截（LAN-09）。
    throw new LanValidationError('请输入群发内容或选择附件'); // 抛出 400。
  }
  const devices = listLanDevices(); // 读取通讯录用于解析对方名称。
  const deviceMap = new Map(devices.map((d) => [d.deviceId, d])); // 查找表。
  const conversationIds: string[] = []; // 记录所有接收私聊 ID。

  for (const deviceId of recipientIds) { // 逐人独立私聊分发，绝不创建群聊。
    const conv = ensureDmConversation(deviceId); // 获取或建立该成员独立私聊。
    conversationIds.push(conv.id); // 记录会话 ID。
    if (text) { // 发送独立私聊文本。
      sendConversationMessage(conv.id, { kind: 'text', content: text }); // 仅发给本人，不含他人信息。
    }
    if (attachment?.name?.trim()) { // 为每人创建独立的文件传输任务，进度互不干扰（LAN-09）。
      const peer = deviceMap.get(deviceId); // 查找对方名称。
      createLanTransfer({
        conversationId: conv.id,
        peerDeviceId: deviceId,
        peerName: peer ? (peer.remark.trim() || peer.displayName) : conv.title,
        direction: 'send',
        isFolder: false,
        name: attachment.name.trim(),
        totalBytes: attachment.totalBytes,
      });
    }
  }
  return { sentCount: conversationIds.length, conversationIds }; // 返回分发统计。
}

/**
 * 局域网广播（LAN-10 / E2E-06）：锁定当前全部在线或忙碌（未屏蔽）同事快照，逐人发送带广播标记的消息，离线设备不收取。
 * @param params 广播正文参数。
 * @returns 广播分发人数与目标会话编号列表。
 */
export function sendLanBroadcast(params: BroadcastReqParams): { sentCount: number; conversationIds: string[] } {
  const text = String(params.content ?? '').trim(); // 清洗广播正文。
  if (!text) { // 拦截空广播。
    throw new LanValidationError('广播内容不能为空'); // 抛出 400。
  }
  const onlineTargets = listLanDevices().filter((d) => d.status !== 'offline' && !d.blocked); // 仅锁定在线/忙碌且未屏蔽设备。
  if (onlineTargets.length === 0) { // 无在线设备时明确提示。
    throw new LanValidationError('当前没有在线或忙碌的局域网同事可接收广播'); // 抛出 400。
  }
  const conversationIds: string[] = []; // 记录目标私聊 ID。
  for (const device of onlineTargets) { // 逐人写入带 broadcast 类型的消息。
    const conv = ensureDmConversation(device.deviceId); // 打开对应私聊。
    sendConversationMessage(conv.id, { kind: 'broadcast', content: text }); // 写入广播标记消息。
    conversationIds.push(conv.id); // 记录会话。
  }
  return { sentCount: conversationIds.length, conversationIds }; // 返回分发人数。
}
