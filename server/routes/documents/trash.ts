/** 回收站的 HTTP 请求与响应映射。 */
import { Router, type Request, type Response } from 'express'; // 使用独立路由，保留现有完整路径。
import { log } from '../../logger'; // 统一记录脱敏异常。
import {
  getTrashSubtreeImpact, // 统计彻底删除影响数量（M02）
  listDocumentMetas, // 查询未删除文档列表
  listTrashDocuments, // 查询回收站列表（M01）
  purgeFromTrash, // 彻底永久删除（M02）
  restoreFromTrash, // 从回收站恢复（M01）
} from '../../db'; // 回收站所需的业务接口。

export const trashRouter = Router(); // 由服务入口统一挂载。

/**
 * 获取回收站全部节点列表接口（M01）
 */
trashRouter.get('/api/trash', (_req: Request, res: Response) => { // 注册回收站列表路由
  try { // 捕获异常
    res.json({ items: listTrashDocuments() }); // 返回回收站节点数组
  } catch (err) { // 异常处理
    log('error', '读取回收站失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: '读取回收站失败' }); // 返回 500
  } // 捕获结束
}); // 回收站列表路由结束

/**
 * 统计彻底删除指定回收站节点将影响的文档与文件夹数量接口（M02）
 */
trashRouter.get('/api/trash/:id/impact', (req: Request, res: Response) => { // 注册影响范围查询路由
  try { // 捕获异常
    const id = String(req.params.id); // 节点 ID
    res.json(getTrashSubtreeImpact(id)); // 返回影响统计
  } catch (err) { // 异常处理
    log('error', '统计彻底删除影响失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: '统计影响范围失败' }); // 返回 500
  } // 捕获结束
}); // 影响查询路由结束

/**
 * 从回收站恢复指定节点及整棵子树接口（支持原父目录缺失时指定目标目录 M01）
 */
trashRouter.post('/api/trash/:id/restore', (req: Request, res: Response) => { // 注册恢复路由
  try { // 捕获异常
    const id = String(req.params.id); // 节点 ID
    const body = (req.body ?? {}) as { targetParentId?: string | null }; // 读取可选目标目录
    const result = restoreFromTrash(id, body.targetParentId); // 执行原子恢复
    res.json({ ok: true, ...result, docs: listDocumentMetas(), trash: listTrashDocuments() }); // 返回最新正常列表与回收站
  } catch (err) { // 异常处理
    log('error', '恢复回收站节点失败', err); // 仅记录操作与安全错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '恢复失败' }); // 返回 400
  } // 捕获结束
}); // 恢复路由结束

/**
 * 彻底永久删除回收站中的节点及其子树接口（M02）
 */
trashRouter.delete('/api/trash/:id/purge', (req: Request, res: Response) => { // 注册彻底删除路由
  try { // 捕获异常
    const id = String(req.params.id); // 节点 ID
    const purgedIds = purgeFromTrash(id); // 执行物理删除
    res.json({ ok: true, purgedIds, trash: listTrashDocuments() }); // 返回被永久移除的 ID 列表与剩余回收站
  } catch (err) { // 异常处理
    log('error', '彻底删除失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: '彻底删除失败' }); // 返回 500
  } // 捕获结束
}); // 彻底删除路由结束
