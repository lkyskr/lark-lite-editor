import { createLogger } from './logger'; // 统一输出脱敏事件并限制本地日志占用。
import fs from 'node:fs'; // 引入文件系统模块用于保存上传图片
import path from 'node:path'; // 引入路径模块
import crypto from 'node:crypto'; // 引入加密模块生成随机唯一文件名
import express, { type Request, type Response } from 'express'; // 引入 Express 框架与请求响应类型
import {
  checkDatabaseIntegrity, // 数据库完整性检查
  closeDatabase, // 优雅关闭数据库连接
  createDocument, // 新建文档
  createManualVersion, // 手动另存为命名版本（M03）
  DATA_DIR, // 日志随当前资料库隔离存放。
  DB_FILE_PATH, // 数据库路径常量
  deleteDocument, // 软删除移入回收站（M01）
  DocumentConflictError, // 多窗口版本冲突异常
  getDocumentById, // 按需读取单篇文档完整内容（M05）
  getTrashSubtreeImpact, // 统计彻底删除影响数量（M02）
  importDocumentsBatch, // 批量迁移文档
  initDatabase, // 异步初始化 SQLite 数据库
  listDocumentMetas, // 仅查询目录元数据列表（M05）
  listDocuments, // 查询未删除文档列表
  listDocumentVersions, // 查询文档历史版本列表（M03）
  listTrashDocuments, // 查询回收站列表（M01）
  purgeFromTrash, // 彻底永久删除（M02）
  reorderDocument, // 同级手动排序与跨目录精确插入（M06）
  restoreDocumentVersion, // 还原历史版本（M03）
  restoreFromTrash, // 从回收站恢复（M01）
  searchDocuments, // 标题与正文全文检索（M04）
  updateDocument, // 更新文档
  UPLOADS_DIR, // 本地图片存储目录
  type DbDocument, // 文档类型
} from './db'; // 从原生 SQLite 数据访问层导入函数
import {
  createConsistentBackup, // 一键 WAL 一致性完整备份（B02）
  createScheduledBackup, // 自动备份与有效副本轮换。
  resolveBackupRoot, // 与手动备份共用可配置的目录。
  inspectBackup, // 恢复前校验备份（B03）
  listBackups, // 查询本地备份列表
  restoreFromBackup, // 自动备份当前库并安全恢复（B03）
} from './backup'; // 从备份模块导入函数
import {
  ackTaskReminderSent, // 确认任务提醒已发送
  claimDueTaskReminders, // 服务端原子领取到期提醒
  createTask, // 新建任务
  createTaskList, // 新建任务清单
  deleteTask, // 删除任务
  deleteTaskList, // 删除非默认清单并迁移任务
  listTaskLists, // 查询任务清单列表
  listTasks, // 查询任务列表（含提醒计划）
  markTaskReminderRead, // 标记提醒用户已读
  releaseTaskReminderClaim, // 发送失败释放提醒租约
  snoozeTaskReminder, // 10 分钟后稍后提醒
  updateTask, // 更新任务及提醒计划
  updateTaskList, // 更新任务清单
  type TaskMutationInput, // 任务写入入参类型
} from './tasks'; // 从任务模块导入数据访问函数

const log = createLogger(path.join(DATA_DIR, 'logs')); // 仅本进程共享写入器，避免写入上传目录。
const app = express(); // 创建 Express 应用实例
const PORT = Number(process.env.API_PORT || 3001); // 后端 API 监听端口，默认 3001
const minutes = Number(process.env.LARK_BACKUP_MINUTES ?? 0); // 定时备份间隔，单位分钟，零表示不启动。
const keep = Number(process.env.LARK_BACKUP_KEEP ?? 7); // 每个资料库保留的有效定时副本数量。
let scheduleStatus = '定时备份未启用'; // 当前进程最近一次运行结果，随备份列表返回。

/** 无参执行一次定时备份，更新状态并记录失败，不向外抛出异常，不返回值。 */
function runBackup(): void {
  const policy = `每 ${minutes} 分钟，保留 ${keep} 份，目录 ${resolveBackupRoot()}`; // 方便用户核对实际配置。
  try { // 定时任务失败不应中断编辑服务。
    const snapshot = createScheduledBackup(keep); // 同步执行，成功后才轮换旧副本。
    log('info', '定时备份成功'); // 标记本次轮换完成。
    scheduleStatus = `定时备份成功（${new Date(snapshot.createdAt).toLocaleString('zh-CN')}）。${policy}`; // 使用本地时间显示最近成功记录。
  } catch (error) { // error 可能来自文件系统、SQLite 或快照校验。
    const message = error instanceof Error ? error.message : String(error); // 提取错误信息供界面和日志使用。
    const reason = /ENOSPC|SQLITE_FULL|disk is full|disk full/i.test(message) ? '磁盘空间不足，请释放空间' : message; // 统一常见磁盘不足错误。
    scheduleStatus = `定时备份失败，${reason}。下个周期重试。${policy}`; // 不掩盖失败，也不停止下一轮。
    log('error', '定时备份失败', error); // 不输出带目录和原始异常的界面提示。
  }
}

app.use(express.json({ limit: '25mb' })); // 启用 JSON 请求体解析，支持最大 25MB 图文或图片上传
app.use('/uploads', express.static(UPLOADS_DIR)); // 将 data/uploads 目录挂载为静态图片访问路由

/**
 * 健康检查接口，返回当前原生 SQLite 数据库物理路径与完整性状态
 */
app.get('/api/health', (_req: Request, res: Response) => { // 注册健康检查路由
  res.json({ ok: true, dbPath: DB_FILE_PATH, integrity: checkDatabaseIntegrity() }); // 返回运行状态、路径与完整性
}); // 健康检查路由结束

/**
 * 获取全部文档列表接口（支持 ?metaOnly=1 仅返回目录元数据以实现按需加载正文 M05）
 */
app.get('/api/docs', (req: Request, res: Response) => { // 注册获取文档列表路由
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
app.get('/api/docs/:id', (req: Request, res: Response) => { // 注册单文档详情路由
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
 * 获取指定文档的历史记录与手动命名版本列表接口（M03）
 */
app.get('/api/docs/:id/versions', (req: Request, res: Response) => { // 注册历史版本列表路由
  try { // 捕获异常
    const docId = String(req.params.id); // 文档 ID
    const versions = listDocumentVersions(docId); // 查询倒序历史列表
    res.json({ versions }); // 返回列表
  } catch (err) { // 异常处理
    log('error', '读取历史记录失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: '读取历史记录失败' }); // 返回 500
  } // 捕获结束
}); // 历史版本列表路由结束

/**
 * 手动另存为命名版本接口（M03）
 */
app.post('/api/docs/:id/versions', (req: Request, res: Response) => { // 注册另存为版本路由
  try { // 捕获异常
    const docId = String(req.params.id); // 文档 ID
    const versionName = String((req.body as { versionName?: string })?.versionName ?? ''); // 版本名称
    const version = createManualVersion(docId, versionName); // 创建手动命名版本
    res.status(201).json({ version, versions: listDocumentVersions(docId) }); // 返回新建版本与最新列表
  } catch (err) { // 异常处理
    log('error', '另存为版本失败', err); // 仅记录操作与安全错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '另存为版本失败' }); // 返回 400
  } // 捕获结束
}); // 另存为版本路由结束

/**
 * 还原指定历史版本接口（恢复前自动保留当前版本快照 M03）
 */
app.post('/api/docs/:id/versions/:versionId/restore', (req: Request, res: Response) => { // 注册版本还原路由
  try { // 捕获异常
    const docId = String(req.params.id); // 文档 ID
    const versionId = String(req.params.versionId); // 目标版本 ID
    const result = restoreDocumentVersion(docId, versionId); // 执行原子还原
    res.json({ ok: true, ...result }); // 返回最新文档、保护快照与更新后的时间轴
  } catch (err) { // 异常处理
    log('error', '还原历史记录失败', err); // 仅记录操作与安全错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '还原历史记录失败' }); // 返回 400
  } // 捕获结束
}); // 版本还原路由结束

/**
 * 全文搜索接口：支持中文短语、正文摘要与排除 HTML 标签和回收站内容（M04）
 */
app.get('/api/search', (req: Request, res: Response) => { // 注册全文搜索路由
  try { // 捕获异常
    const q = typeof req.query.q === 'string' ? req.query.q : ''; // 提取查询参数 q
    const hits = searchDocuments(q); // 执行全文搜索
    res.json({ query: q, hits }); // 返回命中列表
  } catch (err) { // 异常处理
    log('error', '全文搜索失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: '全文搜索失败' }); // 返回 500
  } // 捕获结束
}); // 全文搜索路由结束

/**
 * 新建空白或导入文档接口
 */
app.post('/api/docs', (req: Request, res: Response) => { // 注册新建文档路由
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
app.put('/api/docs/:id', (req: Request, res: Response) => { // 注册更新文档路由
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
app.post('/api/docs/:id/reorder', (req: Request, res: Response) => { // 注册目录重排路由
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
app.delete('/api/docs/:id', (req: Request, res: Response) => { // 注册软删除路由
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
 * 获取回收站全部节点列表接口（M01）
 */
app.get('/api/trash', (_req: Request, res: Response) => { // 注册回收站列表路由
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
app.get('/api/trash/:id/impact', (req: Request, res: Response) => { // 注册影响范围查询路由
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
app.post('/api/trash/:id/restore', (req: Request, res: Response) => { // 注册恢复路由
  try { // 捕获异常
    const id = String(req.params.id); // 节点 ID
    const body = (req.body ?? {}) as { targetParentId?: string | null }; // 读取可选目标目录
    const result = restoreFromTrash(id, body.targetParentId); // 执行原子恢复
    res.json({ ok: true, ...result, docs: listDocuments(), trash: listTrashDocuments() }); // 返回最新正常列表与回收站
  } catch (err) { // 异常处理
    log('error', '恢复回收站节点失败', err); // 仅记录操作与安全错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '恢复失败' }); // 返回 400
  } // 捕获结束
}); // 恢复路由结束

/**
 * 彻底永久删除回收站中的节点及其子树接口（M02）
 */
app.delete('/api/trash/:id/purge', (req: Request, res: Response) => { // 注册彻底删除路由
  try { // 捕获异常
    const id = String(req.params.id); // 节点 ID
    const purgedIds = purgeFromTrash(id); // 执行物理删除
    res.json({ ok: true, purgedIds, trash: listTrashDocuments() }); // 返回被永久移除的 ID 列表与剩余回收站
  } catch (err) { // 异常处理
    log('error', '彻底删除失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: '彻底删除失败' }); // 返回 500
  } // 捕获结束
}); // 彻底删除路由结束

/**
 * 在导入前检查 items 中的旧版节点及合并后的目录关系，返回首个错误说明或空串。
 * 仅读取数据库，查询异常由调用路由处理。已有 ID 以数据库记录为准，与幂等插入保持一致。
 */
function validateImport(items: DbDocument[]): string {
  const incoming = new Map<string, DbDocument>(); // 按 ID 索引本次节点，允许子节点排在父目录之前。
  for (const [index, item] of items.entries()) { // index 为零基序号，item 是尚未校验的请求节点。
    const label = `第 ${index + 1} 项`; // 使用从 1 开始的序号提示用户定位错误。
    if (!item || typeof item.id !== 'string' || !item.id.trim() || /[\x00/\\?#]/.test(item.id) || item.id === '.' || item.id === '..') { // ID 须能作为单个 URL 路径段。
      return label + '的文档 ID 无效'; // 禁止缺失 ID 时自动生成，避免重复迁移。
    }
    if (incoming.has(item.id)) return label + '的 ID 在本批次重复'; // 避免同批冲突静默丢失内容。
    if (typeof item.title !== 'string' || typeof item.icon !== 'string' || typeof item.content !== 'string') { // 空标题和文件夹空正文仍合法。
      return label + '的标题、图标和正文必须是字符串'; // 拒绝缺失字段及无法绑定的对象。
    }
    if (typeof item.pinned !== 'boolean' || typeof item.isFolder !== 'boolean') return label + '的置顶或目录标记无效'; // 不将字符串 false 转为真。
    if (item.parentId !== null && (typeof item.parentId !== 'string' || !item.parentId.trim())) return label + '的父目录 ID 无效'; // 根目录仅接受 null。
    if (!Number.isSafeInteger(item.createdAt) || item.createdAt <= 0 || !Number.isSafeInteger(item.updatedAt) || item.updatedAt <= 0) { // 旧库时间以正整数毫秒保存。
      return label + '的创建或更新时间无效'; // 避免写入后因时间类型异常无法读取。
    }
    if (item.deletedAt != null) return label + '已标记删除，不能作为正常文档迁移'; // 旧版允许省略删除时间，禁止意外恢复回收站数据。
    incoming.set(item.id, item); // 记录已通过字段检查的节点。
  }
  const nodes = new Map(incoming); // 构造实际插入后可见的目录树。
  for (const saved of listDocumentMetas()) nodes.set(saved.id, saved); // saved 为现有节点，重复导入不会覆盖它。
  for (const removed of listTrashDocuments()) { // removed 为已占用主键的回收站节点。
    if (incoming.has(removed.id)) return '导入 ID 与回收站记录冲突，请先核对回收站'; // 防止导入成功但节点不可见。
  }
  const checked = new Set<string>(); // 缓存已到达根目录的路径，深层目录无需重复遍历。
  for (const id of incoming.keys()) { // id 为本批次待检查的路径起点。
    const pathIds = new Set<string>(); // 当前路径单独记录，识别自引用与多级循环。
    let current = nodes.get(id); // 从实际生效的节点开始迭代，避免深层递归。
    while (current && !checked.has(current.id)) { // 到达已验证的祖先即可结束。
      if (pathIds.has(current.id)) return '导入目录存在循环引用'; // 同一路径不可重复访问节点。
      pathIds.add(current.id); // 标记当前节点。
      if (current.parentId === null) break; // 根节点的路径完整。
      current = nodes.get(current.parentId); // 按父 ID 解析下一层。
      if (!current?.isFolder) return '父目录不存在或目标不是文件夹'; // 禁止孤立节点和文档下挂子节点。
    }
    for (const visited of pathIds) checked.add(visited); // visited 是本轮已证实能到达根目录的节点 ID。
  }
  return ''; // 所有节点通过，允许进入原有事务。
}

/**
 * 批量迁移旧版 localStorage 文档接口
 */
app.post('/api/docs/import-batch', (req: Request, res: Response) => { // 注册批量迁移路由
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
    const importedCount = importDocumentsBatch(items); // 事务写入 SQLite
    res.json({ importedCount, docs: listDocuments() }); // 返回新增数与最新完整列表
  } catch (err) { // 异常处理
    log('error', '批量迁移文档失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: '批量迁移失败' }); // 返回 500 错误
  } // 异常捕获结束
}); // 批量迁移路由结束

/**
 * 本地图片落盘接口：接收 Base64 DataURL，写入 data/uploads/ 并返回轻量访问路径
 */
app.post('/api/upload', (req: Request, res: Response) => { // 注册图片上传路由
  try { // 捕获异常
    const dataUrl = req.body?.dataUrl; // 从请求体读取图片，空请求也走参数错误分支。
    if (!dataUrl || typeof dataUrl !== 'string') { // 校验必填参数
      res.status(400).json({ error: '缺少图片数据' }); // 返回 400 错误
      return; // 终止处理
    } // 校验结束

    const match = dataUrl.match(/^data:image\/(png|jpe?g|gif|webp|bmp);base64,([A-Za-z0-9+/]+={0,2})$/i); // 只接受支持的位图类型及标准 Base64 字符。
    if (!match) { // 格式不合法时拒绝
      res.status(400).json({ error: '请上传有效的 PNG、JPEG、GIF、WebP 或 BMP 图片' }); // 明示支持范围，拒绝未知格式与 SVG。
      return; // 终止处理
    } // 匹配结束

    const ext = match[1].toLowerCase().replace('jpeg', 'jpg'); // 仅从白名单生成后缀，不使用客户端文件名。
    const payload = match[2]; // 提取编码部分，先检查解码后字节数再分配内存。
    if (Buffer.byteLength(payload, 'base64') > 10 * 1024 * 1024) { // 单图上限为 10 MiB。
      res.status(413).json({ error: '单张图片不能超过 10 MiB' }); // 反馈单图限制。
      return; // 超限时不生成文件。
    }
    const buffer = Buffer.from(payload, 'base64'); // 解码后核对规范编码与容器标识。
    const header = buffer.toString('hex', 0, 16); // 读取前 16 字节，覆盖 PNG 的 IHDR 标记。
    const valid = (ext === 'png' && header === '89504e470d0a1a0a0000000d49484452' && buffer.length >= 45) // PNG 必须含标准签名与首块标识。
      || (ext === 'jpg' && header.startsWith('ffd8ff') && buffer.length > 4) // JPEG 以图像起始和段标记开头。
      || (ext === 'gif' && /^47494638(37|39)61/.test(header) && buffer.length >= 14) // GIF 支持 87a 与 89a。
      || (ext === 'webp' && /^52494646.{8}57454250565038(20|4c|58)/.test(header) && buffer.length > 20) // WebP 核对 RIFF 容器和 VP8 块类型。
      || (ext === 'bmp' && header.startsWith('424d') && buffer.length >= 26 && buffer.readUInt32LE(2) === buffer.length); // BMP 核对签名及文件长度。
    if (!valid || buffer.toString('base64') !== payload) { // 排除类型不匹配和解码器宽松接受的残缺编码。
      res.status(400).json({ error: '图片数据无效或与声明的类型不符' }); // 告知用户重新选择文件。
      return; // 无效数据不能进入上传目录。
    }
    const filename = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}.${ext}`; // 生成防冲突随机文件名
    const filePath = path.join(UPLOADS_DIR, filename); // 拼接硬盘物理路径

    fs.writeFileSync(filePath, buffer); // 将图片二进制流写入硬盘 data/uploads/
    res.status(201).json({ url: `/uploads/${filename}` }); // 返回前端可直接展示的轻量路径
  } catch (err) { // 异常处理
    log('error', '图片保存失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: '图片保存到本地硬盘失败' }); // 返回 500 错误
  } // 异常捕获结束
}); // 上传路由结束

/**
 * 获取本地备份列表接口（B02 / B03）
 */
app.get('/api/backups', (_req: Request, res: Response) => { // 注册备份列表路由
  try { // 捕获异常
    const backups = listBackups(); // 读取并校验本地备份列表
    res.json({ backups, scheduleStatus }); // 同时返回备份清单和最近的自动任务状态。
  } catch (err) { // 异常处理
    log('error', '读取备份列表失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: '读取备份列表失败' }); // 返回 500
  } // 捕获结束
}); // 备份列表路由结束

/**
 * 一键创建 WAL 一致性完整备份（数据库快照 + 图片 + 清单 B02）接口
 */
app.post('/api/backups', (_req: Request, res: Response) => { // 注册创建备份路由
  try { // 捕获异常
    const manifest = createConsistentBackup({ prefix: 'manual' }); // 执行一致性热备份
    log('info', '手动备份成功'); // 不写入清单或图片路径。
    res.status(201).json({ manifest }); // 返回备份清单
  } catch (err) { // 异常处理
    log('error', '创建备份失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: err instanceof Error ? err.message : '创建备份失败' }); // 返回错误
  } // 捕获结束
}); // 创建备份路由结束

/**
 * 恢复前校验指定备份完整性、文档数与缺失图片接口（B03）
 */
app.get('/api/backups/:id/inspect', (req: Request, res: Response) => { // 注册备份校验路由
  try { // 捕获异常
    const backupId = String(req.params.id); // 读取备份标识
    const result = inspectBackup(backupId); // 执行只读校验
    res.json(result); // 返回校验详情
  } catch (err) { // 异常处理
    log('error', '校验备份失败', err); // 仅记录操作与安全错误分类。
    res.status(400).json({ valid: false, error: err instanceof Error ? err.message : '校验备份失败' }); // 返回 400
  } // 捕获结束
}); // 校验路由结束

/**
 * 执行备份恢复（校验通过后先自动备份当前库，再替换恢复 B03）接口
 */
app.post('/api/backups/:id/restore', async (req: Request, res: Response) => { // 注册恢复路由
  try { // 捕获异常
    const backupId = String(req.params.id); // 读取备份标识
    const result = await restoreFromBackup(backupId); // 执行安全恢复
    log('info', '恢复备份成功'); // 表示恢复后完整性校验通过。
    res.json({ ok: true, ...result, docs: listDocuments() }); // 返回恢复摘要与最新文档列表
  } catch (err) { // 异常处理（含损坏备份拒绝）
    log('error', '恢复备份失败', err); // 仅记录操作与安全错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '恢复备份失败' }); // 返回 400 与原因
  } // 捕获结束
}); // 恢复路由结束

/**
 * 获取全部任务清单接口
 */
app.get('/api/task-lists', (_req: Request, res: Response) => { // 注册查询任务清单路由
  try { // 捕获异常
    res.json({ lists: listTaskLists() }); // 返回排序后的清单列表
  } catch (err) { // 异常处理
    log('error', '读取任务清单失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: '读取任务清单失败' }); // 返回 500
  } // 捕获结束
}); // 清单列表路由结束

/**
 * 新建任务清单接口
 */
app.post('/api/task-lists', (req: Request, res: Response) => { // 注册新建任务清单路由
  try { // 捕获异常
    const body = (req.body ?? {}) as { name?: string; color?: string }; // 读取名称与颜色
    const list = createTaskList({ name: String(body.name ?? ''), color: body.color }); // 写入 SQLite
    res.status(201).json({ list }); // 返回新建清单
  } catch (err) { // 异常处理
    log('error', '新建任务清单失败', err); // 仅记录固定操作和错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '新建任务清单失败' }); // 返回校验错误
  } // 捕获结束
}); // 新建清单路由结束

/**
 * 更新任务清单名称、颜色或排序接口
 */
app.put('/api/task-lists/:id', (req: Request, res: Response) => { // 注册更新任务清单路由
  try { // 捕获异常
    const id = String(req.params.id); // 读取清单 ID
    const body = (req.body ?? {}) as { name?: string; color?: string; sortOrder?: number; archived?: boolean }; // 读取补丁字段
    const list = updateTaskList(id, body); // 执行更新
    if (!list) { // 未找到返回 404
      res.status(404).json({ error: '任务清单不存在' }); // 返回 404
      return; // 终止处理
    } // 判空结束
    res.json({ list }); // 返回更新后的清单
  } catch (err) { // 异常处理
    log('error', '更新任务清单失败', err); // 仅记录固定操作和错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '更新任务清单失败' }); // 返回错误
  } // 捕获结束
}); // 更新清单路由结束

/**
 * 删除非默认任务清单并将名下任务迁移至默认清单接口
 */
app.delete('/api/task-lists/:id', (req: Request, res: Response) => { // 注册删除任务清单路由
  try { // 捕获异常
    const id = String(req.params.id); // 读取清单 ID
    const result = deleteTaskList(id); // 事务迁移并删除
    res.json({ ok: true, ...result, lists: listTaskLists(), tasks: listTasks() }); // 返回迁移摘要与最新数据
  } catch (err) { // 异常处理
    log('error', '删除任务清单失败', err); // 仅记录固定操作和错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '删除任务清单失败' }); // 返回错误
  } // 捕获结束
}); // 删除清单路由结束

/**
 * 获取全部任务及提醒计划接口
 */
app.get('/api/tasks', (_req: Request, res: Response) => { // 注册任务列表路由
  try { // 捕获异常
    res.json({ tasks: listTasks(), lists: listTaskLists() }); // 一次返回任务与清单数据
  } catch (err) { // 异常处理
    log('error', '读取任务列表失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: '读取任务列表失败' }); // 返回 500
  } // 捕获结束
}); // 任务列表路由结束

/**
 * 新建任务接口
 */
app.post('/api/tasks', (req: Request, res: Response) => { // 注册新建任务路由
  try { // 捕获异常
    const body = (req.body ?? {}) as TaskMutationInput; // 解析任务入参
    const task = createTask(body); // 事务创建任务与提醒计划
    res.status(201).json({ task }); // 返回新建任务
  } catch (err) { // 异常处理
    log('error', '新建任务失败', err); // 仅记录固定操作和错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '新建任务失败' }); // 返回参数错误
  } // 捕获结束
}); // 新建任务路由结束

/**
 * 更新任务及提醒计划接口
 */
app.put('/api/tasks/:id', (req: Request, res: Response) => { // 注册更新任务路由
  try { // 捕获异常
    const id = String(req.params.id); // 任务 ID
    const body = (req.body ?? {}) as TaskMutationInput; // 解析更新字段
    const task = updateTask(id, body); // 事务更新任务与提醒计划
    if (!task) { // 任务不存在返回 404
      res.status(404).json({ error: '任务不存在' }); // 返回 404
      return; // 终止处理
    } // 判空结束
    res.json({ task }); // 返回更新后的任务
  } catch (err) { // 异常处理
    log('error', '更新任务失败', err); // 仅记录固定操作和错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '更新任务失败' }); // 返回校验错误
  } // 捕获结束
}); // 更新任务路由结束

/**
 * 删除任务并取消关联提醒计划接口
 */
app.delete('/api/tasks/:id', (req: Request, res: Response) => { // 注册删除任务路由
  try { // 捕获异常
    const id = String(req.params.id); // 任务 ID
    const removed = deleteTask(id); // 事务删除
    if (!removed) { // 不存在返回 404
      res.status(404).json({ error: '任务不存在' }); // 返回 404
      return; // 终止处理
    } // 判空结束
    res.json({ ok: true, id }); // 返回删除成功
  } catch (err) { // 异常处理
    log('error', '删除任务失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: '删除任务失败' }); // 返回 500
  } // 捕获结束
}); // 删除任务路由结束

/**
 * 稍后提醒接口（默认 10 分钟后再提醒，仅移动通知时刻不改截止时间）
 */
app.post('/api/tasks/:id/snooze', (req: Request, res: Response) => { // 注册稍后提醒路由
  try { // 捕获异常
    const id = String(req.params.id); // 任务 ID
    const minutes = Number((req.body as { minutes?: number } | undefined)?.minutes ?? 10); // 读取延迟分钟数
    const task = snoozeTaskReminder(id, { minutes }); // 更新提醒计划
    if (!task) { // 任务不存在返回 404
      res.status(404).json({ error: '任务不存在' }); // 返回 404
      return; // 终止处理
    } // 判空结束
    res.json({ task }); // 返回最新任务
  } catch (err) { // 异常处理
    log('error', '设置稍后提醒失败', err); // 仅记录固定操作和错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '设置稍后提醒失败' }); // 返回错误
  } // 捕获结束
}); // 稍后提醒路由结束

/**
 * 原子领取当前已到点的任务提醒接口（避免多标签并发重复发送）
 */
app.post('/api/tasks/reminders/claim', (req: Request, res: Response) => { // 注册原子领取路由
  try { // 捕获异常
    const body = (req.body ?? {}) as { clientId?: string; leaseMs?: number }; // 读取客户端标识与租约
    const items = claimDueTaskReminders({ clientId: String(body.clientId ?? ''), leaseMs: body.leaseMs }); // 原子领取
    res.json({ items }); // 返回本次领取到的提醒数组
  } catch (err) { // 异常处理
    log('error', '领取任务提醒失败', err); // 仅记录固定操作和错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '领取任务提醒失败' }); // 返回错误
  } // 捕获结束
}); // 原子领取路由结束

/**
 * 确认已领取的提醒送达成功接口（不自动标记用户已读）
 */
app.post('/api/tasks/reminders/ack', (req: Request, res: Response) => { // 注册确认发送路由
  try { // 捕获异常
    const body = (req.body ?? {}) as { taskId?: string; planVersion?: number; clientId?: string }; // 读取标识参数
    const ok = ackTaskReminderSent({ // 写入 sent_at
      taskId: String(body.taskId ?? ''), // 任务 ID
      planVersion: Number(body.planVersion ?? 0), // 计划版本
      clientId: String(body.clientId ?? ''), // 客户端标识
    }); // 调用结束
    res.json({ ok }); // 返回结果
  } catch (err) { // 异常处理
    log('error', '确认提醒发送失败', err); // 仅记录固定操作和错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '确认提醒发送失败' }); // 返回错误
  } // 捕获结束
}); // 确认发送路由结束

/**
 * 提醒发送失败释放租约接口（允许重试）
 */
app.post('/api/tasks/reminders/release', (req: Request, res: Response) => { // 注册释放领取路由
  try { // 捕获异常
    const body = (req.body ?? {}) as { taskId?: string; planVersion?: number; clientId?: string }; // 读取标识参数
    const ok = releaseTaskReminderClaim({ // 释放租约
      taskId: String(body.taskId ?? ''), // 任务 ID
      planVersion: Number(body.planVersion ?? 0), // 计划版本
      clientId: String(body.clientId ?? ''), // 客户端标识
    }); // 调用结束
    res.json({ ok }); // 返回结果
  } catch (err) { // 异常处理
    log('error', '释放提醒租约失败', err); // 仅记录固定操作和错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '释放提醒租约失败' }); // 返回错误
  } // 捕获结束
}); // 释放领取路由结束

/**
 * 标记任务提醒已读接口（用户点击查看或关闭提醒后调用）
 */
app.post('/api/tasks/reminders/read', (req: Request, res: Response) => { // 注册标记已读路由
  try { // 捕获异常
    const body = (req.body ?? {}) as { taskId?: string; planVersion?: number }; // 读取任务与版本
    const ok = markTaskReminderRead({ // 写入已读时间
      taskId: String(body.taskId ?? ''), // 任务 ID
      planVersion: Number(body.planVersion ?? 0), // 计划版本
    }); // 调用结束
    res.json({ ok }); // 返回结果
  } catch (err) { // 异常处理
    log('error', '标记提醒已读失败', err); // 仅记录固定操作和错误分类。
    res.status(400).json({ error: err instanceof Error ? err.message : '标记提醒已读失败' }); // 返回错误
  } // 捕获结束
}); // 标记已读路由结束

/**
 * 先初始化原生 SQLite 数据库引擎，再启动 Express 本地监听服务并注册优雅退出钩子（D06）
 */
async function startServer(): Promise<void> { // 定义异步启动函数
  await initDatabase(); // 加载并初始化原生 SQLite 3 数据库与表结构
  let timer: ReturnType<typeof setInterval> | undefined; // 仅启用定时备份时持有计时器，停服前释放。
  const server = app.listen(PORT, '127.0.0.1', () => { // 仅监听本机回环地址保障单人本地隐私安全
    log('info', `服务已启动 http://127.0.0.1:${PORT}`); // 仅输出本地监听地址。

    if (minutes === 0) return; // 默认不创建任何自动副本。
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 35791 || !Number.isSafeInteger(keep) || keep < 1) { // 防止计时器超出 32 位毫秒上限后高频触发。
      scheduleStatus = '定时备份未启动，请将 LARK_BACKUP_MINUTES 设为 1–35791 的整数，LARK_BACKUP_KEEP 设为正整数'; // 指明错误配置。
      log('warn', '定时备份间隔或保留数量无效'); // 禁用调度，编辑服务继续运行。
      return; // 不注册异常周期。
    }
    runBackup(); // 服务启动后立即执行，避免短时间使用始终没有副本。
    timer = setInterval(runBackup, minutes * 60_000); // 将分钟转换为毫秒，随服务定期运行。
  }); // 服务监听结束

  server.on('error', (error) => { // 监听端口绑定失败等服务错误，无返回值。
    log('error', '监听服务失败', error); // 保留端口占用等系统错误码。
    clearInterval(timer); // 停止后台备份。
    closeDatabase(); // 释放数据库连接。
    process.exitCode = 1; // 通知启动方服务异常。
  });

  const shutdown = (signal: string): void => { // 定义优雅关闭函数（D06）
    clearInterval(timer); // 在数据库关闭前停止新任务。
    log('info', `收到 ${signal}，正在关闭服务`); // 信号来自下方固定注册的系统事件。
    server.close(() => { // 停止接收新请求并等待现有请求完成
      closeDatabase(); // 关闭原生 SQLite 连接并清理 WAL 状态
      process.exit(0); // 正常退出
    }); // server.close 结束
  }; // shutdown 结束

  process.on('SIGINT', () => shutdown('SIGINT')); // 响应 Ctrl+C 中断信号
  process.on('SIGTERM', () => shutdown('SIGTERM')); // 响应终止信号
} // 启动函数结束

void startServer().catch((error: unknown) => { // 捕获数据库初始化异常，避免默认输出原始堆栈。
  log('error', '启动服务失败', error); // 记录脱敏原因供重启后排查。
  process.exitCode = 1; // 让调用方识别启动失败。
});
