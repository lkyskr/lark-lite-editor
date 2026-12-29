import { assertParent } from './directory'; // 统一检查恢复目标的祖先链。
/** 管理子树软删除、恢复、删除影响统计及永久删除。 */
import { getDb, runInTransaction } from '../db/connection'; // 读写共用活动连接，组合操作在外层开启事务。
import { mapRowObject, type DbDocument } from '../db/documents'; // 映射回收站记录。
import { listAllRawDocuments, listDocuments } from './queries'; // 恢复包含已删除节点，软删除只查有效节点。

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

    assertParent(id, nextParentId); // 兜底选址后仍须排除循环。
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
    const removeVersions = db.prepare('DELETE FROM document_versions WHERE doc_id = ?'); // 仅清理已核对的回收站子树。
    const stmt = db.prepare('DELETE FROM documents WHERE id = ? AND deleted_at IS NOT NULL'); // 仅物理删除回收站内节点
    for (const targetId of impact.ids) { // 逐一物理移除
      removeVersions.run(targetId); // 同一事务内先删除全部历史，后续失败时一起恢复。
      stmt.run(targetId); // 执行物理删除
    } // 循环结束
    return impact.ids; // 返回被永久删除的 ID 列表
  }); // 事务结束
} // 彻底删除函数结束
