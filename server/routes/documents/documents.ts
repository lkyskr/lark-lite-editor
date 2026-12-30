/** 文档读写、排序与迁移的 HTTP 请求与响应映射。 */
import { Router, type Request, type Response } from 'express'; // 使用独立路由，保留现有完整路径。
import { log } from '../../logger'; // 统一记录脱敏异常。
import {
  createDocument, // 新建文档
  deleteDocument, // 软删除移入回收站（M01）
  DocumentConflictError, // 多窗口版本冲突异常
  getDocumentById, // 按需读取单篇文档完整内容（M05）
  listDocumentMetas, // 仅查询目录元数据列表（M05）
  listDocuments, // 查询未删除文档列表
  reorderDocument, // 同级手动排序与跨目录精确插入（M06）
  updateDocument, // 更新文档
  type DbDocument, // 文档类型
} from '../../db'; // 文档读写、排序与迁移所需的业务接口。
import { validateImport } from '../../validation/importDocuments'; // 检查请求字段与批次内重复 ID。
import { migrateDocuments } from '../../services/documents/importDocuments'; // 校验目录关系并提交。
import { importFile, FileImportError } from '../../services/documents/importFile'; // 独立导入入口提供重试幂等和同名保护。
import { listBacklinks } from '../../repositories/documents/backlinks'; // 按稳定 ID 查找来源摘要，不返回无关正文。
import { listDocumentTags, setDocumentTag } from '../../repositories/documents/documentTags'; // 标签独立于正文保存队列。
import { applyDocumentBatch, DocumentBatchError } from '../../repositories/documents/documentBatch'; // 在写锁内校验完整选择范围。
export const documentsRouter = Router(); // 由服务入口统一挂载。

/** req 提供操作、预览范围与目标，res 返回变更编号，无返回值，参数错误、范围冲突、存储错误分别返回 400、409、500。 */
documentsRouter.post('/api/docs/batch', (req: Request, res: Response) => {
  const idList: unknown = req.body?.idList; // 前端已展开子树的完整确认列表。
  const operation: unknown = req.body?.operation; // 仅接受移动和软删除两种明确动作。
  const parentId: unknown = req.body?.parentId; // 移动根目录使用显式 null，禁止缺省值误移。
  /** id 为输入数组单项，返回是否为非空字符串，不转换外部数据。 */
  const validId = (id: unknown): id is string => {
    return typeof id === 'string' && id.trim().length > 0; // 拒绝空白、数字及对象。
  };
  if (!Array.isArray(idList) || !idList.length || !idList.every(validId)
    || (operation !== 'move' && operation !== 'trash')
    || (parentId !== null && (operation !== 'move' || !validId(parentId)))) { // 回收操作不接受目标目录。
    res.status(400).json({ error: '请检查批量操作和目标目录' }); // 无效载荷不进入事务。
    return; // 结束请求。
  }
  try { // 只有事务提交完成才返回成功。
    const changedIdList = applyDocumentBatch(idList, operation, parentId); // 按稳定编号一次完成整批变更。
    res.json({ changedIdList }); // 供工作区同步目录及删除状态。
  } catch (error) { // 区分可预期的目录冲突和系统异常。
    if (error instanceof DocumentBatchError) { // 仅业务异常可直接展示预定义消息。
      res.status(409).json({ error: error.message }); // 用户可刷新后重新选择。
      return; // 避免重复响应。
    }
    log('error', '批量更新目录失败', error); // 不记录用户目录内容。
    res.status(500).json({ error: '批量操作失败，未提交更改' }); // 事务已回滚。
  }
});

const MAX_TAG_LENGTH = 40; // 标签名称最多允许的 UTF-16 码元数，与前端输入框一致。

/** 无查询参数的请求 _req，通过 res 返回标签关联列表，无返回值，读取异常记录分类并响应 500。 */
documentsRouter.get('/api/document-tags', (_req: Request, res: Response) => {
  try { // 不返回任何文档正文。
    res.json({ tagList: listDocumentTags() }); // 按当前资料库读取有效关联。
  } catch (error) { // 捕获存储错误。
    log('error', '读取文档标签失败', error); // 仅记录错误分类。
    res.status(500).json({ error: '读取文档标签失败' }); // 提供可重试提示。
  }
});

/** req 携带单个标签目标状态，res 返回提交结果，无返回值，参数、目标和写入错误分别映射为 400、404 和 500。 */
documentsRouter.put('/api/document-tags', (req: Request, res: Response) => {
  const documentId: unknown = req.body?.documentId; // 文档标识必须为非空字符串。
  const rawName: unknown = req.body?.name; // 外部标签输入在使用前校验类型。
  const enabled: unknown = req.body?.enabled; // 真表示关联，假表示解除，禁止隐式转换。
  const name = typeof rawName === 'string' ? rawName.trim() : ''; // 统一去掉名称首尾空白。
  if (typeof documentId !== 'string' || !documentId.trim() || typeof enabled !== 'boolean'
    || !name || name.length > MAX_TAG_LENGTH || /[\u0000-\u001f]/.test(name)) { // 拒绝无效目标、控制字符和超长名称。
    res.status(400).json({ error: '请提供有效文档和 1 至 40 个字符的单行标签' }); // 不回显输入。
    return; // 校验失败不写库。
  }
  try { // 同步写入单条关联。
    if (!setDocumentTag(documentId, name, enabled)) { // 目标为目录、已删除或不存在。
      res.status(404).json({ error: '文档不存在或已移入回收站' }); // 提示重新确认当前文档。
      return; // 未写入时不发送成功响应。
    }
    res.json({ documentId, name, enabled }); // 返回规范化的实际关联，便于客户端更新列表。
  } catch (error) { // 数据库异常已由事务回滚。
    log('error', '更新文档标签失败', error); // 不记录标签和文档内容。
    res.status(500).json({ error: '更新文档标签失败' }); // 保留用户重试入口。
  }
});

/** GET /api/docs/:id/backlinks：只为有效普通文档提供反向链接摘要分页。 */
documentsRouter.get('/api/docs/:id/backlinks', (req: Request, res: Response) => {
  const offset = Number(req.query.offset ?? 0); // 分页偏移单位为来源文档数量。
  if (!Number.isSafeInteger(offset) || offset < 0) {
    res.status(400).json({ error: '分页位置无效' });
    return;
  }
  try {
    const docId = String(req.params.id); // 目标使用稳定 ID，不依赖标题或目录位置。
    const page = listBacklinks(docId, offset); // 仓库只读目标有效字段和候选来源，不加载目标正文。
    if (!page) {
      res.status(404).json({ error: '目标文档不存在或已删除' });
      return;
    }
    res.json(page); // 返回来源摘要和 hasMore，兼容原文档接口。
  } catch (error) {
    log('error', '读取反向链接失败', error); // 不记录文档 ID、标题、正文或用户输入。
    res.status(500).json({ error: '读取反向链接失败，请重试' });
  }
});

/** 导入一个已转换文件；请求 ID 在重试间保持不变，已有导入只返回结果。 */
documentsRouter.post('/api/docs/import-file', (req: Request, res: Response) => {
  try {
    res.status(201).json({ doc: importFile(req.body) }); // 同步服务完成校验及文档与历史的事务写入。
  } catch (error) {
    if (error instanceof FileImportError) {
      res.status(error.status).json({ error: error.message }); // 输入及目录错误保留可操作原因。
      return;
    }
    log('error', '导入文件失败', error); // 不把文件名或正文放入日志操作名。
    res.status(500).json({ error: '导入失败，请重试' }); // 意外故障保留重试能力。
  }
});

/**
 * 获取全部文档列表接口（支持 ?metaOnly=1 仅返回目录元数据以实现按需加载正文 M05）
 */
documentsRouter.get('/api/docs', (req: Request, res: Response) => { // 注册获取文档列表路由
  try { // 捕获数据库异常
    const metaOnly = req.query.metaOnly === '1' || req.query.metaOnly === 'true'; // 判断是否仅拉取目录元数据
    const docs = metaOnly ? listDocumentMetas() : listDocuments(); // 按需查询元数据或全量
    res.json({ docs }); // 返回文档数组
  } catch (err) { // 异常处理
    log('error', '查询文档失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: '读取文档列表失败' }); // 返回 500 错误
  } // 异常捕获结束
}); // 列表路由结束

/**
 * 按 ID 获取单篇文档完整正文接口（M05 按需加载正文）
 */
documentsRouter.get('/api/docs/:id', (req: Request, res: Response) => { // 注册单文档详情路由
  try { // 捕获异常
    const docId = String(req.params.id); // 读取文档 ID
    const doc = getDocumentById(docId); // 查询完整记录
    if (!doc) { // 不存在或已进回收站返回 404
      res.status(404).json({ error: '文档不存在' }); // 返回 404
      return; // 终止处理
    } // 判空结束
    res.json({ doc }); // 返回完整文档
  } catch (err) { // 异常处理
    log('error', '读取单篇文档失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: '读取文档内容失败' }); // 返回 500
  } // 捕获结束
}); // 单文档详情路由结束

/**
 * 新建空白或导入文档接口
 */
documentsRouter.post('/api/docs', (req: Request, res: Response) => { // 注册新建文档路由
  try { // 捕获异常
    const body = req.body as Partial<DbDocument>; // 解析请求体参数
    const doc = createDocument(body); // 写入 SQLite 并获得新文档
    res.status(201).json({ doc }); // 返回 201 状态与新文档
  } catch (err) { // 异常处理
    log('error', '新建文档失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: '新建文档失败' }); // 返回 500 错误
  } // 异常捕获结束
}); // 新建路由结束

/**
 * 更新指定文档（标题、图标、正文、父目录或置顶状态，支持多窗口乐观锁冲突检测 S08）接口
 */
documentsRouter.put('/api/docs/:id', (req: Request, res: Response) => { // 注册更新文档路由
  try { // 捕获异常
    const docId = String(req.params.id); // 读取路径中的文档 ID
    const body = req.body as Partial<DbDocument> & { expectedUpdatedAt?: number; force?: boolean }; // 读取更新字段与乐观锁参数
    const { expectedUpdatedAt, force, ...patch } = body; // 分离控制字段与文档补丁
    const updated = updateDocument(docId, patch, { expectedUpdatedAt, force }); // 更新 SQLite 记录
    if (!updated) { // 文档不存在时返回 404
      res.status(404).json({ error: '文档不存在' }); // 返回未找到响应
      return; // 终止处理
    } // 判空结束
    res.json({ doc: updated }); // 返回更新后的文档
  } catch (err) { // 异常处理（包含 409 版本冲突与 400 非法循环移动）
    if (err instanceof DocumentConflictError) { // 多窗口版本冲突返回 409 与服务端最新文档
      res.status(409).json({ // 返回 409 Conflict
        error: err.message, // 冲突说明
        code: 'CONFLICT', // 冲突错误码
        serverDoc: err.serverDoc, // 服务端最新文档快照
      }); // 响应结束
      return; // 终止处理
    } // 冲突分支结束
    log('error', '更新文档失败', err); // 仅记录操作与安全错误分类。
    const message = err instanceof Error ? err.message : '保存文档失败'; // 提取友好错误文案
    res.status(400).json({ error: message }); // 返回错误状态与原因
  } // 异常捕获结束
}); // 更新路由结束

/**
 * 同级手动排序或跨目录精确落点移动接口（M06）
 */
documentsRouter.post('/api/docs/:id/reorder', (req: Request, res: Response) => { // 注册目录重排路由
  try { // 捕获异常
    const id = String(req.params.id); // 被移动节点 ID
    const body = (req.body ?? {}) as {
      targetParentId?: string | null; // 目标父目录 ID
      anchorId?: string | null; // 锚点节点 ID
      position?: 'before' | 'after' | 'inside'; // 插入落点
    }; // 解析请求体
    const docs = reorderDocument({ // 执行原子重排
      id, // 节点 ID
      targetParentId: body.targetParentId ?? null, // 目标父目录
      anchorId: body.anchorId ?? null, // 锚点 ID
      position: body.position ?? 'inside', // 落点方向
    }); // 重排结束
    res.json({ ok: true, docs }); // 返回最新目录元数据
  } catch (err) { // 异常处理
    log('error', '重排目录节点失败', err); // 仅记录操作与安全错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '重排失败' }); // 返回 400
  } // 捕获结束
}); // 目录重排路由结束

/**
 * 移入回收站接口：软删除指定文档或文件夹（文件夹级联软删除整棵子树 M01）
 */
documentsRouter.delete('/api/docs/:id', (req: Request, res: Response) => { // 注册软删除路由
  try { // 捕获异常
    const docId = String(req.params.id); // 提取目标节点 ID
    const deletedIds = deleteDocument(docId); // 移入回收站
    res.json({ ok: true, deletedIds }); // 返回全部移入回收站的 ID 列表
  } catch (err) { // 异常处理
    log('error', '移入回收站失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: '移入回收站失败' }); // 返回 500 错误
  } // 异常捕获结束
}); // 删除路由结束

/**
 * 批量迁移旧版 localStorage 文档接口
 */
documentsRouter.post('/api/docs/import-batch', (req: Request, res: Response) => { // 注册批量迁移路由
  try { // 捕获异常
    const items = (req.body as { docs?: DbDocument[] })?.docs; // 读取待迁移文档数组
    if (!Array.isArray(items)) { // 校验数组格式
      res.status(400).json({ error: '参数 docs 必须是数组' }); // 返回参数错误
      return; // 结束处理
    } // 校验结束
    const error = validateImport(items); // 先校验整批数据，避免错误项被跳过后误标迁移成功。
    if (error) { // 任一项不合法即拒绝整批。
      res.status(400).json({ error }); // error 为可展示的字段或目录异常说明。
      return; // 保持现有资料库不变。
    }
    const result = migrateDocuments(items); // 由服务检查合并后的目录关系并批量写入。
    if ('error' in result) { // 目录冲突和字段错误沿用同一客户端提示。
      res.status(400).json({ error: result.error });
      return; // 拒绝该批次，禁止继续返回成功结果。
    }
    res.json(result); // 返回实际新增数量及最新文档。
  } catch (err) { // 异常处理
    log('error', '批量迁移文档失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: '批量迁移失败' }); // 返回 500 错误
  } // 异常捕获结束
}); // 批量迁移路由结束
