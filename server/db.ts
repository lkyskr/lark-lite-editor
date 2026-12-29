import fs from 'node:fs'; // 引入文件系统模块用于确保数据与上传目录存在
import path from 'node:path'; // 引入路径处理模块
import { DatabaseSync } from 'node:sqlite'; // 引入 Node.js 原生内置 SQLite 3 同步驱动（D02）

/**
 * 数据库树节点记录模型接口（统一承载文件夹与文档，支持无限层级嵌套）
 */
export interface DbDocument { // 导出文档/文件夹节点接口
  id: string; // 节点全局唯一标识
  title: string; // 文档大标题或文件夹名称
  icon: string; // 节点图标（文档为 Emoji，文件夹可为空或文件夹图标）
  content: string; // 文档正文 HTML 内容（文件夹固定为空串）
  pinned: boolean; // 是否置顶收藏
  isFolder: boolean; // 是否为目录文件夹（true 表示文件夹，false 表示文档）
  parentId: string | null; // 父文件夹 ID（null 表示位于根目录）
  createdAt: number; // 创建时间戳（毫秒）
  updatedAt: number; // 最后更新时间戳（毫秒）
  deletedAt: number | null; // 移入回收站时间戳（null 表示正常存在，M01）
} // 接口定义结束

/**
 * 多窗口并发编辑版本冲突异常类（携带服务端最新文档快照供前端展示对比 S08）
 */
export class DocumentConflictError extends Error { // 导出版本冲突异常类
  public readonly serverDoc: DbDocument; // 服务端当前最新文档记录

  constructor(serverDoc: DbDocument) { // 构造函数
    super('文档已在其他窗口被修改，请查看冲突后选择另存副本或确认覆盖'); // 友好中文报错
    this.name = 'DocumentConflictError'; // 设置异常名称
    this.serverDoc = serverDoc; // 保存服务端快照
  } // 构造函数结束
} // 冲突异常类结束

export const DATA_DIR = process.env.LARK_DATA_DIR // 优先使用环境变量指定的隔离数据目录（供测试或自定义存储）
  ? path.resolve(process.env.LARK_DATA_DIR) // 解析自定义数据目录绝对路径
  : path.resolve(process.cwd(), 'data'); // 默认使用项目根目录下的 data/ 目录
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads'); // 定义本地图片上传目录（data/uploads/）
export const DB_FILE_PATH = path.join(DATA_DIR, 'lark_lite.db'); // 定义标准 SQLite 3 单文件数据库路径

let dbInstance: DatabaseSync | null = null; // 持有全局复用的原生 SQLite 数据库连接（D02）
let activeDbFilePath: string = DB_FILE_PATH; // 记录当前实际打开的数据库物理路径
let activeUploadsDir: string = UPLOADS_DIR; // 记录当前实际对应的上传图片目录

/**
 * 返回当前已打开数据库的物理路径与对应上传图片目录（便于备份恢复精确匹配当前库）
 */
export function getActiveDbPaths(): { dataDir: string; dbFilePath: string; uploadsDir: string } { // 导出活动路径查询函数
  return { // 返回路径集合
    dataDir: path.dirname(activeDbFilePath), // 当前数据目录
    dbFilePath: activeDbFilePath, // 当前数据库路径
    uploadsDir: activeUploadsDir, // 当前图片目录
  }; // 返回结束
} // 路径查询函数结束

/**
 * 生成全局唯一的节点 ID（区分目录前缀与文档前缀）
 */
function generateId(isFolder = false): string { // 定义 ID 生成函数
  const ts = Date.now().toString(36); // 毫秒时间戳转 36 进制
  const rand = Math.random().toString(36).slice(2, 8); // 6 位随机字符
  return `${isFolder ? 'fld' : 'doc'}_${ts}_${rand}`; // 按节点类型拼接唯一 ID
} // ID 生成函数结束

/**
 * 获取已就绪的原生 SQLite 连接实例（未初始化时抛出明确异常）
 */
export function getDb(): DatabaseSync { // 导出数据库实例访问器
  if (!dbInstance) { // 尚未初始化保护
    throw new Error('SQLite 数据库尚未初始化，请先调用 initDatabase()'); // 抛出异常
  } // 判空结束
  return dbInstance; // 返回复用连接
} // 访问器结束

/**
 * 在单个原子写事务内执行回调，任意步骤抛错时自动整体回滚（D05）
 */
export function runInTransaction<T>(fn: (db: DatabaseSync) => T): T { // 导出原子事务包装函数
  const db = getDb(); // 获取复用连接
  db.exec('BEGIN IMMEDIATE'); // 开启立即写锁事务避免并发升级死锁
  try { // 执行事务体
    const result = fn(db); // 执行业务写入逻辑
    db.exec('COMMIT'); // 全部成功则提交事务
    return result; // 返回执行结果
  } catch (err) { // 任意异常立即回滚
    try { // 保护性回滚避免掩盖原始异常
      db.exec('ROLLBACK'); // 回滚本次事务全部变更
    } catch { // 若事务已自动回滚则忽略
      // 忽略二次回滚错误
    } // 保护性回滚结束
    throw err; // 向上抛出原始错误
  } // 捕获结束
} // 原子事务包装函数结束

/**
 * 将原生 node:sqlite 查出的行对象映射为标准驼峰 DbDocument
 */
function mapRowObject(row: Record<string, unknown>): DbDocument { // 定义查询行映射函数
  return { // 返回标准化节点对象
    id: String(row.id ?? ''), // 节点 ID
    title: String(row.title ?? '无标题文档'), // 标题或目录名
    icon: String(row.icon ?? '📄'), // 节点图标
    content: String(row.content ?? '<p></p>'), // 正文 HTML
    pinned: Number(row.pinned ?? 0) === 1, // 整型布尔转 boolean
    isFolder: Number(row.is_folder ?? 0) === 1, // 是否为文件夹
    parentId: row.parent_id ? String(row.parent_id) : null, // 父文件夹 ID
    createdAt: Number(row.created_at ?? Date.now()), // 创建时间戳
    updatedAt: Number(row.updated_at ?? Date.now()), // 更新时间戳
    deletedAt: row.deleted_at !== null && row.deleted_at !== undefined ? Number(row.deleted_at) : null, // 回收站删除时间戳（M01）
  }; // 返回结束
} // 映射函数结束

/**
 * 在单个原子事务内自动检测并补全旧版数据库表缺失的多层级目录字段（D03 / D05）
 */
function migrateSchemaIfNeeded(): void { // 定义向后兼容表结构迁移函数
  runInTransaction((db) => { // 整个结构升级纳入原子事务
    const cols = db.prepare('PRAGMA table_info(documents)').all() as Array<Record<string, unknown>>; // 查询现有表字段信息
    const existingCols = new Set<string>(cols.map((c) => String(c.name ?? ''))); // 收集已有列名集合

    if (!existingCols.has('is_folder')) { // 缺失文件夹标识列时自动增量添加
      db.exec('ALTER TABLE documents ADD COLUMN is_folder INTEGER NOT NULL DEFAULT 0'); // 添加 is_folder 列
    } // is_folder 检查结束
    if (!existingCols.has('parent_id')) { // 缺失父节点列时自动增量添加
      db.exec('ALTER TABLE documents ADD COLUMN parent_id TEXT DEFAULT NULL'); // 添加 parent_id 列
    } // parent_id 检查结束
    if (!existingCols.has('deleted_at')) { // 缺失回收站软删除列时自动增量添加（M01）
      db.exec('ALTER TABLE documents ADD COLUMN deleted_at INTEGER DEFAULT NULL'); // 添加 deleted_at 列
    } // deleted_at 检查结束
    db.exec('CREATE INDEX IF NOT EXISTS idx_documents_parent ON documents (parent_id)'); // 为父节点外键建立索引加速树构建
    db.exec('CREATE INDEX IF NOT EXISTS idx_documents_deleted ON documents (deleted_at)'); // 为回收站过滤建立索引（M01）
  }); // 事务结束
} // 表结构迁移函数结束

/**
 * 当数据库首次为空时，自动写入一篇 SQLite 版欢迎引导文档
 */
function seedWelcomeDocumentIfEmpty(): void { // 定义默认种子文档初始化函数
  const db = getDb(); // 获取数据库连接
  const row = db.prepare('SELECT COUNT(*) AS total FROM documents').get() as Record<string, unknown> | undefined; // 统计节点总数
  const total = Number(row?.total ?? 0); // 提取数量
  if (total > 0) return; // 已有数据时跳过，避免重复插入（D03）

  const now = Date.now(); // 获取当前时间戳
  const welcomeHtml = [ // 组装默认欢迎引导 HTML
    '<p>欢迎使用 <strong>LarkLite</strong>！当前已接入 <strong>原生 SQLite 本地数据库</strong>，并支持左侧<strong>多层级文件夹 / 文档目录树</strong>。</p>', // 说明段落
    '<div data-callout="true" data-theme="blue" data-emoji="📁"><p><strong>多层级目录使用技巧：</strong>点击左侧顶部的文件夹图标可创建目录；鼠标悬停在文件夹上可直接新建子文档、子文件夹或重命名；还可以直接拖拽文档到任意文件夹中归类！</p></div>', // 蓝色高亮块
    '<h2>✨ 已支持的类飞书能力</h2>', // 二级标题
    '<ul data-type="taskList">', // 待办列表开始
    '<li data-type="taskItem" data-checked="true"><p><strong>无限多层级目录树</strong>：文件夹嵌套、拖拽移动、面包屑路径导航</p></li>', // 已完成项 1
    '<li data-type="taskItem" data-checked="true"><p><strong>左侧常驻 + 插入面板 &amp; 斜杠菜单（/）</strong>：快速插入标题、高亮块、待办、图片、表格与模板</p></li>', // 已完成项 2
    '<li data-type="taskItem" data-checked="true"><p><strong>多语言高亮代码块</strong>：支持搜索切换语言、自动换行、一键复制与左侧行号</p></li>', // 已完成项 3
    '</ul>', // 待办列表结束
  ].join(''); // 拼接 HTML

  db.prepare( // 写入欢迎文档
    'INSERT INTO documents (id, title, icon, content, pinned, is_folder, parent_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(generateId(false), '欢迎使用 LarkLite（SQLite 版）', '📘', welcomeHtml, 1, 0, null, now, now); // 执行参数化插入
} // 种子初始化函数结束

/**
 * 初始化原生 SQLite 文件直连引擎、配置 WAL/FULL/锁等待参数并确保表结构就绪（D02/D03/D06）
 * 若已有连接处于打开状态则复用；若打开或初始化失败不会覆盖原有磁盘文件
 */
export async function initDatabase(customDbPath?: string): Promise<void> { // 导出异步初始化入口（保持向后兼容签名）
  if (dbInstance) return; // 已初始化时直接复用现有连接（D02）

  const targetDbPath = customDbPath ? path.resolve(customDbPath) : DB_FILE_PATH; // 确定数据库目标路径
  const targetDataDir = path.dirname(targetDbPath); // 确定对应数据根目录
  const targetUploadsDir = customDbPath ? path.join(targetDataDir, 'uploads') : UPLOADS_DIR; // 确定对应图片目录
  fs.mkdirSync(targetDataDir, { recursive: true }); // 确保数据库父目录存在
  fs.mkdirSync(targetUploadsDir, { recursive: true }); // 确保上传图片目录存在

  let opened: DatabaseSync | null = null; // 临时持有待初始化连接
  try { // 初始化失败时确保关闭句柄且不覆盖原文件（D02）
    opened = new DatabaseSync(targetDbPath); // 直连物理 .db 文件（空目录自动建库，已有库直接打开）
    opened.exec('PRAGMA busy_timeout = 5000;'); // 设置 5 秒锁等待上限（D06）
    opened.exec('PRAGMA journal_mode = WAL;'); // 启用预写日志模式提升并发读写与崩溃安全性（D06）
    opened.exec('PRAGMA synchronous = FULL;'); // 开启完整同步落盘保障单机断电/强杀数据安全（D06）

    opened.exec(`
      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '无标题文档',
        icon TEXT NOT NULL DEFAULT '📄',
        content TEXT NOT NULL DEFAULT '<p></p>',
        pinned INTEGER NOT NULL DEFAULT 0,
        is_folder INTEGER NOT NULL DEFAULT 0,
        parent_id TEXT DEFAULT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER DEFAULT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_documents_sort ON documents (pinned DESC, updated_at DESC);
    `); // 初始化主表与排序索引

    dbInstance = opened; // 登记全局复用连接
    activeDbFilePath = targetDbPath; // 更新活动数据库路径
    activeUploadsDir = targetUploadsDir; // 更新活动图片目录
    migrateSchemaIfNeeded(); // 原子事务兼容旧库升级目录字段（D03/D05）
    seedWelcomeDocumentIfEmpty(); // 仅空库时写入默认欢迎文档（D03）
  } catch (err) { // 启动失败安全释放句柄
    dbInstance = null; // 重置全局引用
    if (opened) { // 关闭半初始化连接
      try { opened.close(); } catch { /* 忽略关闭异常 */ } // 安全关闭
    } // 关闭判断结束
    throw err; // 抛出异常由调用方处理
  } // 捕获结束
} // 初始化入口结束

/**
 * 优雅关闭原生 SQLite 数据库连接（D06：供进程退出与测试清理使用）
 */
export function closeDatabase(): void { // 导出数据库关闭函数
  if (!dbInstance) return; // 未打开直接返回
  const current = dbInstance; // 暂存实例
  dbInstance = null; // 清空全局引用
  current.close(); // 关闭连接并触发 WAL 正常收尾
} // 关闭函数结束

/**
 * 执行 SQLite 数据库完整性检查（PRAGMA integrity_check）
 */
export function checkDatabaseIntegrity(): string { // 导出完整性检查函数
  const db = getDb(); // 获取连接
  const row = db.prepare('PRAGMA integrity_check').get() as Record<string, unknown> | undefined; // 执行完整性检查
  return String(Object.values(row ?? {})[0] ?? 'unknown'); // 返回检查结论（正常为 'ok'）
} // 完整性检查结束

/**
 * 查询全部未删除节点（文件夹与文档，自动排除回收站 M01），排序规则：置顶优先、文件夹优先、最近更新优先
 */
export function listDocuments(): DbDocument[] { // 导出节点列表查询函数
  const db = getDb(); // 获取复用连接
  const rows = db.prepare( // 执行排序查询（排除已移入回收站节点）
    'SELECT id, title, icon, content, pinned, is_folder, parent_id, created_at, updated_at, deleted_at FROM documents WHERE deleted_at IS NULL ORDER BY pinned DESC, is_folder DESC, updated_at DESC',
  ).all() as Array<Record<string, unknown>>; // 读取全部结果行
  return rows.map(mapRowObject); // 映射并返回标准数组
} // 查询列表函数结束

/**
 * 仅查询全部未删除节点的目录元数据（不读取正文大字段 content，用于大库首屏按需加载 M05）
 */
export function listDocumentMetas(): DbDocument[] { // 导出目录元数据列表查询函数
  const db = getDb(); // 获取连接
  const rows = db.prepare( // 仅查询轻量元数据列
    'SELECT id, title, icon, pinned, is_folder, parent_id, created_at, updated_at, deleted_at FROM documents WHERE deleted_at IS NULL ORDER BY pinned DESC, is_folder DESC, updated_at DESC',
  ).all() as Array<Record<string, unknown>>; // 读取结果
  return rows.map((row) => mapRowObject({ ...row, content: '' })); // 正文留空等待按需拉取
} // 元数据查询结束

/**
 * 按 ID 查询单篇未删除文档或文件夹的完整内容（供按需加载正文、复制与导出使用 M05）
 */
export function getDocumentById(id: string): DbDocument | null { // 导出单文档详情查询函数
  const db = getDb(); // 获取连接
  const row = db.prepare( // 查询单条未删除记录
    'SELECT id, title, icon, content, pinned, is_folder, parent_id, created_at, updated_at, deleted_at FROM documents WHERE id = ? AND deleted_at IS NULL',
  ).get(id) as Record<string, unknown> | undefined; // 按 ID 查询
  return row ? mapRowObject(row) : null; // 存在则映射返回，否则返回 null
} // 单文档查询结束

/**
 * 查询全部节点（含回收站，仅供内部子树收集使用）
 */
function listAllRawDocuments(): DbDocument[] { // 定义全量节点内部查询函数
  const db = getDb(); // 获取连接
  const rows = db.prepare( // 查询全部记录
    'SELECT id, title, icon, content, pinned, is_folder, parent_id, created_at, updated_at, deleted_at FROM documents',
  ).all() as Array<Record<string, unknown>>; // 读取结果
  return rows.map(mapRowObject); // 映射返回
} // 内部全量查询结束

/**
 * 全文搜索单条命中结果结构（M04）
 */
export interface SearchHit { // 导出全文搜索命中项接口
  id: string; // 命中节点 ID
  title: string; // 节点标题
  icon: string; // 节点图标
  isFolder: boolean; // 是否为文件夹
  parentId: string | null; // 父目录 ID
  updatedAt: number; // 更新时间戳
  matchedInTitle: boolean; // 是否在标题中命中
  matchedInContent: boolean; // 是否在正文中命中
  snippet: string; // 正文命中上下文摘要（纯文本，已剥离 HTML 标签）
} // 搜索命中项接口结束

/**
 * 将 HTML 正文剥离全部标签并还原常见实体，避免全文检索误命中 HTML 标签名或属性（M04）
 */
export function stripHtmlToPlainText(html: string): string { // 导出纯文本提取函数
  return html // 链式清洗 HTML
    .replace(/<[^>]+>/g, ' ') // 移除全部 HTML 标签
    .replace(/&nbsp;/g, ' ') // 还原不换行空格
    .replace(/&amp;/g, '&') // 还原与号
    .replace(/&lt;/g, '<') // 还原小于号
    .replace(/&gt;/g, '>') // 还原大于号
    .replace(/&quot;/g, '"') // 还原双引号
    .replace(/&#39;/g, "'") // 还原单引号
    .replace(/\s+/g, ' ') // 合并多余空白
    .trim(); // 去除首尾空格
} // 纯文本提取函数结束

/**
 * 在未删除节点中执行标题与正文全文检索（支持中文短语、命中摘要，排除 HTML 标签与回收站 M04）
 */
export function searchDocuments(rawQuery: string): SearchHit[] { // 导出全文检索函数
  const query = rawQuery.trim(); // 去除首尾空白
  if (!query) return []; // 空关键词返回空数组
  const lowerQuery = query.toLowerCase(); // 统一小写用于大小写不敏感匹配

  const activeDocs = listDocuments(); // 仅读取未移入回收站的正常节点（自动排除回收站）
  const hits: SearchHit[] = []; // 收集命中列表

  for (const doc of activeDocs) { // 遍历全部未删除节点
    const titleMatched = doc.title.toLowerCase().includes(lowerQuery); // 检测标题是否命中
    const plainText = doc.isFolder ? '' : stripHtmlToPlainText(doc.content); // 提取纯文本正文（排除 HTML 标签）
    const lowerText = plainText.toLowerCase(); // 转小写检索
    const contentIdx = doc.isFolder ? -1 : lowerText.indexOf(lowerQuery); // 查找中文/英文短语首次命中位置
    const contentMatched = contentIdx >= 0; // 判断正文是否命中

    if (!titleMatched && !contentMatched) continue; // 标题和正文均未命中则跳过

    let snippet = ''; // 生成正文命中上下文摘要
    if (contentMatched) { // 正文命中时截取关键词前后文
      const start = Math.max(0, contentIdx - 32); // 前置上下文起点
      const end = Math.min(plainText.length, contentIdx + query.length + 48); // 后置上下文终点
      const prefix = start > 0 ? '...' : ''; // 头部省略号
      const suffix = end < plainText.length ? '...' : ''; // 尾部省略号
      snippet = `${prefix}${plainText.slice(start, end)}${suffix}`; // 拼接命中摘要
    } else if (!doc.isFolder && plainText.length > 0) { // 仅标题命中时展示正文开头摘要
      snippet = plainText.length > 72 ? `${plainText.slice(0, 72)}...` : plainText; // 截断开头摘要
    } // 摘要分支结束

    hits.push({ // 推入命中项
      id: doc.id, // 节点 ID
      title: doc.title, // 标题
      icon: doc.icon, // 图标
      isFolder: doc.isFolder, // 文件夹标记
      parentId: doc.parentId, // 父目录 ID
      updatedAt: doc.updatedAt, // 更新时间
      matchedInTitle: titleMatched, // 标题命中标记
      matchedInContent: contentMatched, // 正文命中标记
      snippet, // 命中摘要
    }); // 推入结束
  } // 遍历结束

  hits.sort((a, b) => { // 排序：标题命中优先 -> 最近更新优先
    if (a.matchedInTitle !== b.matchedInTitle) return a.matchedInTitle ? -1 : 1; // 标题命中排前面
    return b.updatedAt - a.updatedAt; // 同级按最近更新倒序
  }); // 排序结束

  return hits; // 返回排序后的检索结果
} // 全文检索函数结束

/**
 * 查询回收站内全部节点（按删除时间倒序排列 M01）
 */
export function listTrashDocuments(): DbDocument[] { // 导出回收站查询函数
  const db = getDb(); // 获取连接
  const rows = db.prepare( // 查询已软删除节点
    'SELECT id, title, icon, content, pinned, is_folder, parent_id, created_at, updated_at, deleted_at FROM documents WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, is_folder DESC',
  ).all() as Array<Record<string, unknown>>; // 读取结果
  return rows.map(mapRowObject); // 映射返回
} // 回收站查询结束

/**
 * 检查 targetParentId 是否是 nodeId 自身或其子孙节点（防止目录移动成环）
 */
function isDescendantOrSelf(nodeId: string, targetParentId: string | null): boolean { // 定义防环检测函数
  if (!targetParentId) return false; // 移回根目录永不成环
  if (nodeId === targetParentId) return true; // 不能移动到自己里面
  const all = listDocuments(); // 读取全部节点构建父指针映射
  const parentMap = new Map<string, string | null>(); // ID -> parentId 映射表
  for (const item of all) { // 填充映射
    parentMap.set(item.id, item.parentId); // 记录父节点
  } // 填充结束
  let cursor: string | null = targetParentId; // 从目标父节点向上回溯
  while (cursor) { // 沿祖先链向上走
    if (cursor === nodeId) return true; // 命中自身说明会形成循环引用
    cursor = parentMap.get(cursor) ?? null; // 继续上移一层
  } // 回溯结束
  return false; // 确认安全无环
} // 防环检测函数结束

/**
 * 新建一个文件夹或文档节点并直连写入 SQLite
 */
export function createDocument(
  input?: Partial<Pick<DbDocument, 'id' | 'title' | 'icon' | 'content' | 'pinned' | 'isFolder' | 'parentId'>>, // 可选初始字段
): DbDocument { // 导出新建节点函数
  const db = getDb(); // 获取复用连接
  const now = Date.now(); // 当前时间戳
  const isFolder = Boolean(input?.isFolder); // 判断是否新建目录文件夹
  const icons = ['📝', '📄', '📑', '🗒️', '📌', '💡', '🚀', '📚']; // 随机默认文档图标池
  const doc: DbDocument = { // 构造新节点对象
    id: input?.id || generateId(isFolder), // 节点 ID
    title: input?.title ?? (isFolder ? '新建文件夹' : '无标题文档'), // 默认名称
    icon: input?.icon ?? (isFolder ? '📁' : icons[Math.floor(Math.random() * icons.length)]), // 默认图标
    content: isFolder ? '' : (input?.content ?? '<p></p>'), // 文件夹无正文，文档默认空段落
    pinned: Boolean(input?.pinned), // 置顶状态
    isFolder, // 文件夹标记
    parentId: input?.parentId ?? null, // 父文件夹 ID
    createdAt: now, // 创建时间
    updatedAt: now, // 更新时间
    deletedAt: null, // 初始未删除
  }; // 节点对象结束

  db.prepare( // 执行直连插入语句
    'INSERT INTO documents (id, title, icon, content, pinned, is_folder, parent_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    doc.id, // 节点 ID
    doc.title, // 标题
    doc.icon, // 图标
    doc.content, // 正文 HTML
    doc.pinned ? 1 : 0, // 置顶标记
    doc.isFolder ? 1 : 0, // 文件夹标记
    doc.parentId, // 父目录 ID
    doc.createdAt, // 创建时间
    doc.updatedAt, // 更新时间
  ); // 插入结束
  return doc; // 返回新建节点
} // 新建函数结束

/**
 * 局部更新指定 ID 节点的字段（含重命名、移动父目录与乐观锁冲突检测 S08）并刷新修改时间
 */
export function updateDocument(
  id: string, // 目标节点 ID
  patch: Partial<Pick<DbDocument, 'title' | 'icon' | 'content' | 'pinned' | 'parentId'>>, // 待更新字段
  options?: { expectedUpdatedAt?: number; force?: boolean }, // 可选乐观锁版本校验参数
): DbDocument | null { // 返回更新后的节点或 null
  const db = getDb(); // 获取复用连接
  const rawRow = db.prepare( // 查询未删除的旧记录（已进回收站节点拒绝直接编辑）
    'SELECT id, title, icon, content, pinned, is_folder, parent_id, created_at, updated_at, deleted_at FROM documents WHERE id = ? AND deleted_at IS NULL',
  ).get(id) as Record<string, unknown> | undefined; // 按 ID 查询
  if (!rawRow) return null; // 节点不存在直接返回 null

  const existing = mapRowObject(rawRow); // 映射旧记录

  if ( // 多窗口乐观锁校验：非强制覆盖且携带了预期版本号时，版本号不一致直接抛出冲突异常
    !options?.force && // 未显式强制覆盖
    typeof options?.expectedUpdatedAt === 'number' && // 携带了有效基线时间戳
    existing.updatedAt !== options.expectedUpdatedAt // 服务端已被其他窗口更新
  ) { // 冲突分支开始
    throw new DocumentConflictError(existing); // 抛出携带服务端快照的冲突异常
  } // 冲突校验结束

  let nextParentId = existing.parentId; // 默认保持原父目录
  if (patch.parentId !== undefined) { // 若请求修改父目录
    if (isDescendantOrSelf(id, patch.parentId)) { // 防循环嵌套保护
      throw new Error('不能将文件夹移动到自身或其子文件夹下'); // 拒绝非法移动
    } // 防环结束
    nextParentId = patch.parentId; // 应用新父目录
  } // 父目录更新判断结束

  const nextDoc: DbDocument = { // 合并更新字段
    id: existing.id, // 保留 ID
    title: patch.title !== undefined ? patch.title : existing.title, // 更新或保留标题
    icon: patch.icon !== undefined ? patch.icon : existing.icon, // 更新或保留图标
    content: patch.content !== undefined ? patch.content : existing.content, // 更新或保留正文
    pinned: patch.pinned !== undefined ? patch.pinned : existing.pinned, // 更新或保留置顶状态
    isFolder: existing.isFolder, // 节点类型不可变
    parentId: nextParentId, // 最新父目录 ID
    createdAt: existing.createdAt, // 保留创建时间
    updatedAt: Math.max(Date.now(), existing.updatedAt + 1), // 保证每次更新版本号严格单调递增
    deletedAt: null, // 正常文档
  }; // 合并结束

  db.prepare( // 提交 SQL 更新
    'UPDATE documents SET title = ?, icon = ?, content = ?, pinned = ?, parent_id = ?, updated_at = ? WHERE id = ?',
  ).run(
    nextDoc.title, // 标题
    nextDoc.icon, // 图标
    nextDoc.content, // 正文
    nextDoc.pinned ? 1 : 0, // 置顶状态
    nextDoc.parentId, // 父目录 ID
    nextDoc.updatedAt, // 新更新时间
    id, // 条件 ID
  ); // 更新结束
  return nextDoc; // 返回最新节点
} // 更新函数结束

/**
 * 原子事务将指定节点及整棵子树软删除移入回收站（M01 / D05）
 * 支持可选钩子用于测试中途异常回滚验证
 */
export function deleteDocument(
  id: string, // 目标节点 ID
  onBeforeDeleteEach?: (targetId: string, index: number) => void, // 可选测试钩子（正常业务不传）
): string[] { // 导出级联软删除函数，返回全部移入回收站的 ID 列表
  return runInTransaction((db) => { // 整棵子树移入回收站放入单个原子事务（D05/M01）
    const all = listDocuments(); // 在事务锁内读取全部未删除节点
    const toDelete = new Set<string>([id]); // 收集待移入回收站节点 ID 集合

    let expanded = true; // 迭代查找全部层级子孙节点
    while (expanded) { // 广度优先向下收集
      expanded = false; // 本轮默认无新增
      for (const item of all) { // 遍历全量未删除节点
        if (item.parentId && toDelete.has(item.parentId) && !toDelete.has(item.id)) { // 父节点已在待删集合内
          toDelete.add(item.id); // 加入待删集合
          expanded = true; // 标记继续深入下一层
        } // 匹配结束
      } // 循环结束
    } // 迭代结束

    const deletedIds = Array.from(toDelete); // 转为数组执行软删除
    const now = Date.now(); // 记录统一删除时间戳
    const softDeleteStmt = db.prepare('UPDATE documents SET deleted_at = ?, pinned = 0 WHERE id = ? AND deleted_at IS NULL'); // 预编译软删除语句
    deletedIds.forEach((targetId, index) => { // 逐一标记软删除
      onBeforeDeleteEach?.(targetId, index); // 触发可选钩子
      softDeleteStmt.run(now, targetId); // 执行软删除标记
    }); // 循环结束
    return deletedIds; // 返回所有已移入回收站的节点 ID
  }); // 事务结束
} // 级联软删除函数结束

/**
 * 统计回收站中指定节点及整棵子树受影响的文件夹与文档数量（供 M02 彻底删除前二次确认展示）
 */
export function getTrashSubtreeImpact(id: string): { total: number; folderCount: number; documentCount: number; ids: string[] } { // 导出影响范围统计函数
  const allTrash = listTrashDocuments(); // 读取全部回收站节点
  const target = allTrash.find((d) => d.id === id); // 查找目标节点
  if (!target) return { total: 0, folderCount: 0, documentCount: 0, ids: [] }; // 不存在返回全零

  const selected = new Set<string>([id]); // 收集目标及所有已删除后代
  let expanded = true; // 广度扩展标记
  while (expanded) { // 向下查找后代
    expanded = false; // 默认无新增
    for (const item of allTrash) { // 遍历回收站节点
      if (item.parentId && selected.has(item.parentId) && !selected.has(item.id)) { // 命中子节点
        selected.add(item.id); // 加入集合
        expanded = true; // 继续下一层
      } // 判断结束
    } // 循环结束
  } // 扩展结束

  const matched = allTrash.filter((item) => selected.has(item.id)); // 过滤出整棵子树
  const folderCount = matched.filter((item) => item.isFolder).length; // 统计文件夹数量
  const documentCount = matched.length - folderCount; // 统计文档数量
  return { total: matched.length, folderCount, documentCount, ids: matched.map((m) => m.id) }; // 返回统计结果
} // 影响范围统计结束

/**
 * 从回收站原子恢复指定节点及其整棵子树（M01）
 * 若原父目录已不存在或仍在回收站中，则使用调用方指定的 targetParentId（默认为根目录 null）
 */
export function restoreFromTrash(
  id: string, // 待恢复的回收站节点 ID
  targetParentId?: string | null, // 可选新父目录 ID（原父目录不存在时指定）
): { restoredIds: string[]; usedParentId: string | null } { // 导出回收站恢复函数
  return runInTransaction((db) => { // 整棵子树恢复放入单个原子事务
    const all = listAllRawDocuments(); // 读取全量节点（含正常与回收站）
    const target = all.find((d) => d.id === id && d.deletedAt !== null); // 查找目标回收站节点
    if (!target) { // 不存在或不在回收站
      throw new Error('回收站中未找到该节点'); // 抛出异常
    } // 查找结束

    const activeFolderIds = new Set(all.filter((d) => d.deletedAt === null && d.isFolder).map((d) => d.id)); // 收集所有正常存在的文件夹 ID
    let nextParentId: string | null = target.parentId; // 默认尝试恢复至原父目录

    if (targetParentId !== undefined) { // 若调用方显式指定了恢复目标位置
      if (targetParentId !== null && !activeFolderIds.has(targetParentId)) { // 校验目标目录有效
        throw new Error('指定的目标文件夹不存在或仍在回收站中'); // 拒绝非法目标
      } // 校验结束
      nextParentId = targetParentId; // 采用指定位置
    } else if (nextParentId !== null && !activeFolderIds.has(nextParentId)) { // 原父目录已不存在或仍在回收站时回退至根目录
      nextParentId = null; // 兜底恢复至根目录
    } // 父目录决策结束

    const toRestore = new Set<string>([id]); // 收集目标节点及所有回收站后代
    let expanded = true; // 广度扩展标志
    while (expanded) { // 向下收集子树
      expanded = false; // 默认无新增
      for (const item of all) { // 遍历全量节点
        if (item.deletedAt !== null && item.parentId && toRestore.has(item.parentId) && !toRestore.has(item.id)) { // 命中回收站子节点
          toRestore.add(item.id); // 加入恢复集合
          expanded = true; // 继续下一层
        } // 匹配结束
      } // 循环结束
    } // 扩展结束

    const restoredIds = Array.from(toRestore); // 转为数组
    const restoreStmt = db.prepare('UPDATE documents SET deleted_at = NULL WHERE id = ?'); // 预编译恢复语句
    for (const rid of restoredIds) { // 逐一恢复
      restoreStmt.run(rid); // 清除软删除时间戳
    } // 循环结束
    db.prepare('UPDATE documents SET parent_id = ?, updated_at = ? WHERE id = ?').run(nextParentId, Date.now(), id); // 更新根节点父目录位置
    return { restoredIds, usedParentId: nextParentId }; // 返回恢复结果
  }); // 事务结束
} // 恢复函数结束

/**
 * 原子事务彻底永久删除回收站中的节点及整棵子树（M02）
 */
export function purgeFromTrash(id: string): string[] { // 导出彻底删除函数
  return runInTransaction((db) => { // 放入单个原子事务
    const impact = getTrashSubtreeImpact(id); // 收集受影响整棵子树
    if (impact.ids.length === 0) return []; // 无目标直接返回
    const stmt = db.prepare('DELETE FROM documents WHERE id = ? AND deleted_at IS NOT NULL'); // 仅物理删除回收站内节点
    for (const targetId of impact.ids) { // 逐一物理移除
      stmt.run(targetId); // 执行物理删除
    } // 循环结束
    return impact.ids; // 返回被永久删除的 ID 列表
  }); // 事务结束
} // 彻底删除函数结束

/**
 * 原子事务批量迁移旧版浏览器 localStorage 文档到 SQLite（已存在同 ID 时跳过，返回实际新增条数 D05）
 * 支持可选钩子用于测试中途异常整体回滚验证
 */
export function importDocumentsBatch(
  docs: Array<Omit<DbDocument, 'deletedAt'> & { deletedAt?: number | null }>, // 待导入文档数组（兼容无 deletedAt 字段的旧数据）
  onBeforeInsertEach?: (item: Omit<DbDocument, 'deletedAt'> & { deletedAt?: number | null }, index: number) => void, // 可选测试钩子（正常业务不传）
): number { // 导出批量迁移函数
  return runInTransaction((db) => { // 批量导入放入单个原子事务（D05）
    const insertStmt = db.prepare( // 预编译幂等插入语句
      'INSERT OR IGNORE INTO documents (id, title, icon, content, pinned, is_folder, parent_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ); // 预编译结束
    let insertedCount = 0; // 统计实际新增条数（不含重复跳过项）
    docs.forEach((item, index) => { // 遍历待迁移文档
      onBeforeInsertEach?.(item, index); // 触发可选钩子
      const targetId = item.id || generateId(Boolean(item.isFolder)); // 确定节点 ID
      const result = insertStmt.run( // 执行防重复插入并读取影响行数
        targetId, // 节点 ID
        item.title || '无标题文档', // 标题
        item.icon || '📄', // 图标
        item.content || '<p></p>', // 正文 HTML
        item.pinned ? 1 : 0, // 置顶标记
        item.isFolder ? 1 : 0, // 文件夹标记
        item.parentId ?? null, // 父目录 ID
        item.createdAt || Date.now(), // 创建时间
        item.updatedAt || Date.now(), // 更新时间
      ); // 插入结束
      if (Number(result.changes) > 0) { // 仅当实际写入新行时累加计数（准确区分重复跳过）
        insertedCount += 1; // 递增实际新增数
      } // 变化判断结束
    }); // 循环结束
    return insertedCount; // 返回实际新增数量
  }); // 事务结束
} // 批量迁移函数结束
