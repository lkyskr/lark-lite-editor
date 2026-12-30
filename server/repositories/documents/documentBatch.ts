/** 批量移动与回收共用一次目录快照，校验完成后才允许写入。 */
import { runInTransaction } from '../../db/connection'; // 保证整批要么全部提交，要么全部回滚。
import { listDocumentMetas } from './queries'; // 只查正常目录元数据，不加载全部正文。
import { assertParent } from './directory'; // 复用已有祖先链校验。
import { markTrashInTransaction } from './trash'; // 复用单文档的软删除规则。

/** 仅携带可对用户展示的固定业务提示，不包含数据库原始错误。 */
export class DocumentBatchError extends Error {}

/** 执行一次批量变更，返回实际写入的编号，目录失效或存储异常会抛错并回滚。 */
export function applyDocumentBatch(
  idList: string[], // 用户预览的完整范围，包含已选父目录的全部有效后代。
  operation: 'move' | 'trash', // 移动仅写入最外层节点，回收覆盖全部后代。
  parentId: string | null, // 目标目录编号，移动至根目录或回收时为 null。
): string[] {
  /** 事务回调使用 db 校验范围并修改目录，返回变更编号，出错交由外层回滚。 */
  return runInTransaction((db) => {
    const selected = new Set(idList); // 去重重复请求项，防止一个节点被写入多次。
    const nodeList = listDocumentMetas(); // 在写锁内重新读取，避免预览与执行之间目录发生变化。
    /** node 是单个有效节点，返回编号和节点组成的索引项。 */
    const index = new Map(nodeList.map((node) => {
      return [node.id, node] as const; // 以稳定编号识别同名文档。
    }));
    const rootList: string[] = []; // 只收集父目录未被选中的节点。
    for (const id of selected) { // id 为本批次确认范围内的节点编号。
      const node = index.get(id); // 回收站和已删除文档不会出现在有效索引中。
      if (!node) { // 范围内节点不再存在，禁止静默部分执行。
        throw new DocumentBatchError('目录已变化，请刷新后重新选择'); // 终止整批。
      }
      if (node.parentId === null || !selected.has(node.parentId)) { // 后代跟随父目录移动，保留原有层级。
        rootList.push(id); // 仅记录最外层节点。
      }
    }
    for (const node of nodeList) { // node 为当前库中的有效目录或文档。
      if (node.parentId && selected.has(node.parentId) && !selected.has(node.id)) { // 出现预览外的后代。
        throw new DocumentBatchError('所选目录内容已变化，请刷新后重新选择'); // 不允许处理未经确认的新文档。
      }
    }
    if (!rootList.length) { // 防止空操作或异常循环目录。
      throw new DocumentBatchError('请选择有效文档或文件夹'); // 不执行写入。
    }
    if (operation === 'trash') { // 移入回收站时必须覆盖全部后代。
      const affectedList = Array.from(selected); // 将去重结果作为登记保存队列的依据。
      markTrashInTransaction(db, affectedList); // 不嵌套事务，复用原有回收站规则。
      return affectedList; // 工作区使用该范围清理已删除文档的缓存。
    }
    if (parentId !== null && (selected.has(parentId) || !index.get(parentId)?.isFolder)) { // 完整选择范围已包含所有后代。
      throw new DocumentBatchError('请选择范围之外的有效目标目录'); // 阻止自身、后代和普通文档成为目标。
    }
    assertParent(rootList[0], parentId, index); // 所有节点共享目标，校验目标到根的祖先链无异常。
    const move = db.prepare( // 只更新归属与原目录的手动排序，不覆盖编辑中的正文和版本。
      'UPDATE documents SET parent_id = ?, sort_order = NULL WHERE id = ?', // 跨目录后按目标目录默认顺序排列。
    );
    const movedList: string[] = []; // 已在目标目录中的节点不改变原有顺序。
    for (const id of rootList) { // id 为本次需要检查的独立根节点。
      if (index.get(id)?.parentId !== parentId) { // 跳过同目录操作。
        move.run(parentId, id); // 子孙仍引用原父编号，无需逐个改写。
        movedList.push(id); // 客户端只更新实际移动的节点。
      }
    }
    return movedList; // 空数组表示所有节点已位于目标目录。
  });
}
