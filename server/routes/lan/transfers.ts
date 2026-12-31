import { checkTransferPeer, createAuthorizedTransfer, runLocalTransferAction } from '../../services/lan/lanFileTransport'; // 桌面授权与共享控制入口。
import { notifyTransfers } from '../../services/lan/lanTransferRuntime'; // 批量接受后唤醒调度。
/** 局域网文件直传任务 HTTP 路由（阶段 D）。 */
import { Router, type Request, type Response } from 'express'; // Express 路由容器。
import { log } from '../../logger'; // 脱敏日志记录器。
import { LanValidationError } from '../../services/lan/lanStore'; // 参数校验异常。
import {
  acceptAllPendingTransfers,
  listLanTransfers,
} from '../../services/lan/lanTransfers'; // 文件直传状态机服务。
import type { CreateLanTransferReqParams } from '../../../src/types/lan'; // 共享请求类型。

/** 文件传输路由实例，由 server/index.ts 挂载。 */
export const lanTransfersRouter = Router(); // 导出路由。

/** GET /api/lan/transfers：查询全部文件传输任务列表。 */
lanTransfersRouter.get('/api/lan/transfers', (_req: Request, res: Response) => {
  try { // 拉取任务队列。
    res.json({ transfers: listLanTransfers() }); // 返回任务列表。
  } catch (err) { // 异常处理。
    log('error', '查询文件传输队列失败', err); // 记录脱敏日志。
    res.status(500).json({ error: '查询文件传输队列失败' }); // 返回 500。
  }
});

/** POST /api/lan/transfers：创建文件或文件夹传输任务并同步写入聊天文件卡片。 */
lanTransfersRouter.post('/api/lan/transfers', async (req: Request, res: Response) => {
  try { // 校验并创建任务。
    const body = (req.body ?? {}) as CreateLanTransferReqParams; // 解析请求体。
    await checkTransferPeer(body); // 创建卡片前核对在线协议或离线已知能力。
    const transfer = createAuthorizedTransfer(body); // 只接受本机授权 token，不接受原路径或伪造元数据。
    res.status(201).json({ transfer }); // 返回 201。
  } catch (err) { // 区分 400 与 500。
    if (err instanceof LanValidationError) { // 越界路径或空名称返回 400。
      res.status(400).json({ error: err.message }); // 返回原因。
      return; // 终止。
    }
    log('error', '创建文件传输任务失败', err); // 记录脱敏日志。
    res.status(500).json({ error: '创建文件传输任务失败' }); // 返回 500。
  }
});

/** POST /api/lan/transfers/accept-all：批量接收所有待接收任务（不影响已完成与失败项 FILE-04）。 */
lanTransfersRouter.post('/api/lan/transfers/accept-all', (_req: Request, res: Response) => {
  try { // 执行批量接收。
    const result = acceptAllPendingTransfers(); // 仅处理 pending_accept。
    notifyTransfers(); // 立即进入接收队列。
    res.json(result); // 返回数量与最新列表。
  } catch (err) { // 异常处理。
    log('error', '批量接收文件失败', err); // 记录脱敏日志。
    res.status(500).json({ error: '批量接收文件失败' }); // 返回 500。
  }
});

/** POST /api/lan/transfers/:id/action：执行任务状态机操作（accept/reject/pause/resume/cancel/retry/progress/fail/toggle_favorite）。 */
lanTransfersRouter.post('/api/lan/transfers/:id/action', async (req: Request, res: Response) => {
  try { // 执行状态跃迁。
    const id = String(req.params.id); // 任务 ID。
    const body = (req.body ?? {}) as {
      action?: 'accept' | 'reject' | 'pause' | 'resume' | 'cancel' | 'retry' | 'progress' | 'fail' | 'toggle_favorite';
      savePath?: string;
      transferredBytes?: number;
      errorMessage?: string;
    };
    if (!body.action || !['accept', 'reject', 'pause', 'resume', 'cancel', 'retry', 'toggle_favorite'].includes(body.action)) { // 严格动作白名单，禁止注入内部 complete。
      res.status(400).json({ error: '不允许的传输操作' }); // 返回 400。
      return; // 终止。
    }
    const transfer = await runLocalTransferAction(id, body.action as 'accept' | 'reject' | 'pause' | 'resume' | 'cancel' | 'retry' | 'toggle_favorite', body.savePath); // 等待旧运行退出再重试。
    res.json({ transfer }); // 返回最新任务状态。
  } catch (err) { // 区分 400 与 500。
    if (err instanceof LanValidationError) { // 非法状态跃迁返回 400。
      res.status(400).json({ error: err.message }); // 返回原因。
      return; // 终止。
    }
    log('error', '更新文件传输状态失败', err); // 记录脱敏日志。
    res.status(500).json({ error: '更新文件传输状态失败' }); // 返回 500。
  }
});
