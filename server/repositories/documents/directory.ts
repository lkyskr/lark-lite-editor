/** 集中处理目录防环和同级排序。 */
import { runInTransaction } from '../../db/connection'; // 保证移动与排序一起提交。
import type { DbDocument } from '../../db/documents'; // 约束新目录列表的返回类型。
import { listDocumentMetas } from './queries'; // 分别用于防环与返回排序结果。

/** 检查节点 id 挂入 parentId 后的祖先链。nodes 可传入合并后的导入目录，checked 缓存本批已验证路径。 */
export function assertParent(
  id: string, // 当前节点，不能出现在祖先链。
  parentId: string | null, // null 表示根目录。
  nodes?: Map<string, DbDocument>, // 批量迁移时包含尚未落盘的节点。
  checked = new Set<string>(), // 已验证到根目录的祖先，仅在同一批次复用。
): void {
  if (parentId === null) return; // 根目录无需查询。
  const tree = nodes ?? new Map(listDocumentMetas().map((node) => [node.id, node])); // 排除回收站并省略正文。
  const seen = new Set([id]); // 防止新循环和存量坏数据导致无限回溯。
  let cursor: string | null = parentId; // 逐级走到根目录。
  while (cursor !== null) {
    if (seen.has(cursor)) throw new Error('不能将文件夹移动到自身或其子文件夹下（循环引用）');
    const parent: DbDocument | undefined = tree.get(cursor); // 即使已验证路径也要核对直接父节点类型。
    if (!parent?.isFolder) throw new Error('父目录不存在或目标不是文件夹');
    if (checked.has(cursor)) break; // 当前批次已核验该路径。
    seen.add(cursor);
    cursor = parent.parentId; // 继续检查上一层。
  }
  for (const key of seen) checked.add(key); // 只有无异常时才缓存结果。
}

/**
 * 原子事务执行同级手动排序或跨目录精确插入落点（M06）
 * 支持 before（锚点前）、after（锚点后）与 inside（移入目标目录顶部）
 */
export function reorderDocument(params: {
  id: string; // 被拖拽移动的节点 ID
  targetParentId: string | null; // 目标父目录 ID（null 表示根目录）
  anchorId?: string | null; // 参考同级锚点节点 ID（before/after 时有效）
  position?: 'before' | 'after' | 'inside'; // 插入落点类型
}): DbDocument[] { // 导出重排函数，返回最新目录元数据列表
  return runInTransaction((db) => { // 放入单个原子事务保证重排一致性
    const movingRow = db.prepare( // 校验待移动节点存在且未删除
      'SELECT id, parent_id FROM documents WHERE id = ? AND deleted_at IS NULL',
    ).get(params.id) as Record<string, unknown> | undefined; // 执行查询
    if (!movingRow) throw new Error('待移动节点不存在或已在回收站'); // 拦截不存在节点

    const targetParentId = params.targetParentId ?? null; // 规范目标父目录
    assertParent(params.id, targetParentId); // 拖拽沿用统一规则。

    db.prepare('UPDATE documents SET parent_id = ? WHERE id = ?').run(targetParentId, params.id); // 先更新父目录归属

    const siblingRows = targetParentId === null // 按当前排序读取目标目录下除自身外的全部同级节点
      ? (db.prepare(
          'SELECT id FROM documents WHERE deleted_at IS NULL AND parent_id IS NULL AND id != ? ORDER BY pinned DESC, CASE WHEN sort_order IS NULL THEN 1 ELSE 0 END ASC, sort_order ASC, is_folder DESC, updated_at DESC',
        ).all(params.id) as Array<Record<string, unknown>>)
      : (db.prepare(
          'SELECT id FROM documents WHERE deleted_at IS NULL AND parent_id = ? AND id != ? ORDER BY pinned DESC, CASE WHEN sort_order IS NULL THEN 1 ELSE 0 END ASC, sort_order ASC, is_folder DESC, updated_at DESC',
        ).all(targetParentId, params.id) as Array<Record<string, unknown>>);

    const siblingIds = siblingRows.map((r) => String(r.id ?? '')); // 提取有序同级 ID 列表
    const pos = params.position ?? 'inside'; // 默认移入顶部
    let insertIdx = 0; // 默认插在最前
    if ((pos === 'before' || pos === 'after') && params.anchorId) { // 按锚点计算精确插入下标
      const anchorIdx = siblingIds.indexOf(params.anchorId); // 查找锚点位置
      if (anchorIdx >= 0) { // 命中锚点
        insertIdx = pos === 'before' ? anchorIdx : anchorIdx + 1; // 前插或后插
      } // 命中结束
    } // 落点计算结束

    siblingIds.splice(insertIdx, 0, params.id); // 插入被移动节点

    const updateOrderStmt = db.prepare('UPDATE documents SET sort_order = ? WHERE id = ?'); // 预编译顺序更新语句
    siblingIds.forEach((sid, idx) => { // 为该目录下全部同级写入连续整数排序权重
      updateOrderStmt.run(idx, sid); // 持久化顺序
    }); // 批量更新结束

    return listDocumentMetas(); // 返回最新有序目录元数据
  }); // 事务结束
} // 重排函数结束
