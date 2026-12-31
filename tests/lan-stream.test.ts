/** 原路径授权、真实双端 HTTP 流、暂停续传和目录恢复；全程使用隔离临时目录。 */
import assert from 'node:assert/strict'; // 严格业务断言。
import fs from 'node:fs'; // 生成并核对合成文件。
import os from 'node:os'; // 获取隔离临时目录。
import path from 'node:path'; // 组织测试路径。
import { fork } from 'node:child_process'; // 两端独立数据库和运行期。
import type { ChildProcess } from 'node:child_process'; // 子进程资源类型。
import { createServer } from 'node:net'; // 选择空闲端口。
import { setTimeout as delay } from 'node:timers/promises'; // 短间隔等待可观察状态。
import test from 'node:test'; // 原生测试运行器。
import { initDatabase, closeDatabase, getDb } from '../server/db'; // 单元场景隔离数据库。
import { authorizeSource, getAuthorizedSource, openSource, validateManifest } from '../server/services/lan/lanSources'; // 授权安全边界。
import { createAuthorizedTransfer } from '../server/services/lan/lanFileTransport'; // HTTP 使用的真实创建入口。
import { getLanSettings, listLanDevices, upsertDiscoveredDevice } from '../server/services/lan/lanStore'; // 能力持久化。
import { applyTransferAction, getCompletedTransferLocation, listLanTransfers } from '../server/services/lan/lanTransfers'; // 完成状态与本机定位边界。
import { ensureDmConversation } from '../server/services/lan/lanMessages'; // 离线发送必须关联真实私聊。
import type { LanFileTransfer } from '../src/types/lan'; // 安全任务类型。
/** 双端 IPC 包装。 */
interface TestPeer {
  child: ChildProcess; // 当前测试子进程。
  deviceId: string; // 独立资料库生成的设备身份。
  port: number; // 测试服务独立端口。
  call: (op: string, value?: Record<string, string | number>) => Promise<unknown>; // 调用固定测试操作。
}

/** 无参数测试回调；隔离库验证系统目录定位只返回本机已完成文件，结束后关闭连接并删除合成资料。 */
test('目录定位区分发送源和接收保存位置，拒绝未完成及未知任务', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lan-location-')); // 当前用例独占的临时目录。
  try { // 全部数据库和文件只在临时根内创建。
    await initDatabase(path.join(root, 'test.sqlite')); // 初始化隔离库。
    const file = path.join(root, 'source.txt'); // 合成发送原文件路径。
    fs.writeFileSync(file, 'location-test'); // 创建本次授权来源。
    const item = await authorizeSource(file); // 通过生产授权入口登记源快照。
    const task = createAuthorizedTransfer({ // 走真实任务创建入口，不伪造源记录。
      sourceToken: item.sourceToken, // 本次原文件授权。
      conversationId: 'assistant:self', // 本机助手不需要真实网络设备。
    });
    assert.equal(getCompletedTransferLocation('missing'), ''); // 未知编号不得提供路径。
    assert.equal(getCompletedTransferLocation(task.id), ''); // 未完成任务不允许定位临时内容。
    const destination = path.join(root, 'received.txt'); // 模拟接收端最终落盘位置。
    getDb().prepare("UPDATE lan_transfers SET status='completed', save_path=? WHERE id=?").run(destination, task.id); // 测试夹具构造完成态和不同目标路径。
    assert.equal(getCompletedTransferLocation(task.id), file); // 发送端必须定位原文件，不能定位接收端目标。
    getDb().prepare("UPDATE lan_transfers SET direction='receive' WHERE id=?").run(task.id); // 同一合成记录切换为接收侧夹具。
    assert.equal(getCompletedTransferLocation(task.id), destination); // 接收侧定位真实保存位置。
    getDb().prepare("UPDATE lan_transfers SET direction='send', source_json='' WHERE id=?").run(task.id); // 模拟缺少原文件来源的旧发送记录。
    assert.equal(getCompletedTransferLocation(task.id), ''); // 不将历史对端路径误当成本机来源。
  } finally { // 成败都回收本次独占资源。
    closeDatabase(); // 先关闭 SQLite 文件句柄。
    fs.rmSync(root, { recursive: true, force: true }); // 仅移除 mkdtemp 创建的合成目录。
  }
});
/** 无参数；返回临时空闲回环端口，失败拒绝 Promise，结束时释放监听。 */
async function unusedPort(): Promise<number> {
  const server = createServer(); // 仅用于分配端口。
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject); // 传播端口错误。
    server.listen(0, '127.0.0.1', resolve); // 系统自动分配。
  });
  const address = server.address(); // 当前绑定地址。
  assert.ok(address && typeof address !== 'string'); // 必须是 TCP 地址。
  const port = address.port; // 返回前保存端口。
  await new Promise<void>((resolve) => server.close(() => resolve())); // 无参数关闭回调，释放监听。
  return port; // 两子端分别配置端口。
}
/** root 为隔离目录；启动一个真实服务子端，返回资源及有超时的 IPC 调用方法。 */
async function startPeer(root: string): Promise<TestPeer> {
  const port = await unusedPort(); // 独立测试端口。
  const child = fork(path.resolve('tests/lan-stream-worker.ts'), [], {
    // 子进程加载项目 TypeScript 的参数。
    execArgv: ['--import', 'tsx'],
    // 子进程独享的隔离目录和端口环境。
    env: {
      ...process.env,
      // 仅本次测试的隔离资料根目录。
      LARK_DATA_DIR: root,
      // 本次测试自动分配的文件端口。
      LARK_LAN_TCP_PORT: String(port)
    },
    // 子进程标准流与 IPC 通道配置。
    stdio: ['ignore', 'ignore', 'inherit', 'ipc']
  }); // 子端异常直接输出便于定位，不访问真实库。
  let sequence = 0; // IPC 请求自增编号。
  const waiters = new Map<number, {
    resolve: (value: unknown) => void;
    reject: (error: Error) => void;
  }>(); // 在途请求。
  let readyResolve: (value: string) => void = () => {
  }; // 就绪通知接收函数。
  const ready = new Promise<string>((resolve) => {
    readyResolve = resolve;
  }); // resolve 接收子端设备编号。
  child.on('message', (message: {
    ready?: boolean;
    deviceId?: string;
    id?: number;
    result?: unknown;
    error?: string;
  }) => {
    if (message.ready) { // 服务已经初始化。
      readyResolve(message.deviceId!); // 保存真实测试身份。
    }
    else if (message.id !== undefined) {
      const waiter = waiters.get(message.id); // 对应在途请求。
      waiters.delete(message.id); // 及时释放等待引用。
      if (message.error) { // 子端操作失败。
        waiter?.reject(new Error(message.error)); // 交测试断言。
      }
      else {
        waiter?.resolve(message.result); // 完成对应调用。
      }
    }
  });
  const deviceId = await Promise.race([ready, delay(10000).then(() => {
      throw new Error('测试服务启动超时');
    })]); // 无参数超时回调，避免永久挂起。
  return {
    // 本次测试启动的独立子进程。
    child,
    // 测试端或通讯录的稳定设备编号。
    deviceId,
    // 对端独立文件服务端口。
    port,
    // 有超时的固定测试 IPC 调用方法。
    call: async (op, value = {}) => {
      const id = ++sequence; // 本次唯一请求编号。
      const result = new Promise<unknown>((resolve, reject) => waiters.set(id, {
        // 异步操作成功后的完成回调。
        resolve,
        // 异步操作失败后的拒绝回调。
        reject
      })); // resolve/reject 为 IPC 响应处理器。
      child.send({
        // 当前任务或测试请求的关联编号。
        id,
        // 父端限定的测试操作名称。
        op,
        // 仅用于当前固定操作的合成参数。
        value
      }, (error) => {
        if (error) { // 避免子端关闭产生父端未处理 error 事件。
          waiters.get(id)?.reject(error); // 将错误交测试失败定位。
          waiters.delete(id); // 释放关联请求。
        }
      });
      return Promise.race([result, delay(10000).then(() => {
          throw new Error('测试 IPC 超时：' + op);
        })]); // 无参数超时回调，诊断卡住的操作。
    }
  };
}
/** peer 为被观察端、predicate 为状态条件；返回满足条件的任务列表，超时抛错。 */
async function waitTasks(peer: TestPeer, predicate: (list: LanFileTransfer[]) => boolean): Promise<LanFileTransfer[]> {
  const until = Date.now() + 20000; // 单次业务等待最多二十秒。
  while (Date.now() < until) { // 轮询可观察状态，不模拟生产内部实现。
    const list = await peer.call('list') as LanFileTransfer[]; // 查询真实数据库状态。
    if (predicate(list)) { // 用户期望状态已经出现。
      return list; // 交调用方核对。
    }
    await delay(50); // 短等待，避免忙循环。
  }
  throw new Error('等待传输状态超时：' + JSON.stringify(await peer.call('list'))); // 提供安全合成数据现场。
}
test('授权、幂等创建、到顶未完成、原文件变化和设备能力重置', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lan-source-')); // 当前用例临时根。
  try {
    await initDatabase(path.join(root, 'test.sqlite')); // 只初始化隔离库。
    const file = path.join(root, 'source.txt'); // 合成原文件。
    fs.writeFileSync(file, 'original'); // 确定初始内容。
    const item = await authorizeSource(file); // 真实授权。
    assert.ok(!JSON.stringify(item).includes(root)); // 页面摘要不泄露路径。
    const task = createAuthorizedTransfer({
      // 短期随机授权令牌，不含路径。
      sourceToken: item.sourceToken,
      // 固定收件会话，避免异步切换误发。
      conversationId: 'assistant:self'
    }); // 不上传字节。
    assert.equal(createAuthorizedTransfer({
      // 短期随机授权令牌，不含路径。
      sourceToken: item.sourceToken,
      // 固定收件会话，避免异步切换误发。
      conversationId: 'assistant:self'
    }).id, task.id); // 响应丢失重试不重复建卡。
    assert.equal(listLanTransfers().length, 1); // 单一任务。
    assert.equal(applyTransferAction(task.id, 'progress', {
      // 当前实际确认的任务进度，单位字节。
      transferredBytes: task.totalBytes
    }).status, 'transferring'); // 到顶不能代替落盘。
    assert.throws(() => createAuthorizedTransfer({
      // 短期随机授权令牌，不含路径。
      sourceToken: 'fake',
      // 固定收件会话，避免异步切换误发。
      conversationId: 'assistant:self'
    }), /授权/); // 伪造令牌拒绝。
    fs.writeFileSync(file, 'changed-and-longer'); // 模拟用户修改源文件。
    await assert.rejects(openSource(getAuthorizedSource(item.sourceToken).source, 0), /源文件已变更/); // 旧断点不得拼新内容。
    upsertDiscoveredDevice({
      // 测试端或通讯录的稳定设备编号。
      deviceId: 'peer',
      // 设备展示名称。
      displayName: '测试',
      // 本机已发现设备的 IPv4 地址。
      ip: '127.0.0.1',
      // 当前文件协议版本，与发现版本独立。
      fileProto: 2
    }); // 曾发现新协议。
    assert.equal(listLanDevices()[0].fileProto, 2); // 能力真实落库。
    upsertDiscoveredDevice({
      // 测试端或通讯录的稳定设备编号。
      deviceId: 'peer',
      // 设备展示名称。
      displayName: '测试',
      // 本机已发现设备的 IPv4 地址。
      ip: '127.0.0.1'
    }); // 新报文缺字段。
    assert.equal(listLanDevices()[0].fileProto, 0); // 不能保留过期支持。
    upsertDiscoveredDevice({
      // 测试端或通讯录的稳定设备编号。
      deviceId: 'peer',
      // 设备展示名称。
      displayName: '测试',
      // 本机已发现设备的 IPv4 地址。
      ip: '127.0.0.1',
      // 当前文件协议版本，与发现版本独立。
      fileProto: 2,
      // 已持久化的任务状态。
      status: 'offline'
    }); // 曾确认支持新协议的离线联系人。
    ensureDmConversation('peer'); // 创建本机真实私聊。
    const offlineItem = await authorizeSource(file); // 使用当前内容重新授权。
    const offlineTask = createAuthorizedTransfer({
      // 短期随机授权令牌，不含路径。
      sourceToken: offlineItem.sourceToken,
      // 固定收件会话，避免异步切换误发。
      conversationId: 'dm:peer',
      // 本机通讯录中的指定对端编号。
      peerDeviceId: 'peer'
    }); // 无需对方在线即可入队。
    assert.equal(offlineTask.status, 'waiting_online'); // 保留离线发送体验。
    assert.throws(() => validateManifest([{
        // 授权根目录内的相对路径。
        relativePath: '../escape',
        // 成员预期大小，单位字节。
        sizeBytes: 0
      }], 0), /路径/); // 拒绝穿越。
    assert.throws(() => validateManifest([{
        // 授权根目录内的相对路径。
        relativePath: 'A',
        // 成员预期大小，单位字节。
        sizeBytes: 0
      }, {
        // 授权根目录内的相对路径。
        relativePath: 'a',
        // 成员预期大小，单位字节。
        sizeBytes: 0
      }], 0), /路径/); // 拒绝 Windows 大小写冲突。
    assert.equal(getLanSettings().deviceId.length > 0, true); // 测试库正常保留身份。
    assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM lan_transfers').get()?.n, 2); // 只有助手与离线发送两项成功任务。
    getDb().prepare("UPDATE lan_transfers SET file_proto=0,status='completed' WHERE id=?").run(task.id); // 构造历史完成记录，迁移应保留展示。
    getDb().prepare("UPDATE lan_transfers SET file_proto=0,status='transferring' WHERE id=?").run(offlineTask.id); // 构造旧版未完成任务。
    closeDatabase(); // 真实关闭当前连接，使此前 token 失效。
    await initDatabase(path.join(root, 'test.sqlite')); // 重开执行增量迁移。
    assert.equal(listLanTransfers().find((item) => item.id === task.id)?.status, 'completed'); // item 为历史记录，已完成结果不被迁移反转。
    assert.equal(listLanTransfers().find((item) => item.id === offlineTask.id)?.status, 'failed'); // 旧未完成任务不能自动进入新引擎。
    assert.throws(() => applyTransferAction(offlineTask.id, 'retry'), /旧版/); // 历史重试由服务端阻止。
    assert.throws(() => getAuthorizedSource(item.sourceToken), /授权/); // 旧库连接颁发的 token 不得跨重启使用。
  }
  finally {
    closeDatabase(); // 释放测试库。
    fs.rmSync(root, {
      // 仅在受管目录中递归创建或清理。
      recursive: true,
      // 允许目标不存在，不能据此越界清理。
      force: true
    }); // 删除合成数据。
  }
});
test('两个独立端真实二进制传输：暂停续传、取消清理与空目录', {
  // 当前测试的最大运行时间，单位毫秒。
  timeout: 60000
}, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lan-two-peers-')); // 双端隔离目录。
  const sender = await startPeer(path.join(root, 'sender')); // 发送端独立实例。
  const receiver = await startPeer(path.join(root, 'receiver')); // 接收端独立实例。
  try {
    await sender.call('peer', {
      // 测试端或通讯录的稳定设备编号。
      deviceId: receiver.deviceId,
      // 对端独立文件服务端口。
      port: receiver.port
    }); // 发送端发现对端。
    await receiver.call('peer', {
      // 测试端或通讯录的稳定设备编号。
      deviceId: sender.deviceId,
      // 对端独立文件服务端口。
      port: sender.port
    }); // 接收端发现对端。
    await sender.call('settings', {
      rate: 1
    }); // 限速一 MB/s，留出暂停窗口。
    const file = path.join(root, 'payload.bin'); // 合成原文件位置。
    const content = Buffer.alloc(3000000, 73); // 三 MB 可重复内容，不读取用户资料。
    fs.writeFileSync(file, content); // 原路径合成数据。
    await receiver.call('hold-status', { enabled: 1 }); // 让待接收旧查询先在真实网络中返回、但暂缓交给生产逻辑。
    const outgoing = await sender.call('send', {
      path: file,
      // 测试端或通讯录的稳定设备编号。
      deviceId: receiver.deviceId
    }) as LanFileTransfer; // 真实授权创建。
    let incoming = (await waitTasks(receiver, (list) => list.length === 1))[0]; // 等待 Offer 建卡。
    assert.equal(incoming.status, 'pending_accept'); // 未接受不传字节。
    const denied = await fetch('http://127.0.0.1:' + sender.port + '/files/' + outgoing.id + '/0', {
      // 本次请求的协议与设备身份头。
      headers: {
        // 请求发起设备编号。
        'X-Lan-From': receiver.deviceId,
        // 请求指定目标设备编号。
        'X-Lan-To': sender.deviceId,
        // 请求绑定的任务尝试代号。
        'X-Lan-Attempt': '1',
        // 从真实文件长度开始的单段字节范围。
        Range: 'bytes=0-'
      }
    }); // 模拟确认前直接读取。
    assert.equal(denied.status, 403); // 不能绕过接受意图。
    let oldResponseHeld = false; // 观察旧待接收查询是否已经处于在途状态。
    for (let attempt = 0; attempt < 30 && !oldResponseHeld; attempt += 1) { // attempt 为有限等待次数，不依赖偶然调度。
      oldResponseHeld = Boolean(await receiver.call('is-held')); // 确认生产控制请求真正已经发出并拿到旧响应。
      await delay(20); // 不阻塞子端的消息事件。
    }
    assert.equal(oldResponseHeld, true); // 必须真正构造出旧响应，不能仅凭概率覆盖竞态。
    await receiver.call('action', {
      // 当前任务或测试请求的关联编号。
      id: incoming.id,
      // 用户或接收端希望协调的控制动作。
      action: 'accept'
    }); // 用户确认接收。
    await receiver.call('hold-status', { enabled: 0 }); // 本机已接收后才释放旧响应，确保它不会启动未获对端许可的 GET。
    const started = Date.now(); // 限速测试计时，含暂停/重启耗时。
    await waitTasks(receiver, (list) => list[0].transferredBytes > 0); // 等待真实数据写入。
    const range = await fetch('http://127.0.0.1:' + sender.port + '/files/' + outgoing.id + '/0', {
      // 本次请求的协议与设备身份头。
      headers: {
        // 请求发起设备编号。
        'X-Lan-From': receiver.deviceId,
        // 请求指定目标设备编号。
        'X-Lan-To': sender.deviceId,
        // 请求绑定的任务尝试代号。
        'X-Lan-Attempt': '1',
        // 从真实文件长度开始的单段字节范围。
        Range: 'bytes=2999990-'
      }
    }); // 独立验证非零偏移。
    assert.equal(range.status, 206); // 必须部分响应，不能将 200 全文当续传。
    assert.equal(range.headers.get('content-range'), 'bytes 2999990-2999999/3000000'); // 精确验证范围。
    assert.deepEqual(Buffer.from(await range.arrayBuffer()), content.subarray(2999990)); // 真实正文仅包含末十字节。
    await sender.call('action', {
      // 当前任务或测试请求的关联编号。
      id: outgoing.id,
      // 用户或接收端希望协调的控制动作。
      action: 'pause'
    }); // 发送方暂停现有输出流。
    incoming = (await waitTasks(receiver, (list) => list[0].status === 'paused'))[0]; // 双端收敛暂停。
    assert.ok(incoming.transferredBytes < content.length); // 并未提前完成。
    await receiver.call('restart'); // 真实关闭并重开接收库，paused 及 part 持久保留。
    await receiver.call('action', {
      // 当前任务或测试请求的关联编号。
      id: incoming.id,
      // 用户或接收端希望协调的控制动作。
      action: 'resume'
    }); // 另一方继续共享状态。
    await waitTasks(receiver, (list) => list[0].status === 'completed'); // 真正落盘完成。
    await waitTasks(sender, (list) => list[0].status === 'completed'); // 完成回执送达。
    assert.ok(Date.now() - started >= 1800); // 三 MB 文件不能在一 MB/s 下瞬间完成，允许有界突发。
    assert.deepEqual(fs.readFileSync(path.join(root, 'receiver', 'received', 'payload.bin')), content); // 断点恢复字节完全一致。
    assert.equal(fs.existsSync(path.join(root, 'sender', 'lan-staging')), false); // 发送端没有完整暂存副本。
    const folder = path.join(root, 'folder'); // 合成目录源。
    fs.mkdirSync(path.join(folder, 'nested', 'empty'), {
      // 仅在受管目录中递归创建或清理。
      recursive: true
    }); // 多级空目录。
    fs.writeFileSync(path.join(folder, 'zero.txt'), ''); // 零字节文件。
    fs.writeFileSync(path.join(folder, 'nested', 'small.txt'), 'folder-content'); // 普通成员。
    await sender.call('send', {
      path: folder,
      // 测试端或通讯录的稳定设备编号。
      deviceId: receiver.deviceId
    }); // 目录原路径发送。
    const directoryTask = (await waitTasks(receiver, (list) => list.some((item) => item.name === 'folder'))).find((item) => item.name === 'folder')!; // 找到目录任务。
    await receiver.call('action', {
      // 当前任务或测试请求的关联编号。
      id: directoryTask.id,
      // 用户或接收端希望协调的控制动作。
      action: 'accept'
    }); // 确认整个目录。
    await waitTasks(receiver, (list) => list.some((item) => item.id === directoryTask.id && item.status === 'completed')); // 全目录提交。
    assert.equal(fs.statSync(path.join(root, 'receiver', 'received', 'folder', 'nested', 'empty')).isDirectory(), true); // 空目录完整还原。
    assert.equal(fs.readFileSync(path.join(root, 'receiver', 'received', 'folder', 'nested', 'small.txt'), 'utf8'), 'folder-content'); // 子文件字节正确。
    await sender.call('send', {
      path: file,
      // 测试端或通讯录的稳定设备编号。
      deviceId: receiver.deviceId
    }); // 再次发送大文件测试取消。
    const cancelled = (await waitTasks(receiver, (list) => list.some((item) => item.status === 'pending_accept'))).find((item) => item.status === 'pending_accept')!; // 第二次任务有独立临时名。
    await receiver.call('action', {
      // 当前任务或测试请求的关联编号。
      id: cancelled.id,
      // 用户或接收端希望协调的控制动作。
      action: 'accept'
    }); // 开始接收。
    await waitTasks(receiver, (list) => list.some((item) => item.id === cancelled.id && item.transferredBytes > 0)); // 确认真实 part 已出现。
    await receiver.call('action', {
      // 当前任务或测试请求的关联编号。
      id: cancelled.id,
      // 用户或接收端希望协调的控制动作。
      action: 'cancel'
    }); // 中止并等待清理。
    assert.equal(fs.readdirSync(path.join(root, 'receiver', 'received')).some((name) => name.includes(cancelled.id)), false); // 不留下当前任务 part。
    assert.deepEqual(fs.readFileSync(file), content); // 取消不删除或修改原文件。
    const queuedAt = Date.now(); // 四任务共享一 MB/s 的总计时起点。
    for (let index = 0; index < 4; index += 1) { // index 为四个独立测试任务编号。
      const queuedFile = path.join(root, 'queue-' + index + '.bin'); // 每个任务有独立原文件名。
      fs.writeFileSync(queuedFile, content); // 写入三 MB 合成内容。
      await sender.call('send', { path: queuedFile, deviceId: receiver.deviceId }); // 逐个创建真实发送任务。
      const queuedTask = (await waitTasks(receiver, (list) => list.some((item) => item.name === 'queue-' + index + '.bin'))).find((item) => item.name === 'queue-' + index + '.bin')!; // item 为新建的目录无关文件任务。
      await receiver.call('action', { id: queuedTask.id, action: 'accept' }); // 四个任务都确认，第四个应排队。
    }
    let activeCount = 0; // 当前观察到的活动接收数量。
    for (let attempt = 0; attempt < 30 && activeCount < 3; attempt += 1) { // attempt 为等待并发队列启动的有限次数。
      activeCount = Number(await receiver.call('active')); // 读取真实活动数据流数量。
      assert.ok(activeCount <= 3); // 任意观察时都不能超过上限。
      await delay(50); // 等待异步控制协调。
    }
    assert.equal(activeCount, 3); // 三任务运行，第四个排队而非被丢弃。
    await waitTasks(receiver, (list) => list.filter((item) => item.name.startsWith('queue-') && item.status === 'completed').length === 4); // 四任务最终全部提交。
    assert.ok(Date.now() - queuedAt >= 8000); // 十二 MB 在共享一 MB/s 下不能四流各获得完整额度，允许有界突发。
  }
  finally {
    await Promise.allSettled([sender.call('stop'), receiver.call('stop')]); // 两端等待流结束再关库。
    sender.child.kill(); // 异常情况下也回收测试子进程。
    receiver.child.kill(); // 不遗留后台监听。
    fs.rmSync(root, {
      // 仅在受管目录中递归创建或清理。
      recursive: true,
      // 允许目标不存在，不能据此越界清理。
      force: true, maxRetries: 5, retryDelay: 100
    }); // 仅删除本用例隔离目录。
  }
});
