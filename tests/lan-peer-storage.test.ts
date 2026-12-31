/** 局域网对端收发边界、队列去阻塞与同名文件落盘策略的隔离单元测试。 */
import assert from 'node:assert/strict'; // 严格断言工具。
import fs from 'node:fs'; // 校验真实暂存与落盘文件。
import os from 'node:os'; // 创建隔离临时测试目录。
import path from 'node:path'; // 拼接隔离库与接收目录路径。
import { copyAssistant, finishFile, partPath } from '../server/services/lan/lanPullStorage'; // 原路径复制和同盘提交。
import { authorizeSource, getAuthorizedSource } from '../server/services/lan/lanSources'; // 使用真实授权快照测试空文件。
import test from 'node:test'; // Node.js 原生测试运行器。
import { closeDatabase } from '../server/db/connection'; // 测试结束后释放 SQLite 句柄。
import { initDatabase } from '../server/db/schema'; // 初始化隔离数据库。
import {
  ensureDmConversation,
  failDirectMessage,
  listConversationMessages,
  pendingDirectMessages,
  sendConversationMessage,
} from '../server/services/lan/lanMessages'; // 引入私聊会话、队列与失败标记服务。
import { normalizeRemoteIp } from '../server/services/lan/lanPeer'; // 引入远端地址规范化辅助函数。
import {
  addManualDevice,
  DEFAULT_LAN_PEER_PORT,
  listLanDevices,
  updateLanSettings,
  updateLocalDeviceMeta,
  upsertDiscoveredDevice,
} from '../server/services/lan/lanStore'; // 引入设备与设置持久化服务。
import { applyTransferAction, createLanTransfer, getLanTransferById } from '../server/services/lan/lanTransfers'; // 引入文件传输任务与状态跃迁服务。

/** 创建独立临时目录并初始化隔离 SQLite 库，返回目录路径与清理函数。 */
async function setupIsolatedDb(): Promise<{ dir: string; cleanup: () => void }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-lan-peer-')); // 每次用例使用独立临时目录。
  const dbPath = path.join(dir, 'test.sqlite'); // 隔离库文件路径。
  await initDatabase(dbPath); // 初始化全部数据表。
  return { // 返回隔离上下文。
    dir, // 临时根目录。
    cleanup: () => { // 释放句柄并递归删除临时目录。
      closeDatabase(); // 先关闭 SQLite 连接避免 Windows 锁文件。
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 }); // 带重试清理目录。
    },
  };
}

test('手动跨网段设备默认端口对齐 41235，收到真实身份后继承本地备注并去重', async () => {
  const { cleanup } = await setupIsolatedDb(); // 初始化隔离库。
  try {
    const manual = addManualDevice({ ip: '10.0.0.21', displayName: '跨网段同事' }, new Set(['192.168.1.10'])); // 未填端口时应默认对齐对端端口。
    assert.equal(manual.port, DEFAULT_LAN_PEER_PORT); // 默认端口必须与 lanPeer 监听端口一致。
    updateLocalDeviceMeta(manual.deviceId, { remark: '机房主机', localGroup: '运维组', starred: true }); // 先维护本地备注与星标。

    const merged = upsertDiscoveredDevice({ // 模拟单播探测收到对端真实身份回复。
      deviceId: 'dev_real_100021', // 对端稳定设备号。
      displayName: '王工', // 对端真实姓名。
      department: '基础架构', // 对端部门。
      ip: '10.0.0.21', // 相同跨网段 IP。
      port: DEFAULT_LAN_PEER_PORT, // 对端服务端口。
      status: 'online', // 已上线。
    });
    assert.equal(merged.deviceId, 'dev_real_100021'); // 切换为真实设备号。
    assert.equal(merged.remark, '机房主机'); // 完整继承本地备注。
    assert.equal(merged.localGroup, '运维组'); // 完整继承本地分组。
    assert.equal(merged.starred, true); // 完整继承星标。
    assert.equal(merged.isManual, true); // 保留跨网段标记以便后续单播探测。
    const devices = listLanDevices().filter((item) => item.ip === '10.0.0.21'); // 查同一 IP 的全部记录。
    assert.equal(devices.length, 1); // 合并后不出现重复的离线占位记录。
  } finally {
    cleanup(); // 清理隔离库。
  }
});

test('normalizeRemoteIp 正确剥离 IPv4-mapped IPv6 前缀且保留普通 IPv4', () => {
  assert.equal(normalizeRemoteIp('::ffff:192.168.1.20'), '192.168.1.20'); // 双栈系统常见前缀剥离。
  assert.equal(normalizeRemoteIp('192.168.1.20'), '192.168.1.20'); // 普通 IPv4 原样返回。
  assert.equal(normalizeRemoteIp(undefined), ''); // 空值安全回退空串。
});

test('failDirectMessage 标记队头永久失败后立刻放行同会话后续待发消息', async () => {
  const { cleanup } = await setupIsolatedDb(); // 初始化隔离库。
  try {
    upsertDiscoveredDevice({ // 注册在线对端设备。
      deviceId: 'dev_peer_q1', // 对端编号。
      displayName: '林晚', // 对端姓名。
      ip: '192.168.1.55', // 对端地址。
      port: DEFAULT_LAN_PEER_PORT, // 对端端口。
      status: 'online', // 在线状态。
    });
    ensureDmConversation('dev_peer_q1'); // 先建立对应私聊会话。
    const first = sendConversationMessage('dm:dev_peer_q1', { kind: 'text', content: '第一条被拒消息' }).message; // 队头消息。
    const second = sendConversationMessage('dm:dev_peer_q1', { kind: 'text', content: '第二条正常消息' }).message; // 后续消息。

    assert.equal(pendingDirectMessages().map((m) => m.id)[0], first.id); // 初始队列头是第一条。
    failDirectMessage(first.id); // 模拟遭遇 4xx 永久拒绝后标为失败。
    const nextQueue = pendingDirectMessages(); // 重新读取队头。
    assert.equal(nextQueue.length, 1); // 仅剩第二条待发。
    assert.equal(nextQueue[0]?.id, second.id); // 第二条立即顶上不再被阻塞。

    const history = listConversationMessages('dm:dev_peer_q1'); // 核对落库状态。
    assert.equal(history.find((m) => m.id === first.id)?.status, 'failed'); // 第一条保留失败状态供界面展示。
  } finally {
    cleanup(); // 清理隔离库。
  }
});

test('finishFile 严格按 sameNamePolicy（rename / overwrite / ask）处理同名冲突并支持 0 字节文件', async () => {
  const { dir, cleanup } = await setupIsolatedDb(); // 初始化隔离库。
  try {
    const saveDir = path.join(dir, 'downloads'); // 隔离接收目录。
    fs.mkdirSync(saveDir, { recursive: true }); // 创建接收目录。
    updateLanSettings({ saveDir, sameNamePolicy: 'rename' }); // 场景 1：自动重命名。

    const existingPath = path.join(saveDir, 'report.txt'); // 预先放置同名文件。
    fs.writeFileSync(existingPath, 'old-content', 'utf8'); // 写入旧内容。

    const renameTask = applyTransferAction(createLanTransfer({ // 创建接收任务 1 并确认接收（进入 transferring 状态）。
      conversationId: 'assistant:self', // 本机传输助手。
      peerDeviceId: null, // 无远端。
      peerName: '文件传输助手', // 名称。
      direction: 'receive', // 接收方向。
      name: 'report.txt', // 同名文件。
      totalBytes: 3, // 新内容长度。
    }, 'recv_rename_1').id, 'accept');
    fs.writeFileSync(partPath(renameTask), 'new', 'utf8'); // 写入暂存字节。
    await finishFile(renameTask); // 执行落盘。
    const afterRename = getLanTransferById(renameTask.id); // 读取最新任务。
    assert.equal(afterRename?.status, 'completed'); // 落盘完成。
    assert.equal(path.basename(afterRename?.savePath ?? ''), 'report (1).txt'); // 自动追加序号避免覆盖。
    assert.equal(fs.readFileSync(existingPath, 'utf8'), 'old-content'); // 原文件完好无损。

    updateLanSettings({ saveDir, sameNamePolicy: 'ask' }); // 场景 2：每次询问策略。
    const askTask = applyTransferAction(createLanTransfer({ // 创建接收任务 2 并确认接收。
      conversationId: 'assistant:self', // 本机传输助手。
      peerDeviceId: null, // 无远端。
      peerName: '文件传输助手', // 名称。
      direction: 'receive', // 接收方向。
      name: 'report.txt', // 再次命中同名。
      totalBytes: 3, // 长度。
    }, 'recv_ask_1').id, 'accept');
    fs.writeFileSync(partPath(askTask), 'ask', 'utf8'); // 写入暂存字节。
    await assert.rejects(finishFile(askTask), /同名文件/); // ask 必须保留 part，交业务层记录失败。
    applyTransferAction(askTask.id, 'fail', { errorMessage: '目标位置已存在同名文件，请使用另存为' }); // 模拟引擎错误映射。
    const afterAsk = getLanTransferById(askTask.id); // 读取状态。
    assert.equal(afterAsk?.status, 'failed'); // 标为失败待用户另存为。
    assert.match(afterAsk?.errorMessage ?? '', /同名文件/); // 给出明确中文提示。
    assert.equal(fs.existsSync(partPath(askTask)), true); // 保留暂存文件不丢失。

    updateLanSettings({ saveDir, sameNamePolicy: 'overwrite' }); // 场景 3：覆盖策略。
    const overwriteTask = applyTransferAction(createLanTransfer({ // 创建接收任务 3 并确认接收。
      conversationId: 'assistant:self', // 本机传输助手。
      peerDeviceId: null, // 无远端。
      peerName: '文件传输助手', // 名称。
      direction: 'receive', // 接收方向。
      name: 'report.txt', // 命中已有文件。
      totalBytes: 4, // 新内容长度。
    }, 'recv_overwrite_1').id, 'accept');
    fs.writeFileSync(partPath(overwriteTask), 'over', 'utf8'); // 写入新内容。
    await finishFile(overwriteTask); // 执行覆盖落盘。
    assert.equal(getLanTransferById(overwriteTask.id)?.status, 'completed'); // 覆盖成功。
    assert.equal(fs.readFileSync(existingPath, 'utf8'), 'over'); // 原文件已被新内容替换。

    const sourcePath = path.join(dir, 'empty.txt'); // 隔离原文件，不与接收位置相同。
    fs.writeFileSync(sourcePath, ''); // 创建零字节原文件。
    const item = await authorizeSource(sourcePath); // 原生授权服务真实扫描。
    const source = getAuthorizedSource(item.sourceToken).source; // 私有可信快照。
    const emptyTask = createLanTransfer({ conversationId: 'assistant:self', name: 'empty.txt', totalBytes: 0 }, undefined, source); // 助手原路径任务。
    await copyAssistant(emptyTask, new AbortController().signal); // 空文件无需非法 Range，仍显式提交。
    assert.equal(getLanTransferById(emptyTask.id)?.status, 'completed'); // 正式提交后才完成。
    assert.equal(fs.statSync(path.join(saveDir, 'empty.txt')).size, 0); // 落盘大小为 0 字节。
  } finally {
    cleanup(); // 清理隔离库与接收目录。
  }
});
