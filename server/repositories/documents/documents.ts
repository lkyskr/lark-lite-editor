/** 负责创建、乐观锁更新和批量迁移，普通文档写入与历史保持原子性。 */
import { runInTransaction } from '../../db/connection'; // 统一管理文档写事务。
import { DocumentConflictError, generateId, mapRowObject, type DbDocument } from '../../db/documents'; // 复用节点模型和冲突类型。
import { assertParent, assertValidFolderName } from './directory'; // 移动时复用目录防环与文件夹名称校验。
import { insertVersionRecord, recordAutoVersionOnUpdate } from './history'; // 用当前事务写入快照。

/**
 * 新建一个文件夹或文档节点并直连写入 SQLite（文档自动记录初始历史快照 M03）
 */
export function createDocument(
  input?: Partial<Pick<DbDocument, 'id' | 'title' | 'icon' | 'content' | 'pinned' | 'isFolder' | 'parentId'>>, // 可选初始字段
): DbDocument { // 导出新建节点函数
  return runInTransaction((db) => { // 在同一写锁下完成文档与快照写入，任一步失败均回滚。
    const now = Date.now(); // 当前时间戳
    const isFolder = Boolean(input?.isFolder); // 判断是否新建目录文件夹
    const targetParentId = input?.parentId ?? null; // 目标父目录 ID
    const nodeId = input?.id || generateId(isFolder); // 使用最终 ID 检查自引用。
    assertParent(nodeId, targetParentId); // 校验失败时禁止插入。
    const minOrderRow = targetParentId === null // 若同级已启用手动排序，新节点排在最上方（min - 1）
      ? (db.prepare('SELECT MIN(sort_order) AS min_order FROM documents WHERE deleted_at IS NULL AND parent_id IS NULL').get() as Record<string, unknown> | undefined)
      : (db.prepare('SELECT MIN(sort_order) AS min_order FROM documents WHERE deleted_at IS NULL AND parent_id = ?').get(targetParentId) as Record<string, unknown> | undefined);
    const initialSortOrder = minOrderRow?.min_order !== null && minOrderRow?.min_order !== undefined ? Number(minOrderRow.min_order) - 1 : null; // 自动计算初始排序权重
    const icons = ['📝', '📄', '📑', '🗒️', '📌', '💡', '🚀', '📚']; // 随机默认文档图标池
    const rawTitle = input?.title ?? (isFolder ? '新建文件夹' : '无标题文档'); // 读取原始标题或默认名称。
    const finalTitle = isFolder // 文件夹节点强制校验空名、斜杠与同级重名（DOC-03）。
      ? assertValidFolderName(db, rawTitle, targetParentId, nodeId) // 校验并规整目录名。
      : rawTitle; // 普通文档保留原有默认标题逻辑。
    const doc: DbDocument = { // 构造新节点对象
      id: nodeId, // 节点 ID
      title: finalTitle, // 最终名称
      icon: input?.icon ?? (isFolder ? '📁' : icons[Math.floor(Math.random() * icons.length)]), // 默认图标
      content: isFolder ? '' : (input?.content ?? '<p></p>'), // 文件夹无正文，文档默认空段落
      pinned: Boolean(input?.pinned), // 置顶状态
      isFolder, // 文件夹标记
      parentId: targetParentId, // 父文件夹 ID
      sortOrder: initialSortOrder, // 同级手动排序权重
      createdAt: now, // 创建时间
      updatedAt: now, // 更新时间
      deletedAt: null, // 初始未删除
    }; // 节点对象结束

    db.prepare( // 执行直连插入语句
      'INSERT INTO documents (id, title, icon, content, pinned, is_folder, parent_id, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      doc.id, // 节点 ID
      doc.title, // 标题
      doc.icon, // 图标
      doc.content, // 正文 HTML
      doc.pinned ? 1 : 0, // 置顶标记
      doc.isFolder ? 1 : 0, // 文件夹标记
      doc.parentId, // 父目录 ID
      doc.sortOrder, // 手动排序权重
      doc.createdAt, // 创建时间
      doc.updatedAt, // 更新时间
    ); // 插入结束
    if (!doc.isFolder) { // 新建普通文档时自动写入首条创建历史记录（M03）
      insertVersionRecord(db, { // 写入创建基线
        docId: doc.id, // 文档 ID
        title: doc.title, // 标题
        icon: doc.icon, // 图标
        content: doc.content, // 正文
        summary: '创建了文档', // 飞书同款初始摘要
        kind: 'create', // 创建基线
        createdAt: doc.createdAt, // 创建时间
      }); // 写入结束
    } // 初始历史结束
    return doc; // 返回新建节点
  });
} // 新建函数结束

/**
 * 局部更新指定 ID 节点的字段（含重命名、移动父目录与乐观锁冲突检测 S08）并刷新修改时间
 */
export function updateDocument(
  id: string, // 目标节点 ID
  patch: Partial<Pick<DbDocument, 'title' | 'icon' | 'content' | 'pinned' | 'parentId'>>, // 待更新字段
  options?: { expectedUpdatedAt?: number; force?: boolean }, // 可选乐观锁版本校验参数
): DbDocument | null { // 返回更新后的节点或 null
  return runInTransaction((db) => { // 在同一写锁下完成文档与快照写入，任一步失败均回滚。
    const rawRow = db.prepare( // 查询未删除的旧记录（已进回收站节点拒绝直接编辑）
      'SELECT id, title, icon, content, pinned, is_folder, parent_id, sort_order, created_at, updated_at, deleted_at FROM documents WHERE id = ? AND deleted_at IS NULL',
    ).get(id) as Record<string, unknown> | undefined; // 按 ID 查询
    if (!rawRow) return null; // 节点不存在直接返回 null

    const existing = mapRowObject(rawRow); // 映射旧记录

    if ( // 多窗口乐观锁校验：非强制覆盖且携带了预期版本号时，版本号不一致直接抛出冲突异常
      !options?.force && // 未显式强制覆盖
      typeof options?.expectedUpdatedAt === 'number' && // 携带了有效基线时间戳
      existing.updatedAt !== options.expectedUpdatedAt // 服务端已被其他窗口更新
    ) { // 冲突分支开始
      throw new DocumentConflictError(existing); // 抛出携带服务端快照的冲突异常
    } // 冲突校验结束

    let nextParentId = existing.parentId; // 默认保持原父目录
    if (patch.parentId !== undefined) { // 若请求修改父目录
      assertParent(id, patch.parentId); // 普通移动与拖拽规则一致。
      nextParentId = patch.parentId; // 应用新父目录
    } // 父目录更新判断结束

    let nextTitle = patch.title !== undefined ? patch.title : existing.title; // 默认沿用或替换标题。
    if (existing.isFolder && (patch.title !== undefined || patch.parentId !== undefined)) { // 文件夹重命名或跨目录移动时校验空名、斜杠与同级重名（DOC-03）。
      nextTitle = assertValidFolderName(db, nextTitle, nextParentId, existing.id); // 校验并规整目录名。
    }

    const nextDoc: DbDocument = { // 合并更新字段
      id: existing.id, // 保留 ID
      title: nextTitle, // 更新或保留标题
      icon: patch.icon !== undefined ? patch.icon : existing.icon, // 更新或保留图标
      content: patch.content !== undefined ? patch.content : existing.content, // 更新或保留正文
      pinned: patch.pinned !== undefined ? patch.pinned : existing.pinned, // 更新或保留置顶状态
      isFolder: existing.isFolder, // 节点类型不可变
      parentId: nextParentId, // 最新父目录 ID
      sortOrder: existing.sortOrder, // 保留手动排序权重
      createdAt: existing.createdAt, // 保留创建时间
      updatedAt: Math.max(Date.now(), existing.updatedAt + 1), // 保证每次更新版本号严格单调递增
      deletedAt: null, // 正常文档
    }; // 合并结束

    db.prepare( // 提交 SQL 更新
      'UPDATE documents SET title = ?, icon = ?, content = ?, pinned = ?, parent_id = ?, updated_at = ? WHERE id = ?',
    ).run(
      nextDoc.title, // 标题
      nextDoc.icon, // 图标
      nextDoc.content, // 正文
      nextDoc.pinned ? 1 : 0, // 置顶状态
      nextDoc.parentId, // 父目录 ID
      nextDoc.updatedAt, // 新更新时间
      id, // 条件 ID
    ); // 更新结束
    recordAutoVersionOnUpdate(db, existing, nextDoc); // 自动记录历史版本快照（M03）
    return nextDoc; // 返回最新节点
  });
} // 更新函数结束

/**
 * 原子事务批量迁移旧版浏览器 localStorage 文档到 SQLite（已存在同 ID 时跳过，返回实际新增条数 D05）
 * 支持可选钩子用于测试中途异常整体回滚验证
 */
export function importDocumentsBatch(
  docs: Array<Omit<DbDocument, 'deletedAt' | 'sortOrder'> & { deletedAt?: number | null; sortOrder?: number | null }>, // 待导入文档数组（兼容无 deletedAt/sortOrder 字段的旧数据）
  onBeforeInsertEach?: (item: Omit<DbDocument, 'deletedAt' | 'sortOrder'> & { deletedAt?: number | null; sortOrder?: number | null }, index: number) => void, // 可选测试钩子（正常业务不传）
): number { // 导出批量迁移函数
  return runInTransaction((db) => { // 批量导入放入单个原子事务（D05）
    const insertStmt = db.prepare( // 预编译幂等插入语句
      'INSERT OR IGNORE INTO documents (id, title, icon, content, pinned, is_folder, parent_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ); // 预编译结束
    let insertedCount = 0; // 统计实际新增条数（不含重复跳过项）
    docs.forEach((item, index) => { // 遍历待迁移文档
      onBeforeInsertEach?.(item, index); // 触发可选钩子
      const targetId = item.id || generateId(Boolean(item.isFolder)); // 确定节点 ID
      const result = insertStmt.run( // 执行防重复插入并读取影响行数
        targetId, // 节点 ID
        item.title || '无标题文档', // 标题
        item.icon || '📄', // 图标
        item.content || '<p></p>', // 正文 HTML
        item.pinned ? 1 : 0, // 置顶标记
        item.isFolder ? 1 : 0, // 文件夹标记
        item.parentId ?? null, // 父目录 ID
        item.createdAt || Date.now(), // 创建时间
        item.updatedAt || Date.now(), // 更新时间
      ); // 插入结束
      if (Number(result.changes) > 0) { // 仅当实际写入新行时累加计数（准确区分重复跳过）
        insertedCount += 1; // 递增实际新增数
      } // 变化判断结束
    }); // 循环结束
    return insertedCount; // 返回实际新增数量
  }); // 事务结束
} // 批量迁移函数结束
