/** 局域网工作台阶段 D 文件直传状态机与安全路径集成测试。 */
import assert from 'node:assert/strict'; // 严格断言。
import fs from 'node:fs'; // 文件系统。
import os from 'node:os'; // 临时目录。
import path from 'node:path'; // 路径拼接。
import test from 'node:test'; // 原生测试框架。
import { closeDatabase, initDatabase } from '../server/db'; // 数据库初始化与关闭。
import { upsertDiscoveredDevice } from '../server/services/lan/lanStore'; // 创建测试对端。
import { ensureDmConversation, listConversationMessages } from '../server/services/lan/lanMessages'; // 会话验证。
import {
  acceptAllPendingTransfers,
  applyTransferAction,
  createLanTransfer,
  freezeTransfersForOfflinePeer,
  listLanTransfers,
  resumeTransfersForOnlinePeer,
  sanitizeTransferRelativePath,
} from '../server/services/lan/lanTransfers'; // 被测文件直传服务。

/** 创建隔离数据库临时目录。 */
function createTempXferEnv(prefix: string): { dbPath: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); // 临时目录。
  const dbPath = path.join(dir, 'lark_lite.db'); // 临时库路径。
  return {
    dbPath,
    cleanup: () => {
      closeDatabase();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('阶段D: 文件状态机跃迁、越界路径拦截、失败断点续传、离线恢复与批量接收', async () => {
  const env = createTempXferEnv('lark-lan-xfer-'); // 创建隔离库。
  try { // 执行状态机全覆盖断言。
    await initDatabase(env.dbPath); // 初始化库。

    // FILE-02: 相对路径安全校验（严禁绝对路径与 .. 穿越）。
    assert.equal(sanitizeTransferRelativePath('docs/api/readme.md'), 'docs/api/readme.md'); // 合法路径通过。
    assert.throws(() => sanitizeTransferRelativePath('/etc/passwd'), /绝对路径/); // 拦截绝对路径。
    assert.throws(() => sanitizeTransferRelativePath('C:\\Windows\\win.ini'), /绝对路径/); // 拦截盘符路径。
    assert.throws(() => sanitizeTransferRelativePath('a/../../evil.txt'), /越界/); // 拦截上级穿越。

    const peer = upsertDiscoveredDevice({ deviceId: 'dev_csy', displayName: '陈思远', ip: '192.168.1.20', status: 'online' }); // 在线同事。
    const conv = ensureDmConversation(peer.deviceId); // 建立私聊。

    // FILE-02 & E2E-04: 创建文件夹传输任务，同步生成带 transferId 的聊天文件卡片。
    const folderTask = createLanTransfer({
      conversationId: conv.id,
      peerDeviceId: peer.deviceId,
      peerName: '陈思远',
      direction: 'send',
      isFolder: true,
      name: '设计资料包',
      totalBytes: 1000,
      manifest: [
        { relativePath: 'ui/home.png', sizeBytes: 400 },
        { relativePath: 'spec.md', sizeBytes: 600 },
      ],
    });
    assert.equal(folderTask.status, 'transferring'); // 在线发送立即传输中。
    const msgs = listConversationMessages(conv.id); // 读取会话消息。
    assert.equal(msgs.some((m) => m.kind === 'file' && m.meta.transferId === folderTask.id), true, '聊天中应同步生成共用 transferId 的文件卡片');

    // FILE-05: 暂停保留进度，继续不丢进度；取消后重试从零计数。
    const p1 = applyTransferAction(folderTask.id, 'progress', { transferredBytes: 350 }); // 推进 35%。
    assert.equal(p1.transferredBytes, 350); // 校验进度。
    const paused = applyTransferAction(folderTask.id, 'pause'); // 暂停。
    assert.equal(paused.status, 'paused'); // 处于已暂停。
    const frozenProgress = applyTransferAction(folderTask.id, 'progress', { transferredBytes: 800 }); // 暂停期间进度冻结。
    assert.equal(frozenProgress.transferredBytes, 350, '暂停期间进度不得变化'); // 校验冻结。
    const resumed = applyTransferAction(folderTask.id, 'resume'); // 继续。
    assert.equal(resumed.status, 'transferring'); // 恢复传输中。
    assert.equal(resumed.transferredBytes, 350, '继续应保留原有断点进度'); // 断点保留。

    // FILE-06: 失败后重试保留原有进度并退出失败分类，不新建重复任务。
    const failed = applyTransferAction(folderTask.id, 'fail', { errorMessage: '连接超时' }); // 模拟 35% 处失败。
    assert.equal(failed.status, 'failed'); // 进入失败状态。
    const retriedFromFail = applyTransferAction(folderTask.id, 'retry'); // 从失败重试。
    assert.equal(retriedFromFail.status, 'transferring'); // 退出失败。
    assert.equal(retriedFromFail.transferredBytes, 350, '失败重试应保留断点进度'); // 断点不变。

    // 取消后重试从零重新计数，不新建重复任务。
    applyTransferAction(folderTask.id, 'cancel'); // 取消。
    const retriedFromCancel = applyTransferAction(folderTask.id, 'retry'); // 取消后重试。
    assert.equal(retriedFromCancel.transferredBytes, 0, '取消后重试应从零计数'); // 归零。

    // FILE-07: 离线冻结 transferring 为 waiting_online，上线自动续传；手动 paused 不自动启动。
    const pausedTask = createLanTransfer({ conversationId: conv.id, peerDeviceId: peer.deviceId, peerName: '陈思远', direction: 'send', name: 'manual.zip', totalBytes: 500 });
    applyTransferAction(pausedTask.id, 'pause'); // 手动暂停。
    const frozenCount = freezeTransfersForOfflinePeer(peer.deviceId); // 模拟对方离线。
    assert.equal(frozenCount, 1, '仅冻结传输中任务，不影响手动暂停任务'); // 仅 folderTask 冻结。
    const resumedCount = resumeTransfersForOnlinePeer(peer.deviceId); // 模拟对方重新上线。
    assert.equal(resumedCount, 1, '上线后仅恢复等待上线任务，手动暂停任务不得自动启动'); // 校验隔离。
    const latestList = listLanTransfers(); // 核对最终状态。
    assert.equal(latestList.find((t) => t.id === pausedTask.id)?.status, 'paused', '手动暂停任务保持 paused'); // 校验手动暂停不变。

    // FILE-03 & FILE-04: 另存为路径优先、拒绝进入终态、批量接收仅处理 pending_accept。
    const incoming1 = createLanTransfer({ conversationId: conv.id, peerDeviceId: peer.deviceId, peerName: '陈思远', direction: 'receive', name: 'db.zip', totalBytes: 2048 });
    const incoming2 = createLanTransfer({ conversationId: conv.id, peerDeviceId: peer.deviceId, peerName: '陈思远', direction: 'receive', name: 'reject.zip', totalBytes: 1024 });
    const incoming3 = createLanTransfer({ conversationId: conv.id, peerDeviceId: peer.deviceId, peerName: '陈思远', direction: 'receive', name: 'batch.zip', totalBytes: 1024 });
    assert.equal(incoming1.status, 'pending_accept'); // 待接收。

    const saveAsAccepted = applyTransferAction(incoming1.id, 'accept', { savePath: 'D:\\Custom\\db.zip' }); // 另存为。
    assert.equal(saveAsAccepted.savePath, 'D:\\Custom\\db.zip', '另存为路径优先于默认目录'); // 路径优先。
    assert.equal(saveAsAccepted.status, 'transferring'); // 开始接收。

    const rejected = applyTransferAction(incoming2.id, 'reject'); // 拒绝。
    assert.equal(rejected.status, 'rejected'); // 终态已拒绝。
    assert.throws(() => applyTransferAction(incoming2.id, 'accept'), /待接收/); // 已拒绝不可再接收。

    const batchRes = acceptAllPendingTransfers(); // 批量接收仅处理 incoming3。
    assert.equal(batchRes.acceptedCount, 1, '批量接收仅处理待接收项'); // 校验数量。
    assert.equal(batchRes.transfers.find((t) => t.id === incoming3.id)?.status, 'transferring', 'incoming3 应被批量接收'); // 校验目标状态。
  } finally { // 释放资源。
    env.cleanup(); // 清理隔离目录。
  }
});
