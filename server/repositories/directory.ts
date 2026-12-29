/** 集中处理目录防环和同级排序。 */
import { runInTransaction } from '../db/connection'; // 保证移动与排序一起提交。
import type { DbDocument } from '../db/documents'; // 约束新目录列表的返回类型。
import { listDocuments, listDocumentMetas } from './queries'; // 分别用于防环与返回排序结果。

/**
 * 检查 targetParentId 是否是 nodeId 自身或其子孙节点（防止目录移动成环）
 */
export function isDescendantOrSelf(nodeId: string, targetParentId: string | null): boolean { // 定义防环检测函数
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
    if (targetParentId !== null) { // 校验目标父目录合法且不成环
      if (isDescendantOrSelf(params.id, targetParentId)) { // 防循环嵌套
        throw new Error('不能将文件夹移动到自身或其子文件夹下'); // 拒绝非法移动
      } // 防环结束
      const parentRow = db.prepare( // 确认目标父目录是未删除的文件夹
        'SELECT id, is_folder FROM documents WHERE id = ? AND deleted_at IS NULL',
      ).get(targetParentId) as Record<string, unknown> | undefined; // 查询目标父目录
      if (!parentRow || Number(parentRow.is_folder ?? 0) !== 1) { // 非文件夹拦截
        throw new Error('目标目录不存在或不是文件夹'); // 抛出异常
      } // 校验结束
    } // 目标父目录校验结束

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
