/** 校验合并目录并执行旧文档迁移。 */
import type { DbDocument } from '../db/documents'; // 约束已通过字段校验的文档。
import { listDocumentMetas, listDocuments } from '../repositories/queries'; // 先检查目录，成功后刷新完整列表。
import { listTrashDocuments } from '../repositories/trash'; // 已删除节点仍占用主键。
import { importDocumentsBatch } from '../repositories/documents'; // 批量写入由仓库统一提交或回滚。

/** incoming 按文档 ID 索引，允许父目录在子项之后出现。返回关系错误或空串。 */
function validateTree(incoming: Map<string, DbDocument>): string {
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

/** items 已通过请求字段校验。目录无效时返回错误，成功时返回新增数量和最新文档列表。 */
export function migrateDocuments(items: DbDocument[]) {
  const incoming = new Map(items.map((item) => [item.id, item] as const)); // 建立批次索引以便回溯祖先。
  const error = validateTree(incoming); // 现有节点优先，与仓库跳过重复 ID 的策略一致。
  if (error) return { error }; // 关系校验失败时保持数据库不变。
  const importedCount = importDocumentsBatch(items); // 插入成功后再读取完整列表。
  return { importedCount, docs: listDocuments() }; // 兼容原迁移客户端。
}
