import { historyPage, historyDetail } from '../../repositories/documents/history'; // 摘要与正文分开读取。
/** 历史版本的 HTTP 请求与响应映射。 */
import { Router, type Request, type Response } from 'express'; // 使用独立路由，保留现有完整路径。
import { log } from '../../logger'; // 统一记录脱敏异常。
import {
  createManualVersion, // 手动另存为命名版本（M03）
  restoreDocumentVersion, // 还原历史版本（M03）
} from '../../db'; // 历史版本所需的业务接口。

export const historyRouter = Router(); // 由服务入口统一挂载。

/**
 * 获取指定文档的历史记录与手动命名版本列表接口（M03）
 */
historyRouter.get('/api/docs/:id/versions', (req: Request, res: Response) => { // 注册历史版本列表路由
  try { // 捕获异常
    const docId = String(req.params.id); // 文档 ID
    const before = Number(req.query.before ?? Number.MAX_SAFE_INTEGER); // 游标为正整数毫秒。
    if (!Number.isSafeInteger(before) || before <= 0) {
      res.status(400).json({ error: '无效的历史游标' }); // 拒绝无效分页。
      return;
    }
    res.json(historyPage(docId, before)); // 列表只传摘要。
  } catch (err) { // 异常处理
    log('error', '读取历史记录失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: '读取历史记录失败' }); // 返回 500
  } // 捕获结束
}); // 历史版本列表路由结束

/**
 * 手动另存为命名版本接口（M03）
 */
historyRouter.post('/api/docs/:id/versions', (req: Request, res: Response) => { // 注册另存为版本路由
  try { // 捕获异常
    const docId = String(req.params.id); // 文档 ID
    const versionName = String((req.body as { versionName?: string })?.versionName ?? ''); // 版本名称
    const version = createManualVersion(docId, versionName); // 创建手动命名版本
    res.status(201).json({ version, ...historyPage(docId) }); // 返回新建版本与最新列表
  } catch (err) { // 异常处理
    log('error', '另存为版本失败', err); // 仅记录操作与安全错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '另存为版本失败' }); // 返回 400
  } // 捕获结束
}); // 另存为版本路由结束

/**
 * 还原指定历史版本接口（恢复前自动保留当前版本快照 M03）
 */
historyRouter.post('/api/docs/:id/versions/:versionId/restore', (req: Request, res: Response) => { // 注册版本还原路由
  try { // 捕获异常
    const docId = String(req.params.id); // 文档 ID
    const versionId = String(req.params.versionId); // 目标版本 ID
    const result = restoreDocumentVersion(docId, versionId); // 执行原子还原
    res.json({ ok: true, ...result, ...historyPage(docId) }); // 返回最新文档、保护快照与更新后的时间轴
  } catch (err) { // 异常处理
    log('error', '还原历史记录失败', err); // 仅记录操作与安全错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '还原历史记录失败' }); // 返回 400
  } // 捕获结束
}); // 版本还原路由结束

/** 按需查询历史详情，compare=1 时同时返回更早版本。 */
historyRouter.get('/api/docs/:id/versions/:versionId', (req, res) => {
  const result = historyDetail(req.params.id, req.params.versionId, req.query.compare === '1'); // 限定到当前文档。
  if (!result) {
    res.status(404).json({ error: '版本不存在' }); // 允许重新加载列表。
    return;
  }
  res.json(result); // 仅返回当前选区涉及的正文。
});
