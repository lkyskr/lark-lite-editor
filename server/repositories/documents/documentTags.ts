/** 管理标签关联，标签操作不修改文档和历史记录。 */
import { getDb, runInTransaction } from '../../db/connection'; // 与当前资料库共用连接和事务。

/** 一条普通文档与标签的关联。 */
type DocumentTag = {
  documentId: string; // 资料库内稳定的文档编号。
  name: string; // 标签名称，保留原始大小写。
};

/** 无参读取正常文档的标签列表，不读取正文，数据库异常向调用方传播。 */
export function listDocumentTags(): DocumentTag[] {
  return getDb().prepare(` -- 仅查询现有文档的标签元数据。
    SELECT t.document_id AS documentId, t.name -- 返回界面识别关联所需的两个字段。
    FROM document_tags t JOIN documents d ON d.id = t.document_id -- 按文档编号关联。
    WHERE d.deleted_at IS NULL AND d.is_folder = 0 -- 回收站和目录不参与筛选。
    ORDER BY t.name, t.document_id -- 保证重复读取的顺序一致。
  `).all() as DocumentTag[]; // SQL 查询列与接口一一对应。
}

/** 将名称 name 添加至 documentId 或移除，enabled 为目标关联状态；目标不可用返回假，写入错误自动回滚并抛出。 */
export function setDocumentTag(documentId: string, name: string, enabled: boolean): boolean {
  /** 事务回调使用 db 同步校验目标并修改单条关联，返回文档是否存在，异常交给外层事务处理。 */
  return runInTransaction((db) => {
    const target = db.prepare( // 确认文档仍有效，避免修改回收站记录。
      'SELECT 1 FROM documents WHERE id = ? AND deleted_at IS NULL AND is_folder = 0', // 排除目录与软删除文档。
    ).get(documentId); // 绑定稳定编号，避免同名文档串写。
    if (!target) { // 目标可能已由另一个窗口移除。
      return false; // 交给路由映射为未找到。
    }
    if (enabled) { // 添加单个标签，不覆盖其他窗口新增的关联。
      db.prepare('INSERT INTO document_tags(document_id, name) VALUES (?, ?) ON CONFLICT DO NOTHING') // 仅增加不存在的关联。
        .run(documentId, name); // 已有关联视为成功，允许安全重试。
    } else { // 只移除当前文档上的指定标签。
      db.prepare('DELETE FROM document_tags WHERE document_id = ? AND name = ?') // 两个条件共同限定唯一关联。
        .run(documentId, name); // 保留文档、其他标签及同名标签关联的其他文档。
    }
    return true; // 目标存在且已达到请求状态。
  });
}
