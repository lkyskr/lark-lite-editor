/** 局域网工作台阶段 C 消息与会话集成测试：覆盖发送校验、独立草稿、置顶排序、移除恢复、去重、撤回删除与历史检索。 */
import assert from 'node:assert/strict'; // 引入严格断言。
import fs from 'node:fs'; // 文件系统模块。
import os from 'node:os'; // 系统临时目录。
import path from 'node:path'; // 路径拼接。
import test from 'node:test'; // Node 原生测试框架。
import { closeDatabase, initDatabase } from '../server/db'; // 数据库初始化与关闭。
import { upsertDiscoveredDevice } from '../server/services/lan/lanStore'; // 创建测试联系人设备。
import {
  ASSISTANT_CONVERSATION_ID,
  clearConversationMessages,
  deleteLocalMessage,
  ensureDmConversation,
  flushWaitingMessagesForDevice,
  listConversationMessages,
  listConversations,
  recallConversationMessage,
  receivePeerMessage,
  searchLanMessages,
  sendConversationMessage,
  toggleMessageFlag,
  updateConversation,
} from '../server/services/lan/lanMessages'; // 被测消息与会话服务。

/** 创建隔离数据库临时目录。 */
function createTempMsgEnv(prefix: string): { dbPath: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); // 创建临时目录。
  const dbPath = path.join(dir, 'lark_lite.db'); // 临时库路径。
  return { // 返回路径与清理回调。
    dbPath, // 数据库路径。
    cleanup: () => { // 释放资源。
      closeDatabase(); // 关闭连接。
      fs.rmSync(dir, { recursive: true, force: true }); // 删除目录。
    },
  };
}

test('阶段C: 私聊发送校验、会话独立草稿、置顶排序、移除保留历史、去重、撤回删除与检索', async () => {
  const env = createTempMsgEnv('lark-lan-msg-'); // 创建隔离库。
  try { // 执行完整回归断言。
    await initDatabase(env.dbPath); // 初始化数据库。

    const peerA = upsertDiscoveredDevice({ deviceId: 'dev_a', displayName: '陈思远', ip: '192.168.1.20', status: 'online' }); // 在线联系人 A。
    const peerB = upsertDiscoveredDevice({ deviceId: 'dev_b', displayName: '沈毅', ip: '192.168.1.21', status: 'offline' }); // 离线联系人 B。

    const convA = ensureDmConversation(peerA.deviceId); // 创建 A 私聊。
    const convB = ensureDmConversation(peerB.deviceId); // 创建 B 私聊。

    // IN-02: 空白文本禁止发送。
    assert.throws(() => sendConversationMessage(convA.id, { content: '   ' }), /不能为空/); // 拦截空白消息。

    // IN-04: 会话独立草稿，在 A 发送不清空 B 的草稿。
    updateConversation(convA.id, { draft: 'A 的草稿' }); // 写入 A 草稿。
    updateConversation(convB.id, { draft: 'B 的草稿' }); // 写入 B 草稿。
    const sentA = sendConversationMessage(convA.id, { content: '测试延迟 120 ms <script>x</script>' }); // 向 A 发送消息。
    assert.equal(sentA.conversation.draft, '', '发送后应仅清空当前会话草稿'); // A 草稿已清。
    const listAfterSendA = listConversations(); // 拉取会话列表。
    assert.equal(listAfterSendA.find((c) => c.id === convB.id)?.draft, 'B 的草稿', 'B 的草稿不受 A 发送影响'); // B 草稿完好。

    // LAN-05: 对离线联系人发消息标记为 waiting_online，上线后解除等待。
    const sentB = sendConversationMessage(convB.id, { content: '上线后请回消息' }); // 向离线 B 发送。
    assert.equal(sentB.message.status, 'waiting_online', '离线发送应标记等待上线'); // 校验等待状态。
    const flushed = flushWaitingMessagesForDevice(peerB.deviceId); // 模拟 B 上线补发。
    assert.equal(flushed, 1, '上线后应解除 1 条等待消息'); // 校验解除条数。

    // MSG-03: 置顶区始终排在前列。
    updateConversation(ASSISTANT_CONVERSATION_ID, { pinned: true }); // 置顶文件传输助手。
    const sortedConvs = listConversations(); // 重新查询排序。
    assert.equal(sortedConvs[0].id, ASSISTANT_CONVERSATION_ID, '置顶会话应排在首位'); // 校验置顶优先。

    // 可靠投递去重：重复收到同一 (senderDeviceId, id) 消息不重复入库且不重复加未读。
    const recv1 = receivePeerMessage({ id: 'peer_msg_1', conversationId: convA.id, senderDeviceId: peerA.deviceId, senderName: '陈思远', content: '对方发来的消息' });
    const recv2 = receivePeerMessage({ id: 'peer_msg_1', conversationId: convA.id, senderDeviceId: peerA.deviceId, senderName: '陈思远', content: '对方发来的消息' });
    assert.equal(recv1.duplicate, false); // 首次落库。
    assert.equal(recv2.duplicate, true); // 第二次幂等去重。
    assert.equal(listConversations().find((c) => c.id === convA.id)?.unreadCount, 1, '重复投递不得重复增加未读数'); // 未读仅 1。

    // MSG-07 & MSG-10: 点赞/收藏可切换，仅本人非文件消息允许撤回。
    const liked = toggleMessageFlag(sentA.message.id, 'liked'); // 点赞。
    assert.equal(liked?.liked, true); // 已点赞。
    const fav = toggleMessageFlag(sentA.message.id, 'favorited'); // 收藏。
    assert.equal(fav?.favorited, true); // 已收藏。
    assert.throws(() => recallConversationMessage(recv1.message.id), /只能撤回自己/); // 拦截撤回对方消息。
    const fileMsg = sendConversationMessage(convA.id, { kind: 'file', content: 'release.zip' }); // 发送一条文件消息。
    assert.throws(() => recallConversationMessage(fileMsg.message.id), /文件消息不支持撤回/); // 拦截撤回文件消息。

    // MSG-05: 历史正文关键词检索（含已收藏筛选）。
    const hits = searchLanMessages({ query: '120 ms' }); // 按历史词搜索。
    assert.equal(hits.length, 1); // 精准命中 1 条。
    assert.equal(hits[0].message.id, sentA.message.id); // 命中目标消息。
    const favHits = searchLanMessages({ onlyFavorited: true }); // 按收藏筛选。
    assert.equal(favHits.length, 1); // 命中 1 条收藏。

    // 撤回本人文本消息后正文清空，且不再被搜索命中。
    const recalled = recallConversationMessage(sentA.message.id); // 撤回。
    assert.equal(recalled.status, 'recalled'); // 标记已撤回。
    assert.equal(recalled.content, ''); // 原内容已清空。
    assert.equal(searchLanMessages({ query: '120 ms' }).length, 0, '已撤回消息不应再被检索命中'); // 搜索不再命中。

    // MSG-04: 移除会话（隐藏）后再打开私聊仍保留历史；清空聊天记录后历史为空。
    updateConversation(convA.id, { hidden: true }); // 从列表移除。
    assert.equal(listConversations().some((c) => c.id === convA.id), false); // 列表不再显示。
    ensureDmConversation(peerA.deviceId); // 从通讯录重新打开私聊。
    assert.ok(listConversationMessages(convA.id).length >= 2, '重新打开私聊应完整保留历史记录'); // 历史保留。

    deleteLocalMessage(recv1.message.id); // 本地删除单条。
    assert.equal(listConversationMessages(convA.id).some((m) => m.id === recv1.message.id), false); // 本条已移除。

    clearConversationMessages(convA.id); // 清空聊天记录。
    assert.equal(listConversationMessages(convA.id).length, 0, '清空后历史记录应为空'); // 已清空。
  } finally { // 释放资源。
    env.cleanup(); // 清理隔离目录。
  }
});
