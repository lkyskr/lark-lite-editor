/** 处理文档检索、纯文本提取和摘要排序。 */
import { getDb } from '../../db/connection'; // 临时索引随连接释放，不写入用户备份。
import { mapRowObject } from '../../db/documents'; // 按页还原节点信息。

/** 首次检索构建当前连接的临时全文索引，跨进程提交后重新构建。 */
function ensureSearchIndex(): void {
  const db = getDb(); // 使用当前资料库连接。
  const revision = Number(db.prepare('PRAGMA data_version').get()?.data_version); // 仅其他连接提交时变化。
  if (indexed.get(db) === revision) return; // 同一连接的修改由临时触发器维护。
  db.function('search_text', (value) => stripHtmlToPlainText(String(value)).toLowerCase()); // 保留中文短语并去掉 HTML。
  db.function('search_title', (value) => String(value).toLowerCase()); // 对标题不做标签剥离。
  // 用主表 rowid 关联，删除、还原和编辑均在原事务内更新临时索引。
  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS temp.search_index USING fts5(title, body, tokenize='trigram case_sensitive 1');
    DELETE FROM search_index;
    INSERT INTO search_index(rowid,title,body)
      SELECT rowid,search_title(title),search_text(content) FROM documents WHERE deleted_at IS NULL;
    CREATE TEMP TRIGGER IF NOT EXISTS search_insert AFTER INSERT ON main.documents WHEN new.deleted_at IS NULL BEGIN
      INSERT INTO search_index(rowid,title,body) VALUES(new.rowid,search_title(new.title),search_text(new.content));
    END;
    CREATE TEMP TRIGGER IF NOT EXISTS search_delete AFTER DELETE ON main.documents BEGIN
      DELETE FROM search_index WHERE rowid=old.rowid;
    END;
    CREATE TEMP TRIGGER IF NOT EXISTS search_update AFTER UPDATE OF title,content,deleted_at ON main.documents
    WHEN old.title IS NOT new.title OR old.content IS NOT new.content OR old.deleted_at IS NOT new.deleted_at BEGIN
      DELETE FROM search_index WHERE rowid=old.rowid;
      INSERT INTO search_index(rowid,title,body)
        SELECT new.rowid,search_title(new.title),search_text(new.content) WHERE new.deleted_at IS NULL;
    END;
  `);
  indexed.set(db, revision); // 构建成功后标记可用，关闭连接可回收。
}
const indexed = new WeakMap<object, number>(); // 保存每个连接最后一次检查的数据版本。

/**
 * 全文搜索单条命中结果结构（M04）
 */
export interface SearchHit { // 导出全文搜索命中项接口
  id: string; // 命中节点 ID
  title: string; // 节点标题
  icon: string; // 节点图标
  isFolder: boolean; // 是否为文件夹
  parentId: string | null; // 父目录 ID
  updatedAt: number; // 更新时间戳
  matchedInTitle: boolean; // 是否在标题中命中
  matchedInContent: boolean; // 是否在正文中命中
  snippet: string; // 正文命中上下文摘要（纯文本，已剥离 HTML 标签）
} // 搜索命中项接口结束

/**
 * 将 HTML 正文剥离全部标签并还原常见实体，避免全文检索误命中 HTML 标签名或属性（M04）
 */
export function stripHtmlToPlainText(html: string): string { // 导出纯文本提取函数
  return html // 链式清洗 HTML
    .replace(/<[^>]+>/g, ' ') // 移除全部 HTML 标签
    .replace(/&nbsp;/g, ' ') // 还原不换行空格
    .replace(/&amp;/g, '&') // 还原与号
    .replace(/&lt;/g, '<') // 还原小于号
    .replace(/&gt;/g, '>') // 还原大于号
    .replace(/&quot;/g, '"') // 还原双引号
    .replace(/&#39;/g, "'") // 还原单引号
    .replace(/\s+/g, ' ') // 合并多余空白
    .trim(); // 去除首尾空格
} // 纯文本提取函数结束

/**
 * 在未删除节点中执行标题与正文全文检索（支持中文短语、命中摘要，排除 HTML 标签与回收站 M04）
 */
export function searchDocuments(rawQuery: string, offset = 0, limit = -1, scope = 'all', documentsOnly = false): SearchHit[] { // 导出全文检索函数
  const query = rawQuery.trim(); // 去除首尾空白
  if (!query) return []; // 空关键词返回空数组
  const lowerQuery = query.toLowerCase(); // 统一小写用于大小写不敏感匹配

  ensureSearchIndex(); // 首次查询创建索引。
  const db = getDb(); // 查询与临时索引必须使用同一连接。
  const long = Array.from(lowerQuery).length >= 3; // 三元索引不支持一、二字关键词。
  const filters = []; // 仅由固定片段组成，用户输入全部参数绑定。
  if (long) filters.push('search_index MATCH $phrase'); // 长词用引号限定为字面短语。
  if (scope === 'title') filters.push('instr(s.title,$word)>0'); // 在分页前应用搜索范围。
  else if (scope === 'content') filters.push('instr(s.body,$word)>0');
  else if (!long) filters.push('(instr(s.title,$word)>0 OR instr(s.body,$word)>0)'); // 短词扫描已去标签文本。
  if (documentsOnly) filters.push('d.is_folder=0'); // 全局弹窗只展示可打开文档。
  const sql = 'SELECT d.* FROM temp.search_index s JOIN documents d ON d.rowid=s.rowid WHERE d.deleted_at IS NULL AND '
    + filters.join(' AND ') + ' ORDER BY (instr(s.title,$word)>0) DESC,d.updated_at DESC,d.id LIMIT $limit OFFSET $offset'; // 同时间按 ID 稳定分页。
  const params = { $word: lowerQuery, $limit: limit, $offset: offset }; // offset 为已展示条数，内部调用默认 -1 表示不限量。
  const activeDocs = db.prepare(sql).all(long ? { ...params, $phrase: '"' + lowerQuery.replaceAll('"', '""') + '"' } : params).map(mapRowObject); // 只为本页提取摘要。
  const hits: SearchHit[] = []; // 收集命中列表

  for (const doc of activeDocs) { // 遍历全部未删除节点
    const titleMatched = doc.title.toLowerCase().includes(lowerQuery); // 检测标题是否命中
    const plainText = doc.isFolder ? '' : stripHtmlToPlainText(doc.content); // 提取纯文本正文（排除 HTML 标签）
    const lowerText = plainText.toLowerCase(); // 转小写检索
    const contentIdx = doc.isFolder ? -1 : lowerText.indexOf(lowerQuery); // 查找中文/英文短语首次命中位置
    const contentMatched = contentIdx >= 0; // 判断正文是否命中

    if (!titleMatched && !contentMatched) continue; // 标题和正文均未命中则跳过

    let snippet = ''; // 生成正文命中上下文摘要
    if (contentMatched) { // 正文命中时截取关键词前后文
      const start = Math.max(0, contentIdx - 32); // 前置上下文起点
      const end = Math.min(plainText.length, contentIdx + query.length + 48); // 后置上下文终点
      const prefix = start > 0 ? '...' : ''; // 头部省略号
      const suffix = end < plainText.length ? '...' : ''; // 尾部省略号
      snippet = `${prefix}${plainText.slice(start, end)}${suffix}`; // 拼接命中摘要
    } else if (!doc.isFolder && plainText.length > 0) { // 仅标题命中时展示正文开头摘要
      snippet = plainText.length > 72 ? `${plainText.slice(0, 72)}...` : plainText; // 截断开头摘要
    } // 摘要分支结束

    hits.push({ // 推入命中项
      id: doc.id, // 节点 ID
      title: doc.title, // 标题
      icon: doc.icon, // 图标
      isFolder: doc.isFolder, // 文件夹标记
      parentId: doc.parentId, // 父目录 ID
      updatedAt: doc.updatedAt, // 更新时间
      matchedInTitle: titleMatched, // 标题命中标记
      matchedInContent: contentMatched, // 正文命中标记
      snippet, // 命中摘要
    }); // 推入结束
  } // 遍历结束

  hits.sort((a, b) => { // 排序：标题命中优先 -> 最近更新优先
    if (a.matchedInTitle !== b.matchedInTitle) return a.matchedInTitle ? -1 : 1; // 标题命中排前面
    return b.updatedAt - a.updatedAt; // 同级按最近更新倒序
  }); // 排序结束

  return hits; // 返回排序后的检索结果
} // 全文检索函数结束
