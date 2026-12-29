import fs from 'node:fs'; // 引入文件系统模块用于读写标准 .db 文件
import path from 'node:path'; // 引入路径处理模块
import initSqlJs, { type Database } from 'sql.js'; // 引入纯 WebAssembly 版标准 SQLite 3 引擎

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
} // 接口定义结束

export const DATA_DIR = process.env.LARK_DATA_DIR // 优先使用环境变量指定的隔离数据目录（供测试或自定义存储）
  ? path.resolve(process.env.LARK_DATA_DIR) // 解析自定义数据目录绝对路径
  : path.resolve(process.cwd(), 'data'); // 默认使用项目根目录下的 data/ 目录
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads'); // 定义本地图片上传目录（data/uploads/）
export const DB_FILE_PATH = path.join(DATA_DIR, 'lark_lite.db'); // 定义标准 SQLite 3 单文件数据库路径

fs.mkdirSync(UPLOADS_DIR, { recursive: true }); // 确保 data/ 与 data/uploads/ 目录已创建

let dbInstance: Database | null = null; // 持有全局已初始化的 SQLite 数据库实例

/**
 * 生成全局唯一的节点 ID（区分目录前缀与文档前缀）
 */
function generateId(isFolder = false): string { // 定义 ID 生成函数
  const ts = Date.now().toString(36); // 毫秒时间戳转 36 进制
  const rand = Math.random().toString(36).slice(2, 8); // 6 位随机字符
  return `${isFolder ? 'fld' : 'doc'}_${ts}_${rand}`; // 按节点类型拼接唯一 ID
} // ID 生成函数结束

/**
 * 获取已就绪的 SQLite 实例（未初始化时抛出明确异常）
 */
function getDb(): Database { // 定义数据库实例访问器
  if (!dbInstance) { // 尚未初始化保护
    throw new Error('SQLite 数据库尚未初始化，请先调用 initDatabase()'); // 抛出异常
  } // 判空结束
  return dbInstance; // 返回实例
} // 访问器结束

/**
 * 将内存中的 SQLite 数据库通过临时文件原子替换落盘到 data/lark_lite.db
 */
function persistDatabaseToDisk(): void { // 定义数据库落盘函数
  const db = getDb(); // 获取数据库实例
  const binary = db.export(); // 导出标准 SQLite 3 二进制字节流
  const tempPath = `${DB_FILE_PATH}.tmp`; // 构造临时文件路径防止写入中断损坏主库
  fs.writeFileSync(tempPath, Buffer.from(binary)); // 先写入临时文件
  fs.renameSync(tempPath, DB_FILE_PATH); // 原子重命名覆盖目标 .db 文件
} // 落盘函数结束

/**
 * 将 sql.js 查出的行对象映射为标准驼峰 DbDocument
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
  }; // 返回结束
} // 映射函数结束

/**
 * 自动检测并补全旧版数据库表缺失的多层级目录字段（is_folder 与 parent_id）
 */
function migrateSchemaIfNeeded(): void { // 定义向后兼容表结构迁移函数
  const db = getDb(); // 获取数据库实例
  const stmt = db.prepare('PRAGMA table_info(documents)'); // 查询现有表字段信息
  const existingCols = new Set<string>(); // 收集已有列名集合
  while (stmt.step()) { // 遍历字段描述行
    const row = stmt.getAsObject(); // 读取单行元信息
    if (row.name) existingCols.add(String(row.name)); // 记录列名
  } // 遍历结束
  stmt.free(); // 释放句柄

  if (!existingCols.has('is_folder')) { // 缺失文件夹标识列时自动增量添加
    db.run('ALTER TABLE documents ADD COLUMN is_folder INTEGER NOT NULL DEFAULT 0'); // 添加 is_folder 列
  } // is_folder 检查结束
  if (!existingCols.has('parent_id')) { // 缺失父节点列时自动增量添加
    db.run('ALTER TABLE documents ADD COLUMN parent_id TEXT DEFAULT NULL'); // 添加 parent_id 列
  } // parent_id 检查结束
  db.run('CREATE INDEX IF NOT EXISTS idx_documents_parent ON documents (parent_id)'); // 为父节点外键建立索引加速树构建
} // 表结构迁移函数结束

/**
 * 当数据库首次为空时，自动写入一篇 SQLite 版欢迎引导文档
 */
function seedWelcomeDocumentIfEmpty(): void { // 定义默认种子文档初始化函数
  const db = getDb(); // 获取数据库实例
  const stmt = db.prepare('SELECT COUNT(*) AS total FROM documents'); // 统计节点总数
  stmt.step(); // 读取首行
  const total = Number(stmt.getAsObject().total ?? 0); // 提取数量
  stmt.free(); // 释放语句句柄
  if (total > 0) return; // 已有数据时跳过

  const now = Date.now(); // 获取当前时间戳
  const welcomeHtml = [ // 组装默认欢迎引导 HTML
    '<p>欢迎使用 <strong>LarkLite</strong>！当前已接入 <strong>SQLite 本地数据库</strong>，并支持左侧<strong>多层级文件夹 / 文档目录树</strong>。</p>', // 说明段落
    '<div data-callout="true" data-theme="blue" data-emoji="📁"><p><strong>多层级目录使用技巧：</strong>点击左侧顶部的文件夹图标可创建目录；鼠标悬停在文件夹上可直接新建子文档、子文件夹或重命名；还可以直接拖拽文档到任意文件夹中归类！</p></div>', // 蓝色高亮块
    '<h2>✨ 已支持的类飞书能力</h2>', // 二级标题
    '<ul data-type="taskList">', // 待办列表开始
    '<li data-type="taskItem" data-checked="true"><p><strong>无限多层级目录树</strong>：文件夹嵌套、拖拽移动、面包屑路径导航</p></li>', // 已完成项 1
    '<li data-type="taskItem" data-checked="true"><p><strong>左侧常驻 + 插入面板 &amp; 斜杠菜单（/）</strong>：快速插入标题、高亮块、待办、图片、表格与模板</p></li>', // 已完成项 2
    '<li data-type="taskItem" data-checked="true"><p><strong>多语言高亮代码块</strong>：支持搜索切换语言、自动换行、一键复制与左侧行号</p></li>', // 已完成项 3
    '</ul>', // 待办列表结束
  ].join(''); // 拼接 HTML

  db.run( // 写入欢迎文档
    'INSERT INTO documents (id, title, icon, content, pinned, is_folder, parent_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [generateId(false), '欢迎使用 LarkLite（SQLite 版）', '📘', welcomeHtml, 1, 0, null, now, now], // 绑定参数数组
  ); // 插入结束
  persistDatabaseToDisk(); // 立即落盘保存
} // 种子初始化函数结束

/**
 * 异步初始化 SQLite 3 引擎、加载已有 .db 文件并确保表结构就绪
 */
export async function initDatabase(): Promise<void> { // 导出异步初始化入口
  const SQL = await initSqlJs(); // 加载 SQLite 3 WebAssembly 运行时
  if (fs.existsSync(DB_FILE_PATH)) { // 若硬盘已存在历史数据库文件则加载
    const fileBuffer = fs.readFileSync(DB_FILE_PATH); // 读取二进制 .db 文件
    dbInstance = new SQL.Database(new Uint8Array(fileBuffer)); // 恢复完整 SQLite 数据库
  } else { // 首次启动时创建全新数据库
    dbInstance = new SQL.Database(); // 初始化空库
  } // 加载判断结束

  dbInstance.run(`
    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '无标题文档',
      icon TEXT NOT NULL DEFAULT '📄',
      content TEXT NOT NULL DEFAULT '<p></p>',
      pinned INTEGER NOT NULL DEFAULT 0,
      is_folder INTEGER NOT NULL DEFAULT 0,
      parent_id TEXT DEFAULT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_documents_sort ON documents (pinned DESC, updated_at DESC);
  `); // 初始化主表与排序索引

  migrateSchemaIfNeeded(); // 自动兼容旧库升级目录字段
  seedWelcomeDocumentIfEmpty(); // 若为空库则写入默认欢迎文档
  persistDatabaseToDisk(); // 确保物理 .db 文件已落盘
} // 初始化入口结束

/**
 * 查询全部节点（文件夹与文档），排序规则：置顶优先、文件夹优先、最近更新优先
 */
export function listDocuments(): DbDocument[] { // 导出节点列表查询函数
  const db = getDb(); // 获取数据库实例
  const stmt = db.prepare( // 准备排序查询语句
    'SELECT id, title, icon, content, pinned, is_folder, parent_id, created_at, updated_at FROM documents ORDER BY pinned DESC, is_folder DESC, updated_at DESC',
  ); // 预编译结束
  const docs: DbDocument[] = []; // 结果数组
  while (stmt.step()) { // 逐行遍历查询结果
    docs.push(mapRowObject(stmt.getAsObject())); // 映射并推入数组
  } // 遍历结束
  stmt.free(); // 释放语句资源
  return docs; // 返回完整列表
} // 查询列表函数结束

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
 * 新建一个文件夹或文档节点并持久化到 SQLite
 */
export function createDocument(
  input?: Partial<Pick<DbDocument, 'id' | 'title' | 'icon' | 'content' | 'pinned' | 'isFolder' | 'parentId'>>, // 可选初始字段
): DbDocument { // 导出新建节点函数
  const db = getDb(); // 获取数据库实例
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
  }; // 节点对象结束

  db.run( // 执行插入语句
    'INSERT INTO documents (id, title, icon, content, pinned, is_folder, parent_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [doc.id, doc.title, doc.icon, doc.content, doc.pinned ? 1 : 0, doc.isFolder ? 1 : 0, doc.parentId, doc.createdAt, doc.updatedAt], // 参数数组
  ); // 插入结束
  persistDatabaseToDisk(); // 立即落盘到 data/lark_lite.db
  return doc; // 返回新建节点
} // 新建函数结束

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

/**
 * 局部更新指定 ID 节点的字段（含重命名、移动父目录与乐观锁冲突检测 S08）并刷新修改时间
 */
export function updateDocument(
  id: string, // 目标节点 ID
  patch: Partial<Pick<DbDocument, 'title' | 'icon' | 'content' | 'pinned' | 'parentId'>>, // 待更新字段
  options?: { expectedUpdatedAt?: number; force?: boolean }, // 可选乐观锁版本校验参数
): DbDocument | null { // 返回更新后的节点或 null
  const db = getDb(); // 获取数据库实例
  const stmt = db.prepare( // 查询旧记录
    'SELECT id, title, icon, content, pinned, is_folder, parent_id, created_at, updated_at FROM documents WHERE id = ?',
  ); // 预编译结束
  stmt.bind([id]); // 绑定 ID 参数
  const found = stmt.step(); // 执行步进
  if (!found) { // 节点不存在时释放并返回空
    stmt.free(); // 释放句柄
    return null; // 返回 null
  } // 不存在判断结束
  const existing = mapRowObject(stmt.getAsObject()); // 提取旧记录
  stmt.free(); // 释放句柄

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
  }; // 合并结束

  db.run( // 提交 SQL 更新
    'UPDATE documents SET title = ?, icon = ?, content = ?, pinned = ?, parent_id = ?, updated_at = ? WHERE id = ?',
    [nextDoc.title, nextDoc.icon, nextDoc.content, nextDoc.pinned ? 1 : 0, nextDoc.parentId, nextDoc.updatedAt, id], // 参数数组
  ); // 更新结束
  persistDatabaseToDisk(); // 立即落盘到 data/lark_lite.db
  return nextDoc; // 返回最新节点
} // 更新函数结束

/**
 * 删除指定节点；若是文件夹则自动递归级联删除其下所有子文件夹和子文档
 */
export function deleteDocument(id: string): string[] { // 导出级联删除函数，返回全部被删 ID 列表
  const db = getDb(); // 获取数据库实例
  const all = listDocuments(); // 读取全部节点以查找所有后代
  const toDelete = new Set<string>([id]); // 收集待删除节点 ID 集合

  let expanded = true; // 迭代查找全部层级子孙节点
  while (expanded) { // 广度优先向下收集
    expanded = false; // 本轮默认无新增
    for (const item of all) { // 遍历全量节点
      if (item.parentId && toDelete.has(item.parentId) && !toDelete.has(item.id)) { // 父节点已在待删集合内
        toDelete.add(item.id); // 加入待删集合
        expanded = true; // 标记继续深入下一层
      } // 匹配结束
    } // 循环结束
  } // 迭代结束

  const deletedIds = Array.from(toDelete); // 转为数组执行删除
  for (const targetId of deletedIds) { // 逐一删除
    db.run('DELETE FROM documents WHERE id = ?', [targetId]); // 删除单条记录
  } // 删除循环结束
  persistDatabaseToDisk(); // 统一原子落盘
  return deletedIds; // 返回所有已被删除的节点 ID
} // 级联删除函数结束

/**
 * 批量迁移旧版浏览器 localStorage 文档到 SQLite（已存在同 ID 时自动跳过，返回实际新增条数）
 */
export function importDocumentsBatch(docs: DbDocument[]): number { // 导出批量迁移函数
  const db = getDb(); // 获取数据库实例
  const existingIds = new Set(listDocuments().map((item) => item.id)); // 预先读取已存在 ID 集合用于准确统计新增数
  let insertedCount = 0; // 统计实际新增条数（不含重复跳过项）
  for (const item of docs) { // 遍历待迁移文档
    const targetId = item.id || generateId(Boolean(item.isFolder)); // 确定节点 ID
    if (existingIds.has(targetId)) continue; // 已存在同 ID 时跳过，避免重复导入产生重复文档（S05）
    db.run( // 防重复插入
      'INSERT OR IGNORE INTO documents (id, title, icon, content, pinned, is_folder, parent_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        targetId, // 节点 ID
        item.title || '无标题文档', // 标题
        item.icon || '📄', // 图标
        item.content || '<p></p>', // 正文 HTML
        item.pinned ? 1 : 0, // 置顶标记
        item.isFolder ? 1 : 0, // 文件夹标记
        item.parentId ?? null, // 父目录 ID
        item.createdAt || Date.now(), // 创建时间
        item.updatedAt || Date.now(), // 更新时间
      ], // 参数数组结束
    ); // 单条插入结束
    existingIds.add(targetId); // 记录已插入 ID 防止同批次内重复
    insertedCount += 1; // 递增实际新增计数
  } // 循环结束
  persistDatabaseToDisk(); // 统一原子落盘
  return insertedCount; // 返回实际新增数量
} // 批量迁移函数结束
