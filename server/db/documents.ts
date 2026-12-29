/** 文档与历史的数据结构、标识和行映射，供迁移与各仓库共享。 */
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
  sortOrder: number | null; // 同级手动排序权重（M06，null 表示沿用默认排序）
  createdAt: number; // 创建时间戳（毫秒）
  updatedAt: number; // 最后更新时间戳（毫秒）
  deletedAt: number | null; // 移入回收站时间戳（null 表示正常存在，M01）
} // 接口定义结束

/**
 * 文档历史版本快照数据库记录模型（M03）
 */
export interface DbDocumentVersion { // 导出历史版本接口
  id: string; // 版本唯一标识
  docId: string; // 所属文档 ID
  title: string; // 版本标题
  icon: string; // 版本图标
  content: string; // 版本正文 HTML
  versionName: string | null; // 手动命名版本名称
  summary: string; // 变更摘要说明
  kind: 'create' | 'auto' | 'manual' | 'pre-restore'; // 快照类型
  createdAt: number; // 创建时间戳（毫秒）
} // 历史版本接口结束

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
 * 生成全局唯一的节点 ID（区分目录前缀与文档前缀）
 */
export function generateId(isFolder = false): string { // 定义 ID 生成函数
  const ts = Date.now().toString(36); // 毫秒时间戳转 36 进制
  const rand = Math.random().toString(36).slice(2, 8); // 6 位随机字符
  return `${isFolder ? 'fld' : 'doc'}_${ts}_${rand}`; // 按节点类型拼接唯一 ID
} // ID 生成函数结束

/**
 * 将原生 node:sqlite 查出的行对象映射为标准驼峰 DbDocument
 */
export function mapRowObject(row: Record<string, unknown>): DbDocument { // 定义查询行映射函数
  return { // 返回标准化节点对象
    id: String(row.id ?? ''), // 节点 ID
    title: String(row.title ?? '无标题文档'), // 标题或目录名
    icon: String(row.icon ?? '📄'), // 节点图标
    content: String(row.content ?? '<p></p>'), // 正文 HTML
    pinned: Number(row.pinned ?? 0) === 1, // 整型布尔转 boolean
    isFolder: Number(row.is_folder ?? 0) === 1, // 是否为文件夹
    parentId: row.parent_id ? String(row.parent_id) : null, // 父文件夹 ID
    sortOrder: row.sort_order !== null && row.sort_order !== undefined ? Number(row.sort_order) : null, // 同级手动排序序号（M06）
    createdAt: Number(row.created_at ?? Date.now()), // 创建时间戳
    updatedAt: Number(row.updated_at ?? Date.now()), // 更新时间戳
    deletedAt: row.deleted_at !== null && row.deleted_at !== undefined ? Number(row.deleted_at) : null, // 回收站删除时间戳（M01）
  }; // 返回结束
} // 映射函数结束
