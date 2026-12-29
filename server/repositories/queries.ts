/** 统一提供文档查询，区分目录元数据、完整正文和已删除记录。 */
import { getDb } from '../db/connection'; // 获取当前活动库。
import { mapRowObject, type DbDocument } from '../db/documents'; // 统一处理 SQLite 行和空值。

/**
 * 查询全部未删除节点（文件夹与文档，自动排除回收站 M01），排序规则：置顶优先、文件夹优先、最近更新优先
 */
export function listDocuments(): DbDocument[] { // 导出节点列表查询函数
  const db = getDb(); // 获取复用连接
  const rows = db.prepare( // 执行排序查询（置顶优先 -> 手动顺序优先 -> 文件夹优先 -> 最近更新优先）
    'SELECT id, title, icon, content, pinned, is_folder, parent_id, sort_order, created_at, updated_at, deleted_at FROM documents WHERE deleted_at IS NULL ORDER BY pinned DESC, CASE WHEN sort_order IS NULL THEN 1 ELSE 0 END ASC, sort_order ASC, is_folder DESC, updated_at DESC',
  ).all() as Array<Record<string, unknown>>; // 读取全部结果行
  return rows.map(mapRowObject); // 映射并返回标准数组
} // 查询列表函数结束

/**
 * 仅查询全部未删除节点的目录元数据（不读取正文大字段 content，用于大库首屏按需加载 M05）
 */
export function listDocumentMetas(): DbDocument[] { // 导出目录元数据列表查询函数
  const db = getDb(); // 获取连接
  const rows = db.prepare( // 仅查询轻量元数据列（与 listDocuments 排序一致）
    'SELECT id, title, icon, pinned, is_folder, parent_id, sort_order, created_at, updated_at, deleted_at FROM documents WHERE deleted_at IS NULL ORDER BY pinned DESC, CASE WHEN sort_order IS NULL THEN 1 ELSE 0 END ASC, sort_order ASC, is_folder DESC, updated_at DESC',
  ).all() as Array<Record<string, unknown>>; // 读取结果
  return rows.map((row) => mapRowObject({ ...row, content: '' })); // 正文留空等待按需拉取
} // 元数据查询结束

/**
 * 按 ID 查询单篇未删除文档或文件夹的完整内容（供按需加载正文、复制与导出使用 M05）
 */
export function getDocumentById(id: string): DbDocument | null { // 导出单文档详情查询函数
  const db = getDb(); // 获取连接
  const row = db.prepare( // 查询单条未删除记录
    'SELECT id, title, icon, content, pinned, is_folder, parent_id, sort_order, created_at, updated_at, deleted_at FROM documents WHERE id = ? AND deleted_at IS NULL',
  ).get(id) as Record<string, unknown> | undefined; // 按 ID 查询
  return row ? mapRowObject(row) : null; // 存在则映射返回，否则返回 null
} // 单文档查询结束

/**
 * 查询全部节点（含回收站，仅供内部子树收集使用）
 */
export function listAllRawDocuments(): DbDocument[] { // 定义全量节点内部查询函数
  const db = getDb(); // 获取连接
  const rows = db.prepare( // 查询全部记录
    'SELECT id, title, icon, content, pinned, is_folder, parent_id, sort_order, created_at, updated_at, deleted_at FROM documents',
  ).all() as Array<Record<string, unknown>>; // 读取结果
  return rows.map(mapRowObject); // 映射返回
} // 内部全量查询结束
