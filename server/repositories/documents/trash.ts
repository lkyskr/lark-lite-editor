import { assertParent } from './directory'; // 统一检查恢复目标的祖先链。
import type { DatabaseSync } from 'node:sqlite'; // 复用单个或批量删除的外层事务连接。
/** 管理子树软删除、恢复、删除影响统计及永久删除。 */
import { getDb, runInTransaction } from '../../db/connection'; // 读写共用活动连接，组合操作在外层开启事务。
import { mapRowObject, type DbDocument } from '../../db/documents'; // 映射回收站记录。
import { listAllMetas, listDocumentMetas } from './queries'; // 恢复包含已删除节点，软删除只查有效节点。

/** 按 parentId 建立一次索引，返回根 id 和 nodes 中所有可达后代，已访问集合防止异常环路。 */
function subtree(nodes: DbDocument[], id: string): Set<string> {
  const children = new Map<string, string[]>(); // 父 ID 到直接子项的映射。
  for (const node of nodes) {
    if (!node.parentId) continue; // 无父节点不需要登记。
    const group = children.get(node.parentId) ?? []; // 首个子项创建分组。
    group.push(node.id);
    children.set(node.parentId, group);
  }
  const selected = new Set([id]); // Set 迭代会继续处理本轮新增项，避免递归栈溢出。
  for (const parent of selected) {
    for (const child of children.get(parent) ?? []) selected.add(child); // 每个节点最多入队一次。
  }
  return selected;
}

/**
 * 查询回收站内全部节点（按删除时间倒序排列 M01）
 */
export function listTrashDocuments(): DbDocument[] { // 导出回收站查询函数
  const db = getDb(); // 获取连接
  const rows = db.prepare( // 查询已软删除节点
    'SELECT id, title, icon, sort_order, pinned, is_folder, parent_id, created_at, updated_at, deleted_at FROM documents WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, is_folder DESC',
  ).all() as Array<Record<string, unknown>>; // 读取结果
  return rows.map((row) => mapRowObject({ ...row, content: '' })); // 映射返回
} // 回收站查询结束

/**
 * 原子事务将指定节点及整棵子树软删除移入回收站（M01 / D05）
 * 支持可选钩子用于测试中途异常回滚验证
 */
export function deleteDocument(
  id: string, // 目标节点 ID
  onBeforeDeleteEach?: (targetId: string, index: number) => void, // 可选测试钩子（正常业务不传）
): string[] { // 导出级联软删除函数，返回全部移入回收站的 ID 列表
  return runInTransaction((db) => { // 整棵子树移入回收站放入单个原子事务（D05/M01）
    const all = listDocumentMetas(); // 在事务锁内读取全部未删除节点
    const toDelete = subtree(all, id); // 一次遍历收集正常子树。
    const deletedIds = Array.from(toDelete); // 转为数组执行软删除
    markTrashInTransaction(db, deletedIds, onBeforeDeleteEach); // 单棵子树与批量操作共用回收站写入规则。
    return deletedIds; // 返回所有已移入回收站的节点 ID
  }); // 事务结束
} // 级联软删除函数结束

/** 在现有事务内批量写入回收站时间，无返回值，钩子或 SQL 异常向外抛出以回滚整批。 */
export function markTrashInTransaction(
  db: DatabaseSync, // 已持有写锁的外层事务连接。
  idList: string[], // 已验证且去重的完整节点范围。
  beforeEach?: (id: string, index: number) => void, // 写入前接收目标编号和从零开始的序号，供回滚测试注入异常。
): void {
  const now = Date.now(); // 同一批共用删除时间戳，单位毫秒。
  const statement = db.prepare( // 在本次事务内复用同一预编译语句。
    'UPDATE documents SET deleted_at = ?, pinned = 0 WHERE id = ? AND deleted_at IS NULL', // 保留正文、历史和原始父目录。
  );
  for (const [index, id] of idList.entries()) { // index 为写入顺序，id 为本轮文档或目录编号。
    beforeEach?.(id, index); // 可选测试回调在实际写入前执行。
    statement.run(now, id); // 标记软删除并取消置顶。
  }
}

/**
 * 统计回收站中指定节点及整棵子树受影响的文件夹与文档数量（供 M02 彻底删除前二次确认展示）
 */
export function getTrashSubtreeImpact(id: string): { total: number; folderCount: number; documentCount: number; ids: string[] } { // 导出影响范围统计函数
  const allTrash = listTrashDocuments(); // 读取全部回收站节点
  const target = allTrash.find((d) => d.id === id); // 查找目标节点
  if (!target) return { total: 0, folderCount: 0, documentCount: 0, ids: [] }; // 不存在返回全零

  const selected = subtree(allTrash, id); // 仅统计回收站内后代。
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
    const all = listAllMetas(); // 读取全量节点（含正常与回收站）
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

    assertParent(id, nextParentId); // 兜底选址后仍须排除循环。
    const toRestore = subtree(all.filter((item) => item.deletedAt !== null), id); // 只沿回收站内路径恢复。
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
    const removeVersions = db.prepare('DELETE FROM document_versions WHERE doc_id = ?'); // 仅清理已核对的回收站子树。
    const stmt = db.prepare('DELETE FROM documents WHERE id = ? AND deleted_at IS NOT NULL'); // 仅物理删除回收站内节点
    for (const targetId of impact.ids) { // 逐一物理移除
      removeVersions.run(targetId); // 同一事务内先删除全部历史，后续失败时一起恢复。
      stmt.run(targetId); // 执行物理删除
    } // 循环结束
    return impact.ids; // 返回被永久删除的 ID 列表
  }); // 事务结束
} // 彻底删除函数结束
