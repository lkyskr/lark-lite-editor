/** 局域网私聊收发。独立端口仅提供消息和文件接收，绝不挂载本机管理路由。 */
import express from 'express'; // 复用项目 HTTP 解析能力。
import { isIPv4 } from 'node:net'; // 验证目标地址。
import type { Server } from 'node:http'; // 保存独立接收服务句柄。
import type { LanDevice, LanMessage } from '../../../src/types/lan'; // 对端、文件、消息契约。
import { log } from '../../logger'; // 只记录监听故障，不记录正文。
import { getLanSettings, listLanDevices } from './lanStore'; // 读取真实身份与发现结果。
import { acknowledgeDirectMessage, failDirectMessage, pendingDirectMessages, receivePeerMessage } from './lanMessages'; // 持久化、回执与永久失败标记。
import { mountFileRoutes, receiveFileControl, stopFileTransfers, tickFileTransfers } from './lanFileTransport'; // 文件流与消息投递隔离。

export const peerPort = Number(process.env.LARK_LAN_TCP_PORT || 41235); // 本机专用端口，与管理端口隔离。
let listener: Server | undefined; // 当前唯一的局域网接收服务。
let timer: ReturnType<typeof setInterval> | undefined; // 服务停止时清理轮询。
const busy = new Set<string>(); // 正在等待回执的任务编号，避免重入。
const nudgeListeners = new Set<(message: LanMessage) => void>(); // 仅通知当前进程内的桌面宿主，不重放数据库历史。

/** listener 接收首次提交的对端震动消息；返回取消订阅函数，无历史重放；回调异常不会影响投递回执。 */
export function onReceivedNudge(listener: (message: LanMessage) => void): () => void {
  nudgeListeners.add(listener); // 宿主在启动接收服务前登记，避免漏掉启动期间的实时提醒。
  return () => { // 无参数清理回调，宿主退出时解除订阅。
    nudgeListeners.delete(listener); // 不影响其它订阅者或发现服务重启。
  };
}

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

/** address 为网卡 IPv4。启动独立接收端和投递循环，无返回值，监听失败记入日志。 */
export function startPeerService(address: string): void {
  if (listener) { // 防止重复启动。
    return; // 复用现有服务。
  }
  const app = express(); // 不复用本机应用实例以隔离管理接口。
  mountFileRoutes(app); // 挂载唯一文件协议，不暴露本机管理接口。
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
      if (req.body.offer || req.body.transfer || req.body.file) { // 新文件控制或明确拒绝旧文件分片。
        res.json(await receiveFileControl(peer, req.body)); // 只返回安全状态，等待源复核完成。
        return; // 文件不进入消息处理。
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
      const received = receivePeerMessage({ // 通过既有唯一编号实现去重，返回时事务已经提交。
        id: message.id, // 回执复用发送端消息编号。
        senderDeviceId: peer.deviceId, // 设备身份以发现记录为准。
        senderName: peer.displayName, // 不接受自定义第三方发送人。
        conversationId: 'dm:' + peer.deviceId, // 禁止指定本机其它会话。
        kind: message.kind, // 接收受支持的消息类型。
        content: message.content, // 仅作为文本展示。
        meta: message.meta, // 保留图片、引用和转发摘要。
      });
      if (!received.duplicate && received.message.kind === 'nudge' && self.allowWindowNudge) { // 只处理本机允许的首次接收，重试回执不再次唤醒。
        for (const notify of nudgeListeners) { // notify 为当前进程登记的宿主回调。
          try { // 界面通知故障不能让已提交消息重复投递。
            notify(received.message); // 使用本机落库后的会话和消息编号。
          } catch { // 不把桌面通知异常当作消息失败。
            log('error', '震动提醒通知失败'); // 固定日志，不包含消息正文或用户资料。
          }
        }
      }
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
  const localTest = process.env.LARK_LAN_LOCAL_TEST === '1' && ['A', 'B'].includes(process.env.LARK_LAN_TEST_INSTANCE ?? ''); // 仅显式 A/B 模式允许不同的对端端口。
  const targetPort = localTest ? Number(process.env.LARK_LAN_TEST_PEER_TCP_PORT) : peerPort; // 正式版保持原来的专用端口约束。
  if (!isIPv4(peer.ip) || peer.port !== targetPort || (localTest && peer.ip !== '127.0.0.1')) { // 本机测试消息不能投递到真实设备。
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

/** 无参扫描本机出站队列，按任务防重入。发送异常保留原记录，下轮继续，不改变已确认状态。 */
function dispatchQueue(): void {
  try {
    tickFileTransfers(); // 半秒仅作控制重试，文件字节通过连续流传输。
    const devices = listLanDevices(); // 每轮只读取一次通讯录。
    for (const item of pendingDirectMessages()) { // item 为消息或传输任务。
      if (busy.has(item.id)) { // 跳过在途或暂停任务。
        continue; // 不阻塞其它设备。
      }
      // device 为通讯录项，仅向与私聊对应且在线的设备发送。
      const peer = devices.find((device) => 'dm:' + device.deviceId === item.conversationId && !device.blocked && device.status !== 'offline');
      if (!peer) { // 无有效目标。
        continue; // 等待设备恢复。
      }
      busy.add(item.id); // 锁定当前任务。
      const work = deliver(peer, { message: item }).then((reply) => { // reply 为对方持久化回执。
        if (listener && reply.id === item.id) { // 校验回执对应当前消息。
          acknowledgeDirectMessage(item.id); // 更新为已送达。
        }
      });
      // 永久性拒绝立即标记失败以放行同会话后续消息，临时网络故障保留排队；最终释放该任务的在途标识。
      void work.catch((err) => {
        if (err instanceof PermanentDeliveryError) { // 仅对端明确拒绝或端口非法时转失败态。
          failDirectMessage(item.id); // 普通消息永久失败后放行后续队列。
        }
      }).finally(() => busy.delete(item.id));
    }
  } catch (error) { // error 为数据库暂不可用等异常。
    log('warn', '局域网队列暂不可用', error); // 不让定时器中止主服务。
  }
}

/** 停止专用监听和发送调度，无参数及返回值，未完成的数据仍保留在本机。 */
export function stopPeerService(): void {
  void stopFileTransfers(); // 同步中止流，宿主关闭数据库前另行等待 drain。
  clearInterval(timer); // 停止队列扫描。
  listener?.close(); // 停止接受连接。
  listener = undefined; // 允许重新监听。
}
