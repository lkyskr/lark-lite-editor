import { assertParent } from '../../repositories/documents/directory'; // 按合并后的树执行共享规则。
/** 校验合并目录并执行旧文档迁移。 */
import type { DbDocument } from '../../db/documents'; // 约束已通过字段校验的文档。
import { listDocumentMetas, listDocuments } from '../../repositories/documents/queries'; // 先检查目录，成功后刷新完整列表。
import { listTrashDocuments } from '../../repositories/documents/trash'; // 已删除节点仍占用主键。
import { importDocumentsBatch } from '../../repositories/documents/documents'; // 批量写入由仓库统一提交或回滚。

/** incoming 按文档 ID 索引，允许父目录在子项之后出现。返回关系错误或空串。 */
function validateTree(incoming: Map<string, DbDocument>): string {
  const nodes = new Map(incoming); // 构造实际插入后可见的目录树。
  for (const saved of listDocumentMetas()) nodes.set(saved.id, saved); // saved 为现有节点，重复导入不会覆盖它。
  for (const removed of listTrashDocuments()) { // removed 为已占用主键的回收站节点。
    if (incoming.has(removed.id)) return '导入 ID 与回收站记录冲突，请先核对回收站'; // 防止导入成功但节点不可见。
  }
  const checked = new Set<string>(); // 缓存已到达根目录的路径，深层目录无需重复遍历。
  for (const id of incoming.keys()) { // id 为本批次待检查的路径起点。
    const node = nodes.get(id); // 以合并后的实际记录为准。
    try {
      if (node) assertParent(id, node.parentId, nodes, checked); // 同批节点顺序不影响校验。
    } catch (error) {
      return error instanceof Error ? error.message : '导入目录关系无效'; // 返回原有 400 响应格式。
    }
  }
  return ''; // 所有节点通过，允许进入原有事务。
}

/** items 已通过请求字段校验。目录无效时返回错误，成功时返回新增数量和最新文档列表。 */
export function migrateDocuments(items: DbDocument[]) {
  const incoming = new Map(items.map((item) => [item.id, item] as const)); // 建立批次索引以便回溯祖先。
  const error = validateTree(incoming); // 现有节点优先，与仓库跳过重复 ID 的策略一致。
  if (error) return { error }; // 关系校验失败时保持数据库不变。
  const importedCount = importDocumentsBatch(items); // 插入成功后再读取完整列表。
  return { importedCount, docs: listDocuments() }; // 兼容原迁移客户端。
}
