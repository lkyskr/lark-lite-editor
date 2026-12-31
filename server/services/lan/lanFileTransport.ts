/** 文件协议控制与 HTTP Range 拉流；发送端统一排序共享控制，普通消息不依赖此模块。 */
import fs from 'node:fs'; // 从授权句柄直接发送原文件。
import { createHash } from 'node:crypto'; // 稳定生成接收任务 ID。
import { Readable } from 'node:stream'; // 将 fetch 正文适配为 Node 流。
import { pipeline } from 'node:stream/promises'; // 发送流错误/取消清理。
import type { Express, Request } from 'express'; // 独立对端服务挂载类型。
import type { LanDevice, LanFileTransfer } from '../../../src/types/lan'; // 对外安全模型。
import type { AuthorizedSource } from './lanSources'; // 仅本机源快照。
import { getAuthorizedSource, openSource, validFileName, validateManifest, verifySource } from './lanSources'; // 可信本机授权和网络清单边界。
import { getDb } from '../../db/connection'; // 私有字段持久化。
import { getLanSettings, listLanDevices, LanValidationError } from './lanStore'; // 设备及本机身份校验。
import { applyTransferAction, createLanTransfer, getLanTransferById, listLanTransfers } from './lanTransfers'; // 复用现有状态机和卡片。
import { activeTransfers, cleanupLegacyStaging, cleanupPart, copyAssistant, drainTransfers, meteredStream, receiveToDisk, recoverInterruptedTransfers, transferPrivate } from './lanPullStorage'; // 共用存储和并发资源。
import { FILE_PROTOCOL, notifyTransfers, transferEvents } from './lanTransferRuntime'; // 状态改变立即调度。
const busy = new Set<string>(); // 每个任务同时只允许一个控制请求。
const outputs = new Map<string, Set<AbortController>>(); // 发送端活动输出，暂停时立即中断。
let enabled = false; // 仅在独立服务启动后允许网络/助手调度。
const MAX_ACTIVE_TRANSFERS = 3; // 全局同时拉流或助手复制的任务上限。
/** req 为独立服务请求、from/to 为设备标识；返回已核验设备，无授权返回 undefined。 */
export function verifiedPeer(req: Request, from: unknown, to: unknown): LanDevice | undefined {
  const ip = String(req.socket.remoteAddress ?? '').replace(/^::ffff:/, ''); // 标准化实际 IPv4 来源。
  const self = getLanSettings(); // 本机身份与隐身设置。
  if (req.headers.origin || to !== self.deviceId || self.status === 'invisible') { // 拒绝跨站与隐身接收。
    return undefined; // 不泄露通讯录。
  }
  return listLanDevices().find((peer) => peer.deviceId === from && peer.ip === ip && !peer.blocked && peer.status !== 'offline'); // peer 为本机发现记录。
}
/** peer 为已发现设备；返回专用服务地址，非法目标抛校验错误。 */
function peerUrl(peer: LanDevice): string {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(peer.ip) || !Number.isInteger(peer.port) || peer.port < 1 || peer.port > 65535 || peer.port === Number(process.env.API_PORT || 3001)) { // 只用发现的独立端口，允许对端自定义端口，不访问管理服务。
    throw new LanValidationError('对方文件服务地址无效'); // 不向其他服务发送内容。
  }
  return 'http://' + peer.ip + ':' + peer.port; // 仅发现记录可提供地址。
}
/** peer 为对端，body 为安全控制字段；返回 JSON，超时/拒绝抛错供控制队列重试。 */
async function control(peer: LanDevice, body: object): Promise<Record<string, unknown>> {
  const response = await fetch(peerUrl(peer) + '/deliver', {
    // HTTP 请求方法。
    method: 'POST',
    // 本次请求的协议与设备身份头。
    headers: {
      // 声明 JSON 控制或原始二进制正文类型。
      'Content-Type': 'application/json'
    },
    // 仅控制元信息的 JSON 正文，不含文件字节。
    body: JSON.stringify({
      ...body,
      // 本机设备编号。
      from: getLanSettings().deviceId,
      // 指定对端设备编号。
      to: peer.deviceId,
      // 当前文件协议版本，与发现版本独立。
      fileProto: FILE_PROTOCOL
    }),
    // 禁止跟随对端重定向。
    redirect: 'error',
    // 任务取消或请求超时信号。
    signal: AbortSignal.timeout(5000)
  }); // 有界控制请求不传字节。
  if (!response.ok) { // 不把拒绝当成成功回执。
    throw new Error('文件控制请求失败'); // 不透传本机/对端路径。
  }
  return await response.json() as Record<string, unknown>; // 下一边界继续校验字段。
}
/** task 为安全任务摘要；返回不含本机路径的协议状态。 */
function wireState(task: LanFileTransfer) {
  const state = transferPrivate(task.id); // 内部控制记录。
  return {
    // 已持久化的任务状态。
    status: task.status,
    // 接收端确认的字节数。
    bytes: task.transferredBytes,
    // 当前任务尝试代号，隔离取消前的旧报文。
    attempt: state.attempt,
    // 发送端排序的共享控制修订号。
    revision: state.revision,
    // 接收端已明确同意读取字节。
    accepted: state.accepted
  }; // 严禁直接序列化私有行。
}
/** peer 为经过设备校验的来源、body 为未知控制载荷；返回安全状态，非法报文抛校验错误。 */
export async function receiveFileControl(peer: LanDevice, body: Record<string, unknown>): Promise<object> {
  const database = getDb(); // 固定请求所属数据库，异步源复核不能写入恢复后的新连接。
  if (body.fileProto !== FILE_PROTOCOL) { // 拒绝旧分片协议。
    throw new LanValidationError('文件协议不兼容，请升级双方客户端'); // 不运行旧引擎。
  }
  if (body.offer) { // Offer 只创建待接收任务。
    const offer = body.offer as Record<string, unknown>; // 网络未知对象在此收窄。
    if (typeof offer.id !== 'string' || !/^xfer_[a-z0-9_]+$/i.test(offer.id) || !validFileName(String(offer.name ?? '')) || !Number.isSafeInteger(offer.totalBytes) || Number(offer.totalBytes) < 0 || !Number.isSafeInteger(offer.attempt) || Number(offer.attempt) < 1) { // 限制标识与长度。
      throw new LanValidationError('文件信息无效'); // 不创建卡片。
    }
    const manifest = offer.isFolder ? validateManifest(offer.manifest, Number(offer.totalBytes)) : []; // 全清单验证通过才落库。
    const id = 'recv_' + createHash('sha256').update(JSON.stringify([peer.deviceId, offer.id])).digest('hex'); // 重启和重复投递幂等。
    let task = getLanTransferById(id); // 读取已有记录。
    if (!task) { // 首次建立本机任务。
      task = createLanTransfer({
        // 固定收件会话，避免异步切换误发。
        conversationId: 'dm:' + peer.deviceId,
        // 本机通讯录中的指定对端编号。
        peerDeviceId: peer.deviceId,
        // 指定接收人的展示名称。
        peerName: peer.displayName,
        // 当前任务发送或接收方向。
        direction: 'receive',
        // 文件或目录的展示名称。
        name: String(offer.name),
        // 任务声明的总字节数。
        totalBytes: Number(offer.totalBytes),
        // 是否按目录清单接收。
        isFolder: Boolean(offer.isFolder),
        // 不含绝对路径的目录成员清单。
        manifest
      }, id); // 不接受远端 savePath。
      getDb().prepare('UPDATE lan_transfers SET remote_id=?,attempt=?,revision=? WHERE id=?').run(offer.id, Number(offer.attempt), Number(offer.revision) || 0, id); // 记录原任务绑定。
    }
    else if (Number(offer.attempt) > transferPrivate(id).attempt && task.status !== 'completed' && task.status !== 'rejected') { // 取消后的新尝试须重新确认。
      if (activeTransfers.has(id)) { // 先等待旧流关闭。
        activeTransfers.get(id)?.controller.abort(); // 下一次 Offer 再协调。
        return wireState(task); // 不交叉运行。
      }
      getDb().prepare("UPDATE lan_transfers SET status='pending_accept',attempt=?,revision=?,accepted=0,transferred_bytes=0,part_path='',pending_action='' WHERE id=?").run(Number(offer.attempt), Number(offer.revision) || 0, id); // 新尝试不复用旧临时文件。
      task = getLanTransferById(id)!; // 重新读取新状态。
    }
    notifyTransfers(); // 唤醒已接收任务，重复 Offer 不重复创建。
    return wireState(task); // 不返回接收路径。
  }
  const request = body.transfer as Record<string, unknown> | undefined; // 接收方控制/状态查询。
  if (!request || typeof request.id !== 'string') { // 不把无效报文当成聊天消息。
    throw new LanValidationError('缺少文件任务'); // 返回明确协议错误。
  }
  let task = getLanTransferById(request.id); // 请求必须指向本机发送任务。
  if (!task || task.direction !== 'send' || task.peerDeviceId !== peer.deviceId || task.fileProto !== FILE_PROTOCOL) { // 禁止更新其他设备任务。
    throw new LanValidationError('无法匹配文件任务'); // 不泄露任务状态。
  }
  const state = transferPrivate(task.id); // 当前尝试和修订号。
  if (request.attempt !== state.attempt) { // 旧尝试只返回当前状态。
    return wireState(task); // 不复活已取消任务。
  }
  const action = request.action; // 接收方希望执行的共享控制。
  if (action === 'verify') { // 接收端提交前验证源文件，包括空文件和完整断点。
    const source = JSON.parse(state.source_json) as AuthorizedSource; // 已绑定的本机源。
    try {
      await verifySource(source); // 变化时路由拒绝，接收方保留 part。
    }
    catch {
      if (getDb() === database) { // 旧请求只能修改自己所属的资料库。
        applyTransferAction(task.id, 'fail', {
          // 可安全展示的错误说明，不含原始路径。
          errorMessage: '源文件已变更或不可读，请重新选择发送'
        }); // 两端都能看到来源失效。
      }
      throw new LanValidationError('源文件已变更或不可读，请重新选择发送'); // 不暴露原始磁盘异常。
    }
    if (getDb() !== database) { // 复核期间发生整库恢复。
      throw new LanValidationError('资料库已变化，请重新发起传输'); // 不读取新库同名任务状态。
    }
    return {
      ...wireState(getLanTransferById(task.id)!),
      // 源快照复核成功标记。
      verified: true
    }; // 控制过程中若状态改变，接收端仍须核查。
  }
  if (action === 'accept' && task.status === 'transferring') { // 接受意图不改变用户暂停状态。
    getDb().prepare('UPDATE lan_transfers SET accepted=1 WHERE id=?').run(task.id); // GET 只有此后允许读取。
  }
  else if (['pause', 'resume', 'cancel', 'retry', 'reject'].includes(String(action)) && request.revision === state.revision) { // 旧控制不能覆盖更新操作。
    if (action === 'reject' && !state.accepted) { // 发送端映射对方拒绝。
      getDb().prepare("UPDATE lan_transfers SET status='rejected',revision=revision+1 WHERE id=?").run(task.id); // 拒绝为终态。
    }
    else if (action !== 'reject' && !((action === 'retry' || action === 'resume') && task.status === 'transferring') && !(action === 'pause' && task.status === 'paused') && !(action === 'cancel' && task.status === 'cancelled')) { // 重复请求幂等，不因发送端已在运行阻塞接收端失败重试。
      task = applyTransferAction(task.id, action as 'pause' | 'resume' | 'cancel' | 'retry'); // 复用严格状态机。
    }
  }
  task = getLanTransferById(task.id)!; // 控制后核对实际状态。
  if (task.status === 'transferring' && Number.isSafeInteger(request.bytes) && Number(request.bytes) >= 0 && Number(request.bytes) <= task.totalBytes) { // 只使用绑定设备的合法进度。
    task = applyTransferAction(task.id, 'progress', {
      // 当前实际确认的任务进度，单位字节。
      transferredBytes: Number(request.bytes)
    }); // 不因到顶自动完成。
    if (request.status === 'completed' && request.bytes === task.totalBytes && transferPrivate(task.id).accepted) { // 接收端落盘后的完成回执。
      task = applyTransferAction(task.id, 'complete'); // 最终完成。
    }
  }
  notifyTransfers(); // 中断暂停输出并刷新队列。
  return wireState(task); // 修订号供接收端对账。
}
/** app 为独立对端 Express 实例；挂载版本/数据端点，无返回值。 */
export function mountFileRoutes(app: Express): void {
  recoverInterruptedTransfers(); // 启动时先保全覆盖备份，提交不明不自动标记完成。
  void cleanupLegacyStaging().catch(() => {
  }); // 旧任务已停止后只清理固定受管文件；权限失败保留，不影响编辑功能。
  app.get('/file-protocol', (req, res) => {
    if (!verifiedPeer(req, req.headers['x-lan-from'], req.headers['x-lan-to'])) { // 版本端点也遵循设备校验。
      res.sendStatus(403); // 不暴露服务能力。
      return; // 终止请求。
    }
    res.json({
      // 当前文件协议版本，与发现版本独立。
      fileProto: FILE_PROTOCOL
    }); // 简单版本检查，不做多协议协商。
  });
  app.get('/files/:id/:index', async (req, res) => {
    const peer = verifiedPeer(req, req.headers['x-lan-from'], req.headers['x-lan-to']); // 核对真实来源。
    const task = getLanTransferById(String(req.params.id)); // 只按本机任务定位。
    if (!peer || !task || task.direction !== 'send' || task.peerDeviceId !== peer.deviceId || task.status !== 'transferring') { // 未授权/暂停/取消不能读取。
      res.sendStatus(403); // 不暴露存在性细节。
      return; // 不打开原文件。
    }
    const state = transferPrivate(task.id); // 接受意图和尝试绑定。
    if (!state.accepted || String(state.attempt) !== req.headers['x-lan-attempt'] || !state.source_json) { // 待确认任务禁止读取。
      res.sendStatus(403); // 无字节泄露。
      return; // 终止。
    }
    const controller = new AbortController(); // 当前 HTTP 输出资源。
    const set = outputs.get(task.id) ?? new Set<AbortController>(); // 单任务可有多条成员输出，统一中止。
    set.add(controller); // 登记暂停控制。
    outputs.set(task.id, set); // 固定资源归属。
    res.once('close', () => controller.abort()); // 客户端断开立即关闭源流。
    let handle: fs.promises.FileHandle | undefined; // 打开失败时无句柄可关闭。
    try {
      const index = Number(req.params.index); // 仅整数文件下标。
      if (!Number.isSafeInteger(index) || index < 0) { // 拒绝非法编号。
        throw new LanValidationError('源文件编号无效'); // 不解析路径。
      }
      const source = JSON.parse(state.source_json) as AuthorizedSource; // 本机可信源快照。
      handle = await openSource(source, index); // 真实身份复核。
      const size = (await handle.stat()).size; // 当前句柄长度。
      const match = /^bytes=(\d+)-$/.exec(String(req.headers.range ?? 'bytes=0-')); // 只支持单段到末尾。
      const offset = match ? Number(match[1]) : -1; // 缺失合法 Range 以零开始。
      if (!Number.isSafeInteger(offset) || offset < 0 || offset >= size) { // 空文件由接收端直接创建。
        res.status(416).setHeader('Content-Range', 'bytes */' + size); // 标准不满足范围响应。
        res.end(); // 不发送正文。
        return; // finally 关闭句柄。
      }
      res.status(206).set({
        // 声明 JSON 控制或原始二进制正文类型。
        'Content-Type': 'application/octet-stream',
        // 本次响应应包含的精确字节数。
        'Content-Length': String(size - offset),
        // 单段断点续传的范围与完整长度。
        'Content-Range': 'bytes ' + offset + '-' + (size - 1) + '/' + size,
        // 声明支持字节范围请求。
        'Accept-Ranges': 'bytes'
      }); // 正文不经过 JSON/Base64。
      await pipeline(handle.createReadStream({
        // 真实断点的起始字节偏移。
        start: offset
      }), meteredStream(controller.signal, 'send', () => {
      }), res, {
        // 任务取消或请求超时信号。
        signal: controller.signal
      }); // 源流独占关闭句柄，提交前由 verify 再复核快照。
    }
    catch (error) { // error 为源变化、取消或网络故障。
      if (!controller.signal.aborted && !res.headersSent) { // 不把主动暂停当失败响应。
        applyTransferAction(task.id, 'fail', {
          // 可安全展示的错误说明，不含原始路径。
          errorMessage: '源文件已变更或不可读，请重新选择发送'
        }); // 不让发送端一直停留在传输中。
        res.status(409).json({
          // 测试或协议操作的安全错误说明。
          error: error instanceof LanValidationError ? error.message : '无法读取源文件，请重新选择发送'
        }); // 不透传原始路径。
      }
      else {
        res.destroy(); // 已发头时只能中断，不能发送伪造 JSON 字节。
      }
    }
    finally {
      await handle?.close().catch(() => {
      }); // 释放同一句柄。
      set.delete(controller); // 不保留结束资源。
      if (!set.size) { // 整个任务已无活动输出。
        outputs.delete(task.id); // 释放映射。
      }
    }
  });
  enabled = true; // 路由就绪后启动调度。
}
/** params 为页面创建参数；在线时创建卡片前核对文件协议，离线时仅信任曾发现的新协议，失败抛安全提示。 */
export async function checkTransferPeer(params: {
  sourceToken?: string;
  conversationId: string;
  peerDeviceId?: string | null;
}): Promise<void> {
  const authorization = getAuthorizedSource(String(params.sourceToken ?? '')); // 先拒绝伪造 token，不能借此探测网络。
  if (authorization.taskId && getLanTransferById(authorization.taskId)?.conversationId === params.conversationId) { // 响应丢失重试不依赖对方再次在线。
    return; // 同步创建方法会幂等返回已有任务。
  }
  if (params.conversationId === 'assistant:self') { // 助手无需对端协议。
    return; // 不发网络请求。
  }
  const peer = listLanDevices().find((item) => item.deviceId === params.peerDeviceId && !item.blocked); // item 为当前本机通讯录记录。
  if (!peer || params.conversationId !== 'dm:' + peer.deviceId) { // 禁止页面提交任意目的地址。
    throw new LanValidationError('请选择有效的私聊接收人'); // 不创建卡片。
  }
  if (peer.status === 'offline') { // 保留已知新协议设备的离线发送。
    if (peer.fileProto !== FILE_PROTOCOL) { // 未发现过的新设备不能预判协议。
      throw new LanValidationError('对方文件协议未知，请上线后重试'); // 不维护旧引擎。
    }
    return; // 创建 waiting_online 后等最新发现复核。
  }
  const db = getDb(); // 网络等待期间不能跨资料库。
  let response: Response; // 对端版本响应。
  try {
    response = await fetch(peerUrl(peer) + '/file-protocol', {
      // 本次请求的协议与设备身份头。
      headers: {
        // 请求发起设备编号。
        'X-Lan-From': getLanSettings().deviceId,
        // 请求指定目标设备编号。
        'X-Lan-To': peer.deviceId
      },
      // 禁止跟随对端重定向。
      redirect: 'error',
      // 任务取消或请求超时信号。
      signal: AbortSignal.timeout(5000)
    }); // 简单版本检查，不建设能力协商缓存。
  }
  catch {
    throw new LanValidationError('对方暂不可用，请检查网络和防火墙后重试'); // 超时不误报旧版本。
  }
  if (response.status === 404 || response.status === 405) { // 旧端没有版本接口。
    throw new LanValidationError('对方不支持新文件协议，请升级双方客户端'); // 明确升级提示。
  }
  if (!response.ok) { // 设备尚未双向发现或被拒绝。
    throw new LanValidationError('对方拒绝文件连接，请检查设备发现和屏蔽设置'); // 不创建无效任务。
  }
  const info = await response.json() as {
    fileProto?: unknown;
  }; // 外部 JSON 在此收窄。
  if (info.fileProto !== FILE_PROTOCOL || getDb() !== db) { // 协议变更/切库不能继续。
    throw new LanValidationError('文件协议不兼容或授权已失效，请重试'); // 不自动降级。
  }
  db.prepare('UPDATE lan_devices SET file_proto=? WHERE device_id=?').run(FILE_PROTOCOL, peer.deviceId); // 保存本次成功检查，后续 UDP 缺字段仍会清除。
}
/** params 为已检查对端的创建参数；同步消费 sourceToken 构造任务，提交失败令牌保留。 */
export function createAuthorizedTransfer(params: {
  sourceToken?: string;
  conversationId: string;
  peerDeviceId?: string | null;
}): LanFileTransfer {
  const record = getAuthorizedSource(String(params.sourceToken ?? '')); // 不信任页面传入名称和大小。
  if (record.taskId) { // 丢失响应重试返回同一任务。
    const task = getLanTransferById(record.taskId); // 查询已提交结果。
    if (!task || task.conversationId !== params.conversationId) { // token 不得被转用于其他会话。
      throw new LanValidationError('该授权已绑定其他任务'); // 防止重复使用。
    }
    return task; // 幂等返回。
  }
  const peer = listLanDevices().find((item) => item.deviceId === params.peerDeviceId); // 本机真实对端记录。
  if (params.conversationId !== 'assistant:self' && (!peer || peer.blocked || params.conversationId !== 'dm:' + peer.deviceId)) { // 限定私聊和助手。
    throw new LanValidationError('请选择有效的私聊接收人'); // 不创建无收件人的任务。
  }
  if (peer && peer.fileProto !== FILE_PROTOCOL) { // 已知新协议离线可创建 waiting_online。
    throw new LanValidationError(peer.status === 'offline' ? '对方文件协议未知，请上线后重试' : '对方不支持新文件协议，请升级双方客户端'); // 不启动旧引擎。
  }
  const source = record.source; // 可信本机元数据。
  const task = createLanTransfer({
    // 固定收件会话，避免异步切换误发。
    conversationId: params.conversationId,
    // 本机通讯录中的指定对端编号。
    peerDeviceId: peer?.deviceId ?? null,
    // 指定接收人的展示名称。
    peerName: peer?.displayName ?? '文件传输助手',
    // 当前任务发送或接收方向。
    direction: 'send',
    // 文件或目录的展示名称。
    name: source.name,
    // 任务声明的总字节数。
    totalBytes: source.totalBytes,
    // 是否按目录清单接收。
    isFolder: source.isFolder,
    // 不含绝对路径的目录成员清单。
    manifest: source.manifest
  }, undefined, source); // 同步事务内消费，不能并发插入。
  record.taskId = task.id; // 提交成功才绑定。
  notifyTransfers(); // 立即投递或开始助手复制。
  return task; // 不返回源路径。
}
/** task 为接收任务、peer 为发送设备；同步控制并返回最新本机任务，网络错误保留待同步动作。 */
async function syncReceive(task: LanFileTransfer, peer: LanDevice): Promise<LanFileTransfer | null> { // null 表示响应过期或尚未获得读取许可，调用方不得据此拉流。
  const db = getDb(); // 防止跨库响应写入。
  const state = transferPrivate(task.id); // 当前控制意图。
  const action = state.pending_action || (state.accepted && task.status === 'transferring' ? 'accept' : ''); // 用户确认后才请求读取授权。
  const reply = await control(peer, {
    // 绑定原始任务的控制消息。
    transfer: {
      // 当前任务或测试请求的关联编号。
      id: state.remote_id,
      // 当前任务尝试代号，隔离取消前的旧报文。
      attempt: state.attempt,
      // 发送端排序的共享控制修订号。
      revision: state.revision,
      // 用户或接收端希望协调的控制动作。
      action,
      // 接收端确认的字节数。
      bytes: task.transferredBytes,
      // 已持久化的任务状态。
      status: task.status
    }
  }); // 完成回执持续重发直到发送方确认。
  if (getDb() !== db || transferPrivate(task.id).attempt !== state.attempt || transferPrivate(task.id).pending_action !== state.pending_action) { // 忽略在途旧动作响应。
    return null; // 保留更新操作，下一轮重新请求，不把当前本机状态当作对端授权。
  }
  const current = getLanTransferById(task.id)!; // 网络等待期间可能已经完成落盘或被本机暂停。
  if (current.status !== task.status) { // 旧查询响应不能覆盖更晚的完成/取消/控制。
    return null; // 让下一轮按最新状态发送控制或完成回执，旧响应不得启动数据流。
  }
  if (!Number.isSafeInteger(reply.attempt) || !Number.isSafeInteger(reply.revision) || !['transferring', 'paused', 'cancelled', 'rejected', 'completed', 'failed', 'waiting_online'].includes(String(reply.status))) { // 边界检查。
    throw new LanValidationError('文件状态响应无效'); // 不采信畸形响应。
  }
  if (Number(reply.attempt) !== state.attempt) { // 取消重试等待新 Offer，不能拼旧断点。
    return null; // 下一次发送方 Offer 重建待确认状态。
  }
  let status = String(reply.status); // 发送端排序后的共享状态。
  if (task.status === 'pending_accept' || task.status === 'rejected' || task.status === 'completed' || (task.status === 'failed' && !state.pending_action)) { // 不自动接受、不自动重试失败。
    status = task.status; // 用户意图保持。
  }
  getDb().prepare("UPDATE lan_transfers SET status=?,revision=?,pending_action='' WHERE id=?").run(status, Number(reply.revision), task.id); // 清除已协调操作。
  notifyTransfers(); // 立即停止暂停/取消流。
  if (status === 'cancelled' && !activeTransfers.has(task.id)) { // 发送方取消暂停中的任务，也须清理旧断点。
    await cleanupPart(getLanTransferById(task.id)!); // 活动任务则交 finally 等待句柄关闭后清理。
  }
  if (status === 'transferring' && reply.accepted !== 1) { // 双端已确认接收才有权开始 GET。
    return null; // 等待下轮接受意图同步，不将“本机已点接收”当成远端已授权。
  }
  return getLanTransferById(task.id)!; // 最新公共摘要。
}
/** id 为本机任务、action 为用户动作、savePath 为可选另存为目标；等待旧流关闭再重试，返回最新摘要。 */
export async function runLocalTransferAction(id: string, action: 'accept' | 'reject' | 'pause' | 'resume' | 'cancel' | 'retry' | 'toggle_favorite', savePath?: string): Promise<LanFileTransfer> {
  const before = getLanTransferById(id); // 固定当前任务。
  if (!before) { // 不操作未知记录。
    throw new LanValidationError('文件任务不存在'); // 映射 400。
  }
  if (action === 'retry' || (action === 'accept' && before.status === 'failed')) { // 新运行必须等旧句柄关闭。
    activeTransfers.get(id)?.controller.abort(); // 请求停止旧运行。
    await activeTransfers.get(id)?.work; // 取消清理也完成后再启动。
  }
  const previous = transferPrivate(id); // 保存接收端已知发送方修订号。
  if (previous.commit_target && activeTransfers.has(id) && action !== 'toggle_favorite') { // 提交期间不允许取消与移动目标并发。
    throw new LanValidationError('文件正在保存，请稍后操作'); // 不在复制或重命名中途破坏正式目标。
  }
  if (before.direction === 'send' && action === 'retry' && !previous.source_json) { // 恢复库中的来源已经失效。
    throw new LanValidationError('文件授权已失效，请重新选择发送'); // 不自动读取恢复的外部路径。
  }
  if (action === 'retry' && before.errorMessage.includes('源文件已变更')) { // 来源版本变化不能继续沿用旧快照。
    throw new LanValidationError('请重新选择原文件创建新的发送任务'); // 不拼接新旧内容。
  }
  if (action === 'retry' && before.status === 'cancelled') { // 旧 part 必须按旧尝试名清理。
    await cleanupPart(before); // 不使用递增后的尝试定位旧文件。
  }
  if (action === 'accept' && savePath && before.status === 'failed' && previous.commit_target) { // 提交不明只能由用户另存为继续，保留已有正式目标。
    getDb().prepare("UPDATE lan_transfers SET commit_target='' WHERE id=?").run(id); // 后续若 part 缺失会从原文件重新接收。
  }
  const task = applyTransferAction(id, action, {
    savePath
  }); // 本机暂停/取消立即生效。
  if (before.direction === 'receive' && action !== 'toggle_favorite') { // 接收控制由发送端统一排序。
    getDb().prepare('UPDATE lan_transfers SET pending_action=?,revision=?,attempt=? WHERE id=?').run(action, previous.revision, previous.attempt, id); // 不自行分配共享修订或尝试。
  }
  notifyTransfers(); // 中断流并立即同步操作。
  if (action === 'cancel') { // 用户取消响应前等待句柄关闭和受管清理。
    await activeTransfers.get(id)?.work; // 活动任务 finally 负责清理。
    if (!activeTransfers.has(id)) { // 没有活动运行时也清理暂停留下的断点。
      await cleanupPart(task); // 不删除原文件或正式目标。
    }
  }
  return task; // UI 无需等待离线设备回复。
}
/** 无参数；检查状态并调度控制/三并发数据，不阻塞普通消息。 */
export function tickFileTransfers(): void {
  if (!enabled) { // 停服后不再启动任务。
    return; // 等待明确启动。
  }
  const devices = listLanDevices(); // 单次获取设备快照。
  const self = getLanSettings(); // 隐身时不传网络数据。
  for (const [id, set] of outputs) { // id 为发送任务，set 为活动输出。
    const task = getLanTransferById(id); // 当前权威状态。
    const peer = devices.find((item) => item.deviceId === task?.peerDeviceId); // 真实目标。
    if (!task || task.status !== 'transferring' || !peer || peer.blocked || peer.status === 'offline' || self.status === 'invisible') { // 活动流也遵循安全状态。
      for (const controller of set) { // controller 为每条输出控制器。
        controller.abort(); // 立即中止原文件流。
      }
    }
  }
  for (const [id, active] of activeTransfers) { // active 为当前接收/助手资源。
    const task = getLanTransferById(id); // 当前任务状态。
    const peer = devices.find((item) => item.deviceId === task?.peerDeviceId); // 网络任务目标。
    if (!task || task.status !== 'transferring' || active.db !== getDb() || (task.peerDeviceId && (!peer || peer.blocked || peer.status === 'offline' || self.status === 'invisible'))) { // 不在失效状态继续落盘。
      active.controller.abort(); // 写入最终关闭后才释放名额。
    }
  }
  for (const task of listLanTransfers()) { // task 为数据库中的安全摘要。
    if (task.fileProto !== FILE_PROTOCOL || busy.has(task.id)) { // 排除历史任务和控制重入。
      continue; // 不运行旧引擎。
    }
    if (task.conversationId === 'assistant:self' && task.status === 'transferring') { // 助手直接本机复制。
      startDownload(task); // 复用同盘存储和并发限制。
      continue; // 无网络控制。
    }
    const peer = devices.find((item) => item.deviceId === task.peerDeviceId && !item.blocked && item.status !== 'offline'); // item 为真实发现记录。
    if (!peer || self.status === 'invisible') { // 等待目标上线，不改变手动暂停。
      continue; // 保留断点。
    }
    if (peer.fileProto !== FILE_PROTOCOL && !['completed', 'cancelled', 'rejected', 'failed'].includes(task.status)) { // 最新发现覆盖历史支持。
      applyTransferAction(task.id, 'fail', {
        // 可安全展示的错误说明，不含原始路径。
        errorMessage: '对方文件协议已变化，请升级客户端后重新发送'
      }); // 不尝试旧协议。
      continue; // 不发字节。
    }
    busy.add(task.id); // 锁定本次控制。
    const db = getDb(); // 防止旧库 Promise 写回。
    const work = task.direction === 'send' ? sendOffer(task, peer) : syncReceive(task, peer).then((updated) => {
      if (updated && getDb() === db && updated.status === 'transferring' && transferPrivate(updated.id).accepted) { // 只有本次有效回应确认双方接收状态才读取。
        startDownload(updated, peer); // 队列满时留待下轮。
      }
    });
    void work.catch(() => {
    }).finally(() => busy.delete(task.id)); // 临时控制故障保留队列，下轮重试。
  }
}
/** task 为发送任务、peer 为指定接收设备；可靠重复 Offer，返回完成 Promise，不发送文件字节。 */
async function sendOffer(task: LanFileTransfer, peer: LanDevice): Promise<void> {
  if (['completed', 'rejected', 'failed'].includes(task.status)) { // 不再反复创建终态任务。
    return; // 接收方通过状态查询重发完成确认。
  }
  const state = transferPrivate(task.id); // 当前权威控制。
  await control(peer, {
    // 发送任务的无路径接收邀请。
    offer: {
      // 当前任务或测试请求的关联编号。
      id: task.id,
      // 文件或目录的展示名称。
      name: task.name,
      // 任务声明的总字节数。
      totalBytes: task.totalBytes,
      // 是否按目录清单接收。
      isFolder: task.isFolder,
      // 不含绝对路径的目录成员清单。
      manifest: task.manifest,
      // 当前任务尝试代号，隔离取消前的旧报文。
      attempt: state.attempt,
      // 发送端排序的共享控制修订号。
      revision: state.revision
    }
  }); // 不泄露私有路径或失败异常。
}
/** task 为已确认任务、peer 为可选发送设备；登记唯一数据流，无返回值。 */
function startDownload(task: LanFileTransfer, peer?: LanDevice): void {
  if (activeTransfers.has(task.id) || activeTransfers.size >= MAX_ACTIVE_TRANSFERS) { // 三任务共享并发限额。
    return; // 排队不重复拉流。
  }
  const db = getDb(); // 固定实例供回调校验。
  const state = transferPrivate(task.id); // 当前尝试。
  const controller = new AbortController(); // 整任务中断资源。
  const work = (peer ? receiveToDisk(task, controller.signal, async (index, offset) => {
    const headerController = new AbortController(); // 仅限制建立连接及等待响应头，不限制整个大文件耗时。
    const headerTimer = setTimeout(() => headerController.abort(), 15000); // 无参数回调，十五秒无响应头停止本次请求。
    let response: Response; // 本次二进制响应。
    try {
      response = await fetch(peerUrl(peer) + '/files/' + encodeURIComponent(state.remote_id) + '/' + index, {
        // 本次请求的协议与设备身份头。
        headers: {
          // 请求发起设备编号。
          'X-Lan-From': getLanSettings().deviceId,
          // 请求指定目标设备编号。
          'X-Lan-To': peer.deviceId,
          // 请求绑定的任务尝试代号。
          'X-Lan-Attempt': String(state.attempt),
          // 从真实文件长度开始的单段字节范围。
          Range: 'bytes=' + offset + '-'
        },
        // 禁止跟随对端重定向。
        redirect: 'error',
        // 任务取消或请求超时信号。
        signal: AbortSignal.any([controller.signal, headerController.signal])
      }); // 正文连续流式接收，可超过两分钟。
    }
    finally {
      clearTimeout(headerTimer); // 收到响应头后撤销总计时，避免误杀大文件/低限速传输。
    }
    const files = task.isFolder ? task.manifest.filter((entry) => !entry.isDirectory) : [{
        // 成员预期大小，单位字节。
        sizeBytes: task.totalBytes
      }]; // 编号规则与发送快照一致。
    const size = files[index].sizeBytes; // 当前成员预期长度。
    if (response.status !== 206 || response.headers.get('content-range') !== 'bytes ' + offset + '-' + (size - 1) + '/' + size || Number(response.headers.get('content-length')) !== size - offset || !response.body) { // 禁止将 200 全文追加到旧断点。
      await response.body?.cancel(); // 释放错误响应连接。
      throw new LanValidationError(response.status === 409 ? '源文件已变更或不可读，请重新发送' : '文件范围响应异常，可重试续传'); // 不写入错误正文。
    }
    return Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]); // 背压适配原始二进制正文。
  }, async () => {
    const result = await control(peer, {
      // 绑定原始任务的控制消息。
      transfer: {
        // 当前任务或测试请求的关联编号。
        id: state.remote_id,
        // 当前任务尝试代号，隔离取消前的旧报文。
        attempt: state.attempt,
        // 发送端排序的共享控制修订号。
        revision: state.revision,
        // 用户或接收端希望协调的控制动作。
        action: 'verify'
      }
    }); // 源变更不能 completed。
    if (!result.verified || result.status !== 'transferring' || result.attempt !== state.attempt) { // 不提交暂停或被新尝试替代的内容。
      throw new LanValidationError('源文件校验失败，请检查传输状态或重新发送'); // 保留 part。
    }
  }) : copyAssistant(task, controller.signal)).catch(async (error) => {
    if (peer && !controller.signal.aborted && getDb() === db && getLanTransferById(task.id)?.status === 'transferring') { // 对方暂停会先断开 TCP，控制同步可能稍后到达。
      try {
        await syncReceive(getLanTransferById(task.id)!, peer); // 先查询权威状态，避免把远端主动暂停误标失败。
      }
      catch { // 网络确实不可用时继续按错误类型处理。
        // 不把控制查询失败替换掉原始数据错误。
      }
    }
    if (!controller.signal.aborted && getDb() === db && transferPrivate(task.id).attempt === state.attempt && getLanTransferById(task.id)?.status === 'transferring') { // 取消/暂停不报失败。
      if (peer && (error instanceof TypeError || ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT'].includes(String((error as NodeJS.ErrnoException).code)))) { // 网络中断保留自动恢复语义。
        getDb().prepare("UPDATE lan_transfers SET status='waiting_online' WHERE id=?").run(task.id); // 后续心跳/控制重试恢复，手动暂停不受影响。
      }
      else {
        applyTransferAction(task.id, 'fail', {
          // 可安全展示的错误说明，不含原始路径。
          errorMessage: error instanceof LanValidationError ? error.message : '文件传输中断，请检查网络、权限和磁盘空间后重试'
        }); // 磁盘/协议故障等待用户处理。
      }
    }
  }).finally(async () => {
    if (getDb() === db && getLanTransferById(task.id)?.status === 'cancelled') { // 仅当前库取消任务清理。
      await cleanupPart(task).catch(() => {
      }); // 权限失败保留受管对象，不产生未处理拒绝或误删其他文件。
    }
    activeTransfers.delete(task.id); // 释放并发名额。
  });
  activeTransfers.set(task.id, {
    // 本次活动流的中断控制器。
    controller,
    // 句柄全部关闭后完成的任务 Promise。
    work,
    // 当前操作绑定的数据库实例。
    db,
    // 当前任务尝试代号，隔离取消前的旧报文。
    attempt: state.attempt
  }); // 在异步读取返回前登记资源。
}
/** 无参数；停止调度和所有流，等待数据句柄关闭，返回 Promise 供主进程/恢复调用。 */
export async function stopFileTransfers(): Promise<void> {
  enabled = false; // 禁止新控制/下载启动。
  for (const set of outputs.values()) { // set 为单任务输出集合。
    for (const controller of set) { // controller 为活动 HTTP 输出。
      controller.abort(); // 中止源文件读取。
    }
  }
  await drainTransfers(); // 等待接收/助手关闭。
  while (outputs.size) { // 等待发送 pipeline 的 finally 关闭句柄。
    await new Promise((resolve) => setTimeout(resolve, 10)); // resolve 为短轮询结束回调，不阻塞主线程。
  }
}
transferEvents.on('changed', () => {
  try {
    tickFileTransfers(); // 调度器内部锁定控制与数据重入。
  }
  catch { // 数据库初始化/关闭期间不启动任务。
    // 下一次明确启动或定时 tick 会重新检查。
  }
});
