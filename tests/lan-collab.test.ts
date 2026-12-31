/** 局域网工作台阶段 E 群聊、独立群发、广播与共享文件集成测试。 */
import assert from 'node:assert/strict'; // 严格断言。
import fs from 'node:fs'; // 文件系统。
import os from 'node:os'; // 临时目录。
import path from 'node:path'; // 路径拼接。
import test from 'node:test'; // 原生测试运行器。
import { closeDatabase, initDatabase } from '../server/db'; // 数据库生命周期。
import { getDb } from '../server/db/connection'; // 只在隔离测试库检查共享私有来源字段。
import { authorizeSource, releaseSources } from '../server/services/lan/lanSources'; // 模拟可信宿主选择并验证授权释放。
import type { AuthorizedSource } from '../server/services/lan/lanSources'; // 私有快照结构仅用于隔离库断言。
import { upsertDiscoveredDevice } from '../server/services/lan/lanStore'; // 创建测试设备。
import { listConversationMessages, listConversations, sendConversationMessage } from '../server/services/lan/lanMessages'; // 会话与消息检查。
import { listLanTransfers } from '../server/services/lan/lanTransfers'; // 传输队列检查。
import {
  createGroupConversation,
  leaveGroupConversation,
  sendLanBroadcast,
  sendMassDirectMessages,
  updateGroupConversation,
} from '../server/services/lan/lanGroups'; // 被测群聊与分发服务。
import {
  createLanShare,
  downloadLanShare,
  listLanShares,
  revokeLanShare,
} from '../server/services/lan/lanShares'; // 被测文件共享服务。

/** 创建隔离数据库临时目录。 */
function createTempCollabEnv(prefix: string): { dbPath: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); // 临时目录。
  const dbPath = path.join(dir, 'lark_lite.db'); // 库路径。
  return {
    dbPath,
    cleanup: () => {
      closeDatabase();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('阶段E: 建群校验与管理、群聊/群发/广播严格隔离、共享发布撤销与下载闭环', async () => {
  const env = createTempCollabEnv('lark-lan-collab-'); // 隔离库。
  try { // 执行完整阶段 E 回归。
    await initDatabase(env.dbPath); // 初始化库。
    const peerA = upsertDiscoveredDevice({ deviceId: 'dev_a', displayName: '陈思远', ip: '192.168.1.20', status: 'online' }); // 在线 A。
    const peerB = upsertDiscoveredDevice({ deviceId: 'dev_b', displayName: '陆浩然', ip: '192.168.1.21', status: 'busy' }); // 忙碌 B。
    const peerC = upsertDiscoveredDevice({ deviceId: 'dev_c', displayName: '沈毅', ip: '192.168.1.22', status: 'offline' }); // 离线 C。

    // LAN-07: 空群名或不足 2 位同事被拦截。
    assert.throws(() => createGroupConversation({ title: '  ', memberIds: [peerA.deviceId, peerB.deviceId] }), /名称不能为空/);
    assert.throws(() => createGroupConversation({ title: '两人组', memberIds: [peerA.deviceId] }), /至少需要选择 2 位同事/);

    const group = createGroupConversation({ title: '协同办公项目组', memberIds: [peerA.deviceId, peerB.deviceId] }); // 建群（含本人共 3 人）。
    assert.equal(group.kind, 'group'); // 类型为群聊。
    assert.equal(group.memberIds.length, 2); // 2 位同事 + 本人 = 3 人。

    // LAN-08: 修改群名、公告、成员至少保留 1 人，退群后移除。
    assert.throws(() => updateGroupConversation(group.id, { memberIds: [] }), /至少需要保留 1 位同事/);
    const updatedGroup = updateGroupConversation(group.id, { title: '核心攻关组', announcement: '周五发版', memberIds: [peerA.deviceId] });
    assert.equal(updatedGroup.title, '核心攻关组');
    assert.equal(updatedGroup.announcement, '周五发版');
    assert.equal(updatedGroup.memberVersion, 2); // 成员变更递增版本。

    // E2E-06: 群发言只进群会话；独立群发只进选中私聊且不建群；广播仅发在线/忙碌设备，离线不收取。
    sendConversationMessage(group.id, { content: '群内同步进度' }); // 群发言。
    assert.equal(listConversationMessages(group.id).length, 1);

    assert.throws(() => sendMassDirectMessages({ recipientDeviceIds: [peerA.deviceId], content: '   ' }), /输入群发内容或选择附件/);
    const massRes = sendMassDirectMessages({
      recipientDeviceIds: [peerA.deviceId, peerB.deviceId],
      content: '请核对本周清单',
      attachment: { name: '清单.xlsx', totalBytes: 2048 },
    });
    assert.equal(massRes.sentCount, 2); // 2 人各自独立私聊。
    assert.equal(listConversations().filter((c) => c.kind === 'group').length, 1, '独立群发不得新建群聊');
    assert.equal(listLanTransfers().filter((t) => t.name === '清单.xlsx').length, 2, '每人拥有独立文件传输任务');

    const broadcastRes = sendLanBroadcast({ content: '机房维护通知' }); // 广播仅在线 A + 忙碌 B，离线 C 不收取。
    assert.equal(broadcastRes.sentCount, 2, '广播应排除离线设备');
    assert.equal(broadcastRes.conversationIds.includes(`dm:${peerC.deviceId}`), false, '离线设备不收取广播');
    assert.equal(
      listConversationMessages(`dm:${peerA.deviceId}`).some((m) => m.kind === 'broadcast' && m.content === '机房维护通知'),
      true,
      '在线设备私聊收到广播标记消息',
    );

    leaveGroupConversation(group.id); // 退群。
    assert.equal(listConversations().some((c) => c.id === group.id), false, '退群后群从会话列表移除');

    // FILE-09 / FILE-10 / E2E-05: 共享发布、按人过滤、下载转接收任务并同步私聊卡、撤销后禁止下载。
    assert.throws(() => createLanShare({ name: '   ' }), /名称/);
    const share = createLanShare({ name: '接口约定.pdf', totalBytes: 4096, scope: 'all', expireHours: 24 }, { deviceId: peerA.deviceId, name: '陈思远' });
    assert.equal(listLanShares(peerA.deviceId).length, 1);

    const downloaded = downloadLanShare(share.id); // 下载共享。
    assert.equal(downloaded.direction, 'receive'); // 接收方向。
    assert.equal(downloaded.peerName, '陈思远'); // 来源匹配。
    assert.equal(downloaded.name, '接口约定.pdf'); // 文件名匹配。
    assert.equal(
      listConversationMessages(`dm:${peerA.deviceId}`).some((m) => m.kind === 'file' && m.meta.transferId === downloaded.id),
      true,
      '下载他人共享后私聊中应生成对应文件卡',
    );

    revokeLanShare(share.id); // 撤销共享。
    assert.equal(listLanShares(peerA.deviceId).length, 0, '撤销后共享从列表消失');
    assert.throws(() => downloadLanShare(share.id), /已.*撤销/); // 撤销后拒绝新下载。
  } finally { // 释放资源。
    env.cleanup(); // 清理隔离目录。
  }
});

/** 无参数异步测试；验证真实选择元数据、授权边界、目录清单及重启持久化，仅操作临时目录。 */
test('共享发布绑定真实文件和目录，拒绝手输名称与无效授权', async () => {
  const env = createTempCollabEnv('lark-share-source-'); // 独立资料库与测试文件根目录。
  const folderPath = path.join(path.dirname(env.dbPath), '共享目录'); // 模拟系统选择的真实目录。
  const filePath = path.join(folderPath, '说明.txt'); // 名称和大小必须来自此源文件。
  try { // 无论断言结果如何都清理临时库和文件。
    fs.mkdirSync(path.join(folderPath, '空目录'), { recursive: true }); // 验证空目录也保存到授权清单。
    fs.writeFileSync(filePath, '真实共享内容'); // 写入确定内容，禁止使用真实资料。
    await initDatabase(env.dbPath); // 迁移包含新增共享字段的隔离资料库。
    /** 无参数断言回调；尝试绕过选择器发布，预期抛出用户可读校验错误。 */
    assert.throws(() => createLanShare({ name: '伪造.txt', totalBytes: 1048576 }), /请选择/); // 手输名称不能创建共享。
    /** 无参数断言回调；伪造令牌不对应宿主授权，预期拒绝。 */
    assert.throws(() => createLanShare({ sourceToken: 'fake-token' }), /授权已失效/); // 不能提交任意路径能力。
    const fileItem = await authorizeSource(filePath); // 复用生产系统选择器使用的源扫描入口。
    const fileShare = createLanShare({ sourceToken: fileItem.sourceToken, name: '假的名字', totalBytes: 1 }); // 故意发送伪造元数据。
    assert.equal(fileShare.name, '说明.txt'); // 服务端忽略页面名称。
    assert.equal(fileShare.totalBytes, fs.statSync(filePath).size); // 使用真实字节数而非默认 1 MB。
    assert.equal(fileShare.isFolder, false); // 普通文件类型正确。
    assert.equal(JSON.stringify(fileShare).includes(filePath), false); // 公开返回不能泄漏私有绝对路径。
    const folderItem = await authorizeSource(folderPath); // 扫描整个目录和空子目录。
    const folderShare = createLanShare({ sourceToken: folderItem.sourceToken, expireHours: 24 }); // 发布真实目录。
    assert.equal(folderShare.isFolder, true); // 目录类型没有丢失。
    assert.equal(folderShare.totalBytes, fileShare.totalBytes); // 空目录不增加字节数。
    releaseSources([fileItem.sourceToken, folderItem.sourceToken]); // 模拟成功发布后的组件清理。
    closeDatabase(); // 模拟重启，不能依赖短期令牌保存来源。
    await initDatabase(env.dbPath); // 同库重复迁移不应报重复列错误。
    const stored = getDb().prepare('SELECT source_json FROM lan_shares WHERE id = ?').get(folderShare.id); // 读取本机私有快照。
    const source = JSON.parse(String(stored?.source_json)) as AuthorizedSource; // 仅测试读取本机写入的可信 JSON。
    assert.equal(source.sourcePath, folderPath); // 发布授权持久化后仍绑定原目录。
    /** entry 为授权目录成员；返回是否保留了空目录路径，无副作用。 */
    assert.equal(source.manifest.some((entry) => entry.relativePath === '空目录'), true); // 后续传输可以保留空目录。
    assert.equal(listLanShares().length, 2); // 文件和目录共享均可在重启后查询。
  } finally { // 测试成功和异常均退出隔离环境。
    env.cleanup(); // 关闭数据库并删除本用例创建的临时目录。
  }
});
