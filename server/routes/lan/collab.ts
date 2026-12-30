/** 局域网群聊、独立群发、局域网广播与文件共享 HTTP 路由（阶段 E）。 */
import { Router, type Request, type Response } from 'express'; // Express 路由容器。
import { log } from '../../logger'; // 脱敏日志记录器。
import { LanValidationError } from '../../services/lan/lanStore'; // 校验异常。
import {
  createGroupConversation,
  leaveGroupConversation,
  sendLanBroadcast,
  sendMassDirectMessages,
  updateGroupConversation,
} from '../../services/lan/lanGroups'; // 群聊、群发与广播服务。
import {
  createLanShare,
  downloadLanShare,
  listLanShares,
  revokeLanShare,
} from '../../services/lan/lanShares'; // 按需文件共享服务。
import type {
  BroadcastReqParams,
  CreateLanGroupReqParams,
  CreateLanShareReqParams,
  MassSendReqParams,
  UpdateLanGroupReqParams,
} from '../../../src/types/lan'; // 共享请求类型。

/** 局域网协作路由实例，由 server/index.ts 挂载。 */
export const lanCollabRouter = Router(); // 导出路由。

/** POST /api/lan/groups：创建多人小群（LAN-07）。 */
lanCollabRouter.post('/api/lan/groups', (req: Request, res: Response) => {
  try { // 校验并建群。
    const conversation = createGroupConversation((req.body ?? {}) as CreateLanGroupReqParams); // 创建群聊。
    res.status(201).json({ conversation }); // 返回 201。
  } catch (err) { // 区分 400 与 500。
    if (err instanceof LanValidationError) {
      res.status(400).json({ error: err.message });
      return;
    }
    log('error', '创建群聊失败', err);
    res.status(500).json({ error: '创建群聊失败' });
  }
});

/** PUT /api/lan/groups/:id：更新群名、公告与成员（LAN-08）。 */
lanCollabRouter.put('/api/lan/groups/:id', (req: Request, res: Response) => {
  try { // 更新群设置。
    const conversation = updateGroupConversation(String(req.params.id), (req.body ?? {}) as UpdateLanGroupReqParams);
    res.json({ conversation });
  } catch (err) {
    if (err instanceof LanValidationError) {
      res.status(400).json({ error: err.message });
      return;
    }
    log('error', '更新群聊设置失败', err);
    res.status(500).json({ error: '更新群聊设置失败' });
  }
});

/** POST /api/lan/groups/:id/leave：退出群聊（LAN-08）。 */
lanCollabRouter.post('/api/lan/groups/:id/leave', (req: Request, res: Response) => {
  try { // 退出群聊。
    leaveGroupConversation(String(req.params.id));
    res.json({ ok: true });
  } catch (err) {
    log('error', '退出群聊失败', err);
    res.status(500).json({ error: '退出群聊失败' });
  }
});

/** POST /api/lan/mass-send：逐人独立群发（不建群 LAN-09）。 */
lanCollabRouter.post('/api/lan/mass-send', (req: Request, res: Response) => {
  try { // 独立私聊分发。
    const result = sendMassDirectMessages((req.body ?? {}) as MassSendReqParams);
    res.status(201).json(result);
  } catch (err) {
    if (err instanceof LanValidationError) {
      res.status(400).json({ error: err.message });
      return;
    }
    log('error', '独立群发失败', err);
    res.status(500).json({ error: '独立群发失败' });
  }
});

/** POST /api/lan/broadcast：向全部在线/忙碌设备发送局域网广播（LAN-10）。 */
lanCollabRouter.post('/api/lan/broadcast', (req: Request, res: Response) => {
  try { // 执行广播。
    const result = sendLanBroadcast((req.body ?? {}) as BroadcastReqParams);
    res.status(201).json(result);
  } catch (err) {
    if (err instanceof LanValidationError) {
      res.status(400).json({ error: err.message });
      return;
    }
    log('error', '局域网广播失败', err);
    res.status(500).json({ error: '局域网广播失败' });
  }
});

/** GET /api/lan/shares：查询有效共享文件列表，支持按发布者过滤（FILE-09 / FILE-10）。 */
lanCollabRouter.get('/api/lan/shares', (req: Request, res: Response) => {
  try { // 拉取有效共享。
    const ownerDeviceId = req.query.ownerDeviceId ? String(req.query.ownerDeviceId) : undefined;
    res.json({ shares: listLanShares(ownerDeviceId) });
  } catch (err) {
    log('error', '查询共享列表失败', err);
    res.status(500).json({ error: '查询共享列表失败' });
  }
});

/** POST /api/lan/shares：发布文件或目录共享（FILE-09）。 */
lanCollabRouter.post('/api/lan/shares', (req: Request, res: Response) => {
  try { // 发布共享。
    const share = createLanShare((req.body ?? {}) as CreateLanShareReqParams);
    res.status(201).json({ share });
  } catch (err) {
    if (err instanceof LanValidationError) {
      res.status(400).json({ error: err.message });
      return;
    }
    log('error', '发布共享失败', err);
    res.status(500).json({ error: '发布共享失败' });
  }
});

/** DELETE /api/lan/shares/:id：撤销共享（FILE-09）。 */
lanCollabRouter.delete('/api/lan/shares/:id', (req: Request, res: Response) => {
  try { // 撤销共享。
    revokeLanShare(String(req.params.id));
    res.json({ ok: true });
  } catch (err) {
    log('error', '撤销共享失败', err);
    res.status(500).json({ error: '撤销共享失败' });
  }
});

/** POST /api/lan/shares/:id/download：下载共享并生成接收任务与私聊文件卡（FILE-10 / E2E-05）。 */
lanCollabRouter.post('/api/lan/shares/:id/download', (req: Request, res: Response) => {
  try { // 权限与时效复核后创建接收任务。
    const transfer = downloadLanShare(String(req.params.id));
    res.status(201).json({ transfer });
  } catch (err) {
    if (err instanceof LanValidationError) {
      res.status(400).json({ error: err.message });
      return;
    }
    log('error', '下载共享失败', err);
    res.status(500).json({ error: '下载共享失败' });
  }
});
