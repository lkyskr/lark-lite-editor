/** 双进程集成测试子端，只接受 IPC 操作，所有资料和接收路径由测试父进程指定。 */
import path from 'node:path'; // 隔离库和接收目录。
import { setTimeout as delay } from 'node:timers/promises'; // 只在夹具中延迟真实控制响应，复现接收确认竞态。
import { initDatabase, closeDatabase } from '../server/db'; // 独立进程唯一数据库。
import { getLanSettings, updateLanSettings, upsertDiscoveredDevice } from '../server/services/lan/lanStore'; // 测试设备发现。
import { ensureDmConversation } from '../server/services/lan/lanMessages'; // 真实私聊入口。
import { authorizeSource } from '../server/services/lan/lanSources'; // 真实授权扫描。
import { checkTransferPeer, createAuthorizedTransfer, runLocalTransferAction, stopFileTransfers } from '../server/services/lan/lanFileTransport'; // 真实文件引擎。
import { startPeerService, stopPeerService } from '../server/services/lan/lanPeer'; // 独立端口 HTTP 服务。
import { listLanTransfers } from '../server/services/lan/lanTransfers'; // 状态查询。
import { activeTransfers, transferPrivate } from '../server/services/lan/lanPullStorage'; // 测试确认真实断点和共享并发上限。
/** 测试父端的 IPC 请求，严格限定辅助操作。 */
interface WorkerRequest {
  id: number; // 请求与响应关联编号。
  op: string; // 操作名称。
  value: Record<string, string | number>; // 受控测试参数。
}
const root = process.env.LARK_DATA_DIR!; // 父端生成的隔离目录。
let holdPendingStatus = false; // 父端可暂缓首次待接收查询的真实响应。
let heldStatus = false; // 标记真实 HTTP 响应已经到达且正在等待释放。
const originalFetch = globalThis.fetch; // 保存真实网络实现，测试不伪造任何响应正文。
/** input 为真实请求，options 为请求选项；仅对指定待接收响应增加网络延迟，返回原始响应。 */
globalThis.fetch = async (input, options) => {
  const response = await originalFetch(input, options); // 仍访问真实对端服务。
  if (holdPendingStatus && typeof options?.body === 'string' && options.body.includes('"status":"pending_accept"')) { // 只延迟查询，不延迟字节或其他控制。
    heldStatus = true; // 通知父端可在旧查询返回前执行“接收”。
    while (holdPendingStatus) { // 父端 IPC 仍可处理，事件循环不阻塞。
      await delay(10); // 夹具短等待，模拟网络排队。
    }
    heldStatus = false; // 该真实响应现在可以交回生产调用方。
  }
  return response; // 不替换状态码、头或正文。
};
await initDatabase(path.join(root, 'test.sqlite')); // 不打开真实资料库。
updateLanSettings({
  // 用户确认的文件接收根目录。
  saveDir: path.join(root, 'received')
}); // 固定测试接收位置。
startPeerService('127.0.0.1'); // 回环测试不使用真实局域网。
process.send?.({
  // 测试子端已经初始化的就绪标记。
  ready: true,
  // 测试端或通讯录的稳定设备编号。
  deviceId: getLanSettings().deviceId,
  // 对端独立文件服务端口。
  port: Number(process.env.LARK_LAN_TCP_PORT)
}); // 只回传测试设备信息。
/** request 为父端 IPC 请求；返回对应测试操作结果，错误序列化给断言使用。 */
process.on('message', async (request: WorkerRequest) => {
  try {
    let result: unknown; // 当前操作的响应值。
    const value = request.value; // 父端受控参数。
    if (request.op === 'peer') { // 模拟双方已发现设备。
      result = upsertDiscoveredDevice({
        // 测试端或通讯录的稳定设备编号。
        deviceId: String(value.deviceId),
        // 设备展示名称。
        displayName: '测试端',
        // 本机已发现设备的 IPv4 地址。
        ip: '127.0.0.1',
        // 对端独立文件服务端口。
        port: Number(value.port),
        // 当前文件协议版本，与发现版本独立。
        fileProto: 2,
        // 已持久化的任务状态。
        status: 'online'
      }); // 不广播真实设备。
      ensureDmConversation(String(value.deviceId)); // 建立真实私聊。
    }
    else if (request.op === 'send') { // 原路径授权发送。
      const item = await authorizeSource(String(value.path)); // 测试构造的原文件。
      await checkTransferPeer({
        // 短期随机授权令牌，不含路径。
        sourceToken: item.sourceToken,
        // 固定收件会话，避免异步切换误发。
        conversationId: 'dm:' + value.deviceId,
        // 本机通讯录中的指定对端编号。
        peerDeviceId: String(value.deviceId)
      }); // 与 HTTP 入口一样，创建前真实核对版本。
      result = createAuthorizedTransfer({
        // 短期随机授权令牌，不含路径。
        sourceToken: item.sourceToken,
        // 固定收件会话，避免异步切换误发。
        conversationId: 'dm:' + value.deviceId,
        // 本机通讯录中的指定对端编号。
        peerDeviceId: String(value.deviceId)
      }); // 不上传字节。
    }
    else if (request.op === 'action') { // 真实用户动作入口。
      result = await runLocalTransferAction(String(value.id), value.action as 'accept' | 'pause' | 'resume' | 'cancel' | 'retry'); // 严格动作由生产入口检查。
    }
    else if (request.op === 'settings') { // 控制测试限速。
      result = updateLanSettings({
        // 沿用配置名，实际业务单位为 MB/s。
        speedLimitMbps: Number(value.rate)
      }); // 单位 MB/s。
    }
    else if (request.op === 'hold-status') { // 控制夹具网络延迟，生产代码没有测试开关。
      holdPendingStatus = Boolean(value.enabled); // 父端指定保持或释放真实响应。
      result = true; // 延迟开关已应用。
    }
    else if (request.op === 'is-held') { // 查询旧状态响应是否已经抵达。
      result = heldStatus; // 仅观察夹具延迟，不改变生产状态。
    }
    else if (request.op === 'active') { // 只观察实际活动数据任务数量，不驱动生产状态。
      result = activeTransfers.size; // 验证三任务上限。
    }
    else if (request.op === 'list') { // 返回安全任务与测试专用 part 路径。
      result = listLanTransfers().map((task) => ({
        ...task,
        // 测试专用的受管临时路径观察值。
        part: transferPrivate(task.id).part_path
      })); // task 为测试资料中的单项任务。
    }
    else if (request.op === 'restart') { // 模拟程序正常退出后从同一个隔离库重开。
      holdPendingStatus = false; // 重启不能遗留夹具控制响应。
      stopPeerService(); // 停止监听和新调度。
      await stopFileTransfers(); // 所有旧句柄关闭后才能关库。
      closeDatabase(); // 真实关闭原 SQLite 连接。
      await initDatabase(path.join(root, 'test.sqlite')); // 重开持久化任务和断点。
      startPeerService('127.0.0.1'); // 同端口恢复，等待对端重试控制。
      result = true; // 完成重启。
    }
    else if (request.op === 'stop') { // 正常停机。
      holdPendingStatus = false; // 失败清理时也释放夹具延迟。
      stopPeerService(); // 先停止监听和调度。
      await stopFileTransfers(); // 等待数据流关闭。
      closeDatabase(); // 释放隔离库文件。
      process.send?.({
        // 当前任务或测试请求的关联编号。
        id: request.id,
        // 固定测试操作的返回值。
        result: true
      }); // 确认关闭完成。
      process.exit(0); // 测试子进程退出。
    }
    else {
      throw new Error('未知测试操作'); // 不执行任意代码。
    }
    process.send?.({
      // 当前任务或测试请求的关联编号。
      id: request.id,
      // 固定测试操作的返回值。
      result
    }); // 关联父端请求。
  }
  catch (error) { // error 为被测操作异常。
    process.send?.({
      // 当前任务或测试请求的关联编号。
      id: request.id,
      // 测试或协议操作的安全错误说明。
      error: error instanceof Error ? error.message : '操作失败'
    }); // 交父端明确断言。
  }
});
