import { stageSource } from '../../services/lan/lanFileStorage'; // 真实文件内容单独流式暂存。
/** 局域网文件直传任务 HTTP 路由（阶段 D）。 */
import { Router, type Request, type Response } from 'express'; // Express 路由容器。
import { log } from '../../logger'; // 脱敏日志记录器。
import { LanValidationError } from '../../services/lan/lanStore'; // 参数校验异常。
import {
  acceptAllPendingTransfers,
  applyTransferAction,
  createLanTransfer,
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
lanTransfersRouter.post('/api/lan/transfers', (req: Request, res: Response) => {
  try { // 校验并创建任务。
    const body = (req.body ?? {}) as CreateLanTransferReqParams; // 解析请求体。
    const transfer = createLanTransfer(body); // 写入任务与消息卡。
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
    res.json(result); // 返回数量与最新列表。
  } catch (err) { // 异常处理。
    log('error', '批量接收文件失败', err); // 记录脱敏日志。
    res.status(500).json({ error: '批量接收文件失败' }); // 返回 500。
  }
});

/** POST /api/lan/transfers/:id/action：执行任务状态机操作（accept/reject/pause/resume/cancel/retry/progress/fail/toggle_favorite）。 */
lanTransfersRouter.post('/api/lan/transfers/:id/action', (req: Request, res: Response) => {
  try { // 执行状态跃迁。
    const id = String(req.params.id); // 任务 ID。
    const body = (req.body ?? {}) as {
      action?: 'accept' | 'reject' | 'pause' | 'resume' | 'cancel' | 'retry' | 'progress' | 'fail' | 'toggle_favorite';
      savePath?: string;
      transferredBytes?: number;
      errorMessage?: string;
    };
    if (!body.action || body.action === 'progress' || body.action === 'fail') { // 校验必填动作。
      res.status(400).json({ error: '不允许的传输操作' }); // 返回 400。
      return; // 终止。
    }
    const transfer = applyTransferAction(id, body.action, {
      savePath: body.savePath,
      transferredBytes: body.transferredBytes,
      errorMessage: body.errorMessage,
    });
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

/** req 携带用户选择的文件流与任务号，res 返回上传后的真实状态。失败时不泄露磁盘路径。 */
lanTransfersRouter.post('/api/lan/transfers/:id/source', async (req, res) => {
  try {
    if (!req.is('application/octet-stream')) { // 防止表单或已解析的 JSON 被当作文件。
      res.sendStatus(415); // 仅允许二进制流。
      return; // 拒绝错误请求。
    }
    const transfer = await stageSource(String(req.params.id), req); // 等待完整暂存。
    res.json({ transfer }); // 更新本机状态。
  } catch { // 上传中断或空间不足。
    res.status(400).json({ error: '文件暂存失败，请检查文件与可用空间' }); // 返回可读错误。
  }
});
