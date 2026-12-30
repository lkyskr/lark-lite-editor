/** 维护快照生成、合并、读取和还原，写入助手沿用调用方的事务。 */
import type { DatabaseSync } from 'node:sqlite'; // 标识调用方传入的同步连接。
import { getDb, runInTransaction } from '../../db/connection'; // 读写共用活动连接，组合操作在外层开启事务。
import type { DbDocument, DbDocumentVersion } from '../../db/documents'; // 约束正文与版本的返回结构。
import { getDocumentById } from './queries'; // 还原前读取当前文档。

/**
 * 生成历史版本唯一 ID
 */
function generateVersionId(): string { // 定义版本 ID 生成函数
  const ts = Date.now().toString(36); // 毫秒时间戳转 36 进制
  const rand = Math.random().toString(36).slice(2, 8); // 6 位随机字符
  return `ver_${ts}_${rand}`; // 拼接版本唯一 ID
} // 生成版本 ID 结束

/**
 * 将数据库行映射为标准驼峰 DbDocumentVersion（M03）
 */
function mapVersionRow(row: Record<string, unknown>): DbDocumentVersion { // 定义版本行映射函数
  const rawKind = String(row.kind ?? 'auto'); // 读取类型字符串
  const kind: DbDocumentVersion['kind'] = // 规范化枚举类型
    rawKind === 'create' || rawKind === 'manual' || rawKind === 'pre-restore' ? rawKind : 'auto'; // 默认 auto
  return { // 返回标准化版本对象
    id: String(row.id ?? ''), // 版本 ID
    docId: String(row.doc_id ?? ''), // 所属文档 ID
    title: String(row.title ?? '无标题文档'), // 标题
    icon: String(row.icon ?? '📄'), // 图标
    content: String(row.content ?? '<p></p>'), // 正文 HTML
    versionName: row.version_name ? String(row.version_name) : null, // 手动命名
    summary: String(row.summary ?? ''), // 变更摘要
    kind, // 快照类型
    createdAt: Number(row.created_at ?? Date.now()), // 创建时间
  }; // 返回结束
} // 映射函数结束

/**
 * 内部辅助：直接向 document_versions 写入一条快照记录（M03）
 */
export function insertVersionRecord(
  db: DatabaseSync, // 当前数据库连接
  params: {
    docId: string; // 文档 ID
    title: string; // 标题
    icon: string; // 图标
    content: string; // 正文
    versionName?: string | null; // 命名版本名
    summary: string; // 变更说明
    kind: DbDocumentVersion['kind']; // 类型
    createdAt?: number; // 创建时间
  },
): DbDocumentVersion { // 定义内部插入快照函数
  const latestRow = db.prepare( // 查询该文档最新一条快照时间以保证严格递增
    'SELECT created_at FROM document_versions WHERE doc_id = ? ORDER BY created_at DESC LIMIT 1',
  ).get(params.docId) as Record<string, unknown> | undefined; // 查询最新时间
  const lastTs = Number(latestRow?.created_at ?? 0); // 上一条时间戳
  const createdAt = Math.max(params.createdAt ?? Date.now(), lastTs + 1); // 保证时间戳严格递增便于排序
  const version: DbDocumentVersion = { // 组装版本对象
    id: generateVersionId(), // 生成唯一 ID
    docId: params.docId, // 文档 ID
    title: params.title, // 标题
    icon: params.icon, // 图标
    content: params.content, // 正文
    versionName: params.versionName ?? null, // 命名
    summary: params.summary, // 摘要
    kind: params.kind, // 类型
    createdAt, // 时间戳
  }; // 组装结束
  db.prepare( // 执行插入
    'INSERT INTO document_versions (id, doc_id, title, icon, content, version_name, summary, kind, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    version.id, // ID
    version.docId, // 文档 ID
    version.title, // 标题
    version.icon, // 图标
    version.content, // 正文
    version.versionName, // 命名
    version.summary, // 摘要
    version.kind, // 类型
    version.createdAt, // 创建时间
  ); // 插入结束
  const keep = Number(process.env.LARK_AUTO_VERSION_KEEP ?? 0); // 每篇保留的自动快照数，零或无效值默认不清理。
  if (version.kind === 'auto' && Number.isSafeInteger(keep) && keep > 0) {
    // 仅在新增自动快照时按时间裁剪同篇旧自动版本，保留创建、手动与还原保护记录。
    db.prepare("DELETE FROM document_versions WHERE id IN (SELECT id FROM document_versions WHERE doc_id = ? AND kind = 'auto' AND version_name IS NULL ORDER BY created_at DESC LIMIT -1 OFFSET ?)").run(version.docId, keep);
  }
  return version; // 返回新建快照
} // 内部插入快照结束

/**
 * 在文档更新后按节流规则自动记录历史快照（M03）
 * - 标题重命名时独立记录“文档命名为 xxx”
 * - 正文变更时若距上次自动快照超过 30 秒或改动较大则新增记录，否则合并刷新最近一条自动快照
 */
export function recordAutoVersionOnUpdate(db: DatabaseSync, prevDoc: DbDocument, nextDoc: DbDocument): void { // 定义自动快照记录函数
  if (nextDoc.isFolder) return; // 文件夹不记录历史版本
  const titleChanged = prevDoc.title !== nextDoc.title; // 判断标题变化
  const contentChanged = prevDoc.content !== nextDoc.content; // 判断正文变化
  const iconChanged = prevDoc.icon !== nextDoc.icon; // 判断图标变化
  if (!titleChanged && !contentChanged && !iconChanged) return; // 无实质内容变化跳过

  const latestRow = db.prepare( // 读取最新一条快照
    'SELECT id, doc_id, title, icon, content, version_name, summary, kind, created_at FROM document_versions WHERE doc_id = ? ORDER BY created_at DESC LIMIT 1',
  ).get(nextDoc.id) as Record<string, unknown> | undefined; // 查询结束

  // 若旧文档尚无任何历史记录，先补写一条修改前的初始基线快照以便对比
  if (!latestRow) { // 历史为空时补写基线
    insertVersionRecord(db, { // 写入修改前基线
      docId: prevDoc.id, // 文档 ID
      title: prevDoc.title, // 旧标题
      icon: prevDoc.icon, // 旧图标
      content: prevDoc.content, // 旧正文
      summary: '创建了文档', // 基线摘要
      kind: 'create', // 创建基线类型
      createdAt: prevDoc.createdAt, // 使用文档原创建时间
    }); // 基线写入结束
  } // 补写基线结束

  if (titleChanged) { // 标题修改单独生成一条带明确命名的历史记录
    insertVersionRecord(db, { // 插入重命名记录
      docId: nextDoc.id, // 文档 ID
      title: nextDoc.title, // 新标题
      icon: nextDoc.icon, // 图标
      content: nextDoc.content, // 正文
      summary: `文档命名为 ${nextDoc.title || '无标题文档'}`, // 飞书同款摘要文案
      kind: 'auto', // 自动快照
    }); // 插入结束
    return; // 结束
  } // 标题变化分支结束

  const latest = latestRow ? mapVersionRow(latestRow) : null; // 映射最新记录
  const now = Date.now(); // 当前时间
  const contentDelta = Math.abs(nextDoc.content.length - (latest?.content.length ?? 0)); // 计算正文长度变化量
  const canMergeIntoLatest = // 30 秒内连续小幅打字合并刷新最近一条自动快照，避免刷屏
    latest !== null && // 存在最近记录
    latest.kind === 'auto' && // 仅合并普通自动快照（不覆盖手动命名或创建基线）
    !latest.summary.startsWith('文档命名为') && // 不合并重命名记录
    now - latest.createdAt < 30_000 && // 30 秒节流窗口内
    contentDelta < 80; // 单次改动较小

  if (canMergeIntoLatest && latest) { // 合并更新最近自动快照
    db.prepare('UPDATE document_versions SET title = ?, icon = ?, content = ?, created_at = ? WHERE id = ?').run(
      nextDoc.title, // 最新标题
      nextDoc.icon, // 最新图标
      nextDoc.content, // 最新正文
      Math.max(now, latest.createdAt + 1), // 刷新时间
      latest.id, // 目标版本 ID
    ); // 更新结束
  } else { // 超出窗口或大幅改动时新增一条自动快照
    insertVersionRecord(db, { // 新增自动快照
      docId: nextDoc.id, // 文档 ID
      title: nextDoc.title, // 标题
      icon: nextDoc.icon, // 图标
      content: nextDoc.content, // 正文
      summary: iconChanged && !contentChanged ? '更新了文档图标' : '更新了文档内容', // 摘要文案
      kind: 'auto', // 自动快照
    }); // 插入结束
  } // 合并分支结束
} // 自动快照记录结束

/**
 * 查询指定文档的全部历史版本（按时间倒序，最新在前 M03）
 */
export function listDocumentVersions(docId: string): DbDocumentVersion[] { // 导出查询历史版本列表函数
  const db = getDb(); // 获取连接
  const doc = getDocumentById(docId); // 仅允许正常文档查看历史。
  if (!doc || doc.isFolder) return []; // 禁止通过旧 ID 读取孤立快照。
  const rows = db.prepare( // 查询全部历史记录
    'SELECT id, doc_id, title, icon, content, version_name, summary, kind, created_at FROM document_versions WHERE doc_id = ? ORDER BY created_at DESC',
  ).all(docId) as Array<Record<string, unknown>>; // 执行查询

  // 若存量文档尚未产生任何历史记录，自动为其补建一条初始基线快照
  if (rows.length === 0 && doc && !doc.isFolder) { // 存量旧文档兜底
    const seeded = insertVersionRecord(db, { // 写入初始记录
      docId: doc.id, // 文档 ID
      title: doc.title, // 标题
      icon: doc.icon, // 图标
      content: doc.content, // 正文
      summary: '创建了文档', // 初始摘要
      kind: 'create', // 创建基线
      createdAt: doc.createdAt, // 原创建时间
    }); // 写入结束
    return [seeded]; // 返回单条初始记录
  } // 兜底结束

  return rows.map(mapVersionRow); // 映射并返回倒序列表
} // 查询历史版本列表结束

/**
 * 手动另存为命名版本快照（M03）
 */
export function createManualVersion(docId: string, versionName: string): DbDocumentVersion { // 导出手动命名版本函数
  const db = getDb(); // 获取连接
  const doc = getDocumentById(docId); // 查找当前文档
  if (!doc || doc.isFolder) { // 校验存在且为普通文档
    throw new Error('仅支持为未删除的文档创建手动版本'); // 抛出错误
  } // 校验结束
  const trimmedName = versionName.trim() || `手动版本 ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`; // 兜底默认名称
  return insertVersionRecord(db, { // 写入命名版本
    docId: doc.id, // 文档 ID
    title: doc.title, // 标题
    icon: doc.icon, // 图标
    content: doc.content, // 正文
    versionName: trimmedName, // 命名版本名
    summary: `另存为版本：${trimmedName}`, // 摘要说明
    kind: 'manual', // 手动命名类型
  }); // 返回新建版本
} // 手动命名版本结束

/**
 * 原子事务还原指定历史版本：恢复前自动保留当前版本快照，避免二次误操作（M03）
 */
export function restoreDocumentVersion(
  docId: string, // 目标文档 ID
  versionId: string, // 目标历史版本 ID
): { doc: DbDocument; preRestoreVersion: DbDocumentVersion; versions: DbDocumentVersion[] } { // 导出版本还原函数
  return runInTransaction((db) => { // 整个还原过程纳入单个原子事务
    const current = getDocumentById(docId); // 读取当前文档
    if (!current || current.isFolder) { // 校验文档存在
      throw new Error('文档不存在或已被删除'); // 抛出异常
    } // 校验结束

    const targetRow = db.prepare( // 查询待还原的目标历史快照
      'SELECT id, doc_id, title, icon, content, version_name, summary, kind, created_at FROM document_versions WHERE id = ? AND doc_id = ?',
    ).get(versionId, docId) as Record<string, unknown> | undefined; // 查询结束
    if (!targetRow) { // 校验版本存在
      throw new Error('未找到指定的历史版本记录'); // 抛出异常
    } // 校验结束
    const target = mapVersionRow(targetRow); // 映射目标快照

    // 第一步：恢复前强制保留当前版本快照，防止二次误操作（M03 验收核心）
    const preRestoreVersion = insertVersionRecord(db, { // 写入恢复前当前版本备份
      docId: current.id, // 文档 ID
      title: current.title, // 当前标题
      icon: current.icon, // 当前图标
      content: current.content, // 当前正文
      summary: '还原历史记录前自动保存', // 明确标注保护快照
      kind: 'pre-restore', // 恢复前保护类型
    }); // 保护快照写入结束

    // 第二步：将目标历史版本内容写回主文档表
    const nextUpdatedAt = Math.max(Date.now(), current.updatedAt + 1); // 严格递增更新时间
    db.prepare('UPDATE documents SET title = ?, icon = ?, content = ?, updated_at = ? WHERE id = ?').run(
      target.title, // 恢复标题
      target.icon, // 恢复图标
      target.content, // 恢复正文
      nextUpdatedAt, // 新更新时间
      docId, // 文档 ID
    ); // 主表更新结束

    // 第三步：记录一条还原后的最新状态快照，让时间轴顶部反映当前最新内容
    insertVersionRecord(db, { // 写入还原结果快照
      docId: current.id, // 文档 ID
      title: target.title, // 还原后标题
      icon: target.icon, // 还原后图标
      content: target.content, // 还原后正文
      summary: target.versionName ? `还原自版本：${target.versionName}` : '还原自更早的历史记录', // 还原说明
      kind: 'auto', // 自动记录
    }); // 还原结果快照结束

    const updatedDoc: DbDocument = { // 构造更新后的文档对象
      ...current, // 保留其他字段
      title: target.title, // 最新标题
      icon: target.icon, // 最新图标
      content: target.content, // 最新正文
      updatedAt: nextUpdatedAt, // 最新时间戳
    }; // 对象结束

    return { doc: updatedDoc, preRestoreVersion, versions: listDocumentVersions(docId) }; // 返回还原结果与最新时间轴
  }); // 事务结束
} // 版本还原函数结束

/** 读取 docId 在 before 毫秒之前的版本摘要。每页 30 条，多取一条判断后续页。 */
export function historyPage(docId: string, before = Number.MAX_SAFE_INTEGER) {
  const db = getDb(); // 与写入共用同一库。
  const rows = db.prepare(`
    SELECT id, doc_id, title, icon, version_name, summary, kind, created_at
    FROM document_versions WHERE doc_id = ? AND created_at < ?
    AND EXISTS (SELECT 1 FROM documents WHERE id = ? AND deleted_at IS NULL AND is_folder = 0)
    ORDER BY created_at DESC LIMIT 31
  `).all(docId, before, docId); // 使用单篇严格递增的版本时间戳作为游标。
  if (!rows.length && before === Number.MAX_SAFE_INTEGER) {
    return readSeed(docId); // 空库补建基线，已删除文档返回空列表。
  }
  const versions = rows.slice(0, 30).map((row) => {
    const { content: _content, ...summary } = mapVersionRow(row); // 避免把占位正文当成真实内容。
    return summary;
  });
  return { versions, hasMore: rows.length > 30 }; // 告知界面是否继续翻页。
}

/** 读取 docId 的首次基线摘要，返回无后续页的列表。 */
function readSeed(docId: string) {
  const versions = listDocumentVersions(docId).map(({ content: _content, ...metadata }) => metadata); // 此分支只有初始记录。
  return { versions, hasMore: false };
}

/** 按文档和版本双重定位，compare 为真时附上紧邻旧版供跨页比较。未找到时返回 null。 */
export function historyDetail(docId: string, versionId: string, compare: boolean) {
  const db = getDb(); // 排除已删除文档，避免跨文档访问。
  const row = db.prepare('SELECT * FROM document_versions WHERE doc_id=? AND id=? AND EXISTS (SELECT 1 FROM documents WHERE id=? AND deleted_at IS NULL)').get(docId, versionId, docId);
  if (!row) return null; // 版本可能已经被保留策略清理。
  const version = mapVersionRow(row); // 当前选中版本的完整内容。
  const previous = compare ? db.prepare('SELECT * FROM document_versions WHERE doc_id=? AND created_at<? ORDER BY created_at DESC LIMIT 1').get(docId, version.createdAt) : null; // 关闭对比时省略第二篇正文。
  return { version, previous: previous ? mapVersionRow(previous) : null };
}
