/** 局域网私聊收发。独立端口仅提供消息和文件接收，绝不挂载本机管理路由。 */
import express from 'express'; // 复用项目 HTTP 解析能力。
import fs from 'node:fs'; // 读写有界文件分片。
import { createHash } from 'node:crypto'; // 生成不会泄露本地路径的稳定任务键。
import { isIPv4 } from 'node:net'; // 验证目标地址。
import type { Server } from 'node:http'; // 保存独立接收服务句柄。
import type { LanDevice, LanFileTransfer, LanMessage } from '../../../src/types/lan'; // 对端、文件、消息契约。
import { log } from '../../logger'; // 只记录监听故障，不记录正文。
import { getLanSettings, listLanDevices } from './lanStore'; // 读取真实身份与发现结果。
import { acknowledgeDirectMessage, failDirectMessage, pendingDirectMessages, receivePeerMessage } from './lanMessages'; // 持久化、回执与永久失败标记。
import { applyTransferAction, createLanTransfer, getLanTransferById, listLanTransfers } from './lanTransfers'; // 文件队列状态。
import { finishFile, stagingPath, validFileName } from './lanFileStorage'; // 隔离文件内容与控制消息。

export const peerPort = Number(process.env.LARK_LAN_TCP_PORT || 41235); // 本机专用端口，与管理端口隔离。
const chunkBytes = 512 * 1024; // 每片最大五百一十二千字节。
let listener: Server | undefined; // 当前唯一的局域网接收服务。
let timer: ReturnType<typeof setInterval> | undefined; // 服务停止时清理轮询。
const authorized = new Set<string>(); // 仅接收方已确认的任务可发送字节，重启后重新询问。
const busy = new Set<string>(); // 正在等待回执的任务编号，避免重入。

/** 不可重试的对端投递错误（如端口不可用或对端明确返回 4xx 拒绝），用于及时终止死循环重试。 */
class PermanentDeliveryError extends Error {
  /** 构造永久投递失败异常。 */
  constructor(message: string) {
    super(message); // 传递可读中文原因。
    this.name = 'PermanentDeliveryError'; // 固定错误类名供调度层识别。
  }
}

/** 规范化套接字远端地址，兼容双栈系统返回的 IPv4-mapped IPv6（::ffff:x.x.x.x）格式。 */
export function normalizeRemoteIp(raw: string | undefined): string {
  const addr = String(raw ?? '').trim(); // 清洗空值与空白字符。
  if (addr.startsWith('::ffff:')) { // 剥离 IPv4 映射前缀。
    return addr.slice(7); // 返回纯 IPv4 地址用于精确匹配通讯录。
  }
  return addr; // 其余地址原样返回。
}

/** file 为发送端元信息，peer 为已发现的发送设备，offset 为起始字节，data 为分片或探测空值。返回落库状态，校验或写入异常交路由处理。 */
async function receiveFile(file: LanFileTransfer, peer: LanDevice, offset: unknown, data: unknown): Promise<LanFileTransfer> {
  if (!/^xfer_[a-z0-9_]+$/i.test(file.id) || !validFileName(file.name) || !Number.isSafeInteger(file.totalBytes) || file.totalBytes < 0) { // 校验外部标识和大小。
    throw new Error('无效的文件信息'); // 不创建非法任务。
  }
  if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) { // 显式校验分片偏移量为非负安全整数。
    throw new Error('无效的分片偏移量'); // 拒绝非法偏移。
  }
  if (data !== undefined && typeof data !== 'string') { // 仅允许省略探测或合法 Base64 字符串。
    throw new Error('无效的文件分片数据'); // 拒绝非字符串载荷。
  }
  const id = 'recv_' + createHash('sha256').update(JSON.stringify([peer.deviceId, file.id])).digest('hex'); // 重试和重启均映射至同一记录。
  let task = getLanTransferById(id); // 查询接收端的真实进度。
  if (!task) { // 首次只呈现接收请求，绝不按外部指定路径写入。
    const manifest = file.manifest ?? []; // 文件夹相对路径清单。
    let total = 0; // 累计各项字节。
    for (const entry of manifest) { // entry 为每个待接收的目录成员。
      if (!Number.isSafeInteger(entry.sizeBytes) || entry.sizeBytes < 0 || !entry.relativePath.split('/').every(validFileName)) { // 防止越界与非法大小。
        throw new Error('无效的目录成员'); // 拒绝不安全目录。
      }
      total += entry.sizeBytes; // 累计成员长度。
    }
    if (file.isFolder && total !== file.totalBytes) { // 确保解包范围一致。
      throw new Error('目录长度不符'); // 不允许截断。
    }
    return createLanTransfer({ // 本机重新构造任务，不采信远端状态或路径。
      conversationId: 'dm:' + peer.deviceId, // 只允许该设备自己的私聊。
      peerDeviceId: peer.deviceId, // 取本机验证的编号。
      peerName: peer.displayName, // 显示实际发布人。
      direction: 'receive', // 强制等待本机接收。
      name: file.name, // 仅使用合法文件名。
      totalBytes: file.totalBytes, // 预期字节总数。
      isFolder: Boolean(file.isFolder), // 是否按清单解包。
      manifest, // 交由队列再次规范化。
    }, id);
  }
  if (task.status !== 'transferring' || task.transferredBytes !== offset) { // 未接收、暂停或重复分片均只返回实际进度。
    return task; // 不重复写入。
  }
  if (data === undefined) { // 询问接收意向时不附带任何文件字节。
    return task; // 仅返回状态供发送方判断。
  }
  const piece = Buffer.from(data, 'base64'); // 解码本轮有界分片。
  if (piece.length > chunkBytes || offset + piece.length > task.totalBytes) { // 拦截超过已批准长度的内容。
    throw new Error('文件分片越界'); // 禁止写入。
  }
  const filePath = stagingPath(id); // 使用接收端生成的安全暂存路径。
  const fd = fs.openSync(filePath, offset ? 'r+' : 'w'); // 首片创建文件，后续按确认偏移续写。
  try {
    if (fs.fstatSync(fd).size < offset || fs.writeSync(fd, piece, 0, piece.length, offset) !== piece.length) { // 检查断点与完整写入。
      throw new Error('本地文件写入不完整'); // 不发送成功回执。
    }
  } finally {
    fs.closeSync(fd); // 即使写入失败也关闭文件。
  }
  if (offset + piece.length === task.totalBytes) { // 末片先完成落盘再通知发送端。
    await finishFile(task); // 等待完整写入。
    task = getLanTransferById(id) ?? task; // 读取最终状态。
  } else {
    task = applyTransferAction(id, 'progress', { transferredBytes: offset + piece.length }); // 仅确认实际写入的长度。
  }
  return task; // 调用方只公开进度与状态。
}

/** address 为网卡 IPv4。启动独立接收端和投递循环，无返回值，监听失败记入日志。 */
export function startPeerService(address: string): void {
  if (listener) { // 防止重复启动。
    return; // 复用现有服务。
  }
  const app = express(); // 不复用本机应用实例以隔离管理接口。
  // req 为对端请求，res 仅返回消息编号或字节进度，异常不暴露本机信息。
  app.post('/deliver', express.json({ limit: '12mb' }), async (req, res) => {
    const self = getLanSettings(); // 获取本机身份和接收偏好。
    const remoteIp = normalizeRemoteIp(req.socket.remoteAddress); // 兼容 IPv4-mapped IPv6 来源地址。
    // device 为本机已发现记录，要求来源地址、设备编号及状态一致。
    const peer = listLanDevices().find((device) => device.ip === remoteIp && device.deviceId === req.body?.from);
    if (!peer || peer.blocked || peer.status === 'offline' || req.headers.origin || req.body.to !== self.deviceId || self.status === 'invisible') { // 不接受跨站请求和被屏蔽设备。
      res.sendStatus(403); // 不返回通讯录信息。
      return; // 不进行持久化。
    }
    try {
      if (req.body.file) { // 文件仅能建立本机待确认任务。
        const task = await receiveFile(req.body.file, peer, req.body.offset, req.body.data); // 接收并验证文件。
        res.json({ status: task.status, bytes: task.transferredBytes }); // 不泄露接收目录。
        return; // 避免额外生成文本消息。
      }
      const message = req.body.message as LanMessage; // 只接受已知消息结构。
      if (!/^msg_[a-z0-9_]+$/i.test(message.id) || typeof message.content !== 'string' || message.kind === 'file') { // 文件必须走独立通道。
        res.sendStatus(400); // 拒绝未知输入。
        return; // 不生成无效聊天记录。
      }
      const image = message.meta?.imageUrl; // 图片只接受内嵌位图，禁止远端 URL。
      if (image && !/^data:image\/(png|jpeg|webp);base64,/i.test(image)) { // 避免自动加载外部地址。
        res.sendStatus(400); // 拒绝非法图片。
        return; // 不插入记录。
      }
      receivePeerMessage({ // 通过既有唯一编号实现去重。
        id: message.id, // 回执复用发送端消息编号。
        senderDeviceId: peer.deviceId, // 设备身份以发现记录为准。
        senderName: peer.displayName, // 不接受自定义第三方发送人。
        conversationId: 'dm:' + peer.deviceId, // 禁止指定本机其它会话。
        kind: message.kind, // 接收受支持的消息类型。
        content: message.content, // 仅作为文本展示。
        meta: message.meta, // 保留图片、引用和转发摘要。
      });
      res.json({ id: message.id }); // 事务完成后才确认送达。
    } catch { // 非法内容或本机磁盘错误均不得回执成功。
      res.sendStatus(422); // 通知对方本次未接收。
    }
  });
  listener = app.listen(peerPort, address); // 仅绑定当前选择的网卡。
  // error 为端口冲突等监听失败，保留本机编辑能力。
  listener.on('error', (error) => log('warn', '局域网接收端启动失败', error));
  timer = setInterval(dispatchQueue, 500); // 每半秒检查新任务及未确认的私聊。
}

/** peer 为目标，body 为消息或分片。返回经对端确认的结果，网络异常由队列稍后重试，4xx 明确拒绝则抛出永久失败。 */
async function deliver(peer: LanDevice, body: object) {
  if (!isIPv4(peer.ip) || peer.port !== peerPort) { // 只使用本应用的专用协议端口。
    throw new PermanentDeliveryError('对方端口不是局域网接收服务端口'); // 避免永久死循环重试。
  }
  const response = await fetch('http://' + peer.ip + ':' + peer.port + '/deliver', { // 目标只能来自发现列表。
    method: 'POST', // 不缓存投递请求。
    redirect: 'error', // 不向重定向地址发送内容。
    headers: { 'Content-Type': 'application/json' }, // 按独立协议序列化。
    body: JSON.stringify({ ...body, from: getLanSettings().deviceId, to: peer.deviceId }), // 双方编号用于路由匹配。
    signal: AbortSignal.timeout(10000), // 十秒无响应后由队列重试。
  });
  if (!response.ok) { // 区分永久拒绝与可重试的临时异常。
    if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) { // 400/403/404/413/422 属于明确拒绝。
      throw new PermanentDeliveryError(`对端拒绝接收（HTTP ${response.status}）`); // 终止队列阻塞并反馈失败态。
    }
    throw new Error('对端暂未确认'); // 5xx/408/429 保留队列稍后重试。
  }
  return await response.json() as { id?: string; bytes?: number; status?: string }; // 回执包含消息号或字节数和状态。
}

/** task 为发送任务，peer 为目标，通过接收方确认的偏移续传一次，失败保留本地文件。 */
async function sendChunk(task: LanFileTransfer, peer: LanDevice): Promise<void> {
  const source = stagingPath(task.id); // 只读取用户明确上传的文件。
  if (!fs.existsSync(source)) { // 客户端可能仍在上传。
    return; // 等待发布完成。
  }
  const file = { // 只公开文件元信息，绝不传递本机路径。
    id: task.id, // 对端幂等任务号。
    name: task.name, // 接收确认的文件名。
    totalBytes: task.totalBytes, // 声明总长。
    isFolder: task.isFolder, // 是否需要解包。
    manifest: task.manifest, // 文件夹明细。
  };
  if (!authorized.has(task.id)) { // 先等接收方明确接收，拒绝或暂停时不发送内容。
    const offer = await deliver(peer, { file, offset: task.transferredBytes }); // 探测只带任务头。
    if (offer.status === 'transferring') { // 接收方已同意。
      authorized.add(task.id); // 下一轮开始分片。
    } else if (offer.status === 'rejected' || offer.status === 'cancelled') { // 对方明确拒绝。
      applyTransferAction(task.id, 'fail', { errorMessage: '对方拒绝了文件，请重新发起' }); // 停止重复探测。
    } else if (offer.status === 'completed' && offer.bytes === task.totalBytes) { // 处理末片回执丢失后重启。
      applyTransferAction(task.id, 'progress', { transferredBytes: offer.bytes }); // 对端核实完成。
      fs.rmSync(source, { force: true }); // 释放已确认文件。
    }
    return; // 本轮不发送任何真实内容。
  }
  const offset = task.transferredBytes; // 已确认字节数。
  const piece = Buffer.alloc(Math.min(chunkBytes, task.totalBytes - offset)); // 控制并发内存消耗。
  const fd = fs.openSync(source, 'r'); // 每轮读取独立分片。
  try {
    if (fs.readSync(fd, piece, 0, piece.length, offset) !== piece.length) { // 拒绝发送不完整内容。
      throw new Error('暂存文件已改变'); // 保留原有进度。
    }
  } finally {
    fs.closeSync(fd); // 避免长期持有文件句柄。
  }
  const reply = await deliver(peer, { // 不发送本机绝对路径和错误信息。
    file, // 对端复核已确认任务。
    offset, // 从对方已确认的位置继续。
    data: piece.toString('base64'), // 编码二进制分片。
  });
  if (reply.status !== 'transferring') { // 暂停、取消、完成时撤销内存授权。
    authorized.delete(task.id); // 需要重发时必须先重新探测。
  }
  if (reply.status === 'rejected' || reply.status === 'cancelled') { // 对端已明确终止。
    applyTransferAction(task.id, 'fail', { errorMessage: '接收方已拒绝或取消' }); // 显示原因。
    return; // 不再主动发送。
  }
  if (reply.bytes !== offset + piece.length || (reply.bytes === task.totalBytes && reply.status !== 'completed')) { // 未确认整片时重试相同位置。
    return; // 不伪造完成。
  }
  const updated = applyTransferAction(task.id, 'progress', { transferredBytes: reply.bytes }); // 仅使用对端已确认字节数。
  if (updated.status === 'completed') { // 对端已完整落盘。
    fs.rmSync(source, { force: true }); // 释放发送缓存。
  }
}

/** 无参扫描本机出站队列，按任务防重入。发送异常保留原记录，下轮继续，不改变已确认状态。 */
function dispatchQueue(): void {
  try {
    const devices = listLanDevices(); // 每轮只读取一次通讯录。
    for (const item of [...pendingDirectMessages(), ...listLanTransfers()]) { // item 为消息或传输任务。
      if (busy.has(item.id) || ('direction' in item && (item.direction !== 'send' || item.status !== 'transferring'))) { // 跳过在途或暂停任务。
        continue; // 不阻塞其它设备。
      }
      // device 为通讯录项，仅向与私聊对应且在线的设备发送。
      const peer = devices.find((device) => 'dm:' + device.deviceId === item.conversationId && !device.blocked && device.status !== 'offline');
      if (!peer) { // 无有效目标。
        continue; // 等待设备恢复。
      }
      busy.add(item.id); // 锁定当前任务。
      const work = 'direction' in item ? sendChunk(item, peer) : deliver(peer, { message: item }).then((reply) => { // reply 为对方持久化回执。
        if (listener && reply.id === item.id) { // 校验回执对应当前消息。
          acknowledgeDirectMessage(item.id); // 更新为已送达。
        }
      });
      // 永久性拒绝立即标记失败以放行同会话后续消息，临时网络故障保留排队；最终释放该任务的在途标识。
      void work.catch((err) => {
        if (err instanceof PermanentDeliveryError) { // 仅对端明确拒绝或端口非法时转失败态。
          if ('direction' in item) { // 文件传输任务标记失败原因并撤销内存授权。
            authorized.delete(item.id); // 清除授权状态。
            applyTransferAction(item.id, 'fail', { errorMessage: err.message }); // 落库失败状态。
          } else { // 私聊消息标记失败以解除队头阻塞。
            failDirectMessage(item.id); // 放行同会话后续待发消息。
          }
        }
      }).finally(() => busy.delete(item.id));
    }
  } catch (error) { // error 为数据库暂不可用等异常。
    log('warn', '局域网队列暂不可用', error); // 不让定时器中止主服务。
  }
}

/** 停止专用监听和发送调度，无参数及返回值，未完成的数据仍保留在本机。 */
export function stopPeerService(): void {
  authorized.clear(); // 重新启动后不复用以前的内存授权。
  clearInterval(timer); // 停止队列扫描。
  listener?.close(); // 停止接受连接。
  listener = undefined; // 允许重新监听。
}
