/** 兼容原有数据库公开接口。内部模块直接引用所属文件，避免经过此入口形成循环依赖。 */
export { DATA_DIR, UPLOADS_DIR, DB_FILE_PATH, getActiveDbPaths, getDb, runInTransaction, closeDatabase, checkDatabaseIntegrity } from './db/connection'; // 管理单个活动连接、路径、同步事务和关闭时的资源释放。
export { initDatabase } from './db/schema'; // 统一初始化文档与任务表，保留原异步启动接口供服务和恢复流程调用。
export { type DbDocument, type DbDocumentVersion, DocumentConflictError } from './db/documents'; // 文档与历史的数据结构、标识和行映射，供迁移与各仓库共享。
export { listDocuments, listDocumentMetas, getDocumentById } from './repositories/documents/queries'; // 统一提供文档查询，区分目录元数据、完整正文和已删除记录。
export { listDocumentVersions, createManualVersion, restoreDocumentVersion } from './repositories/documents/history'; // 维护快照生成、合并、读取和还原，写入助手沿用调用方的事务。
export { type SearchHit, stripHtmlToPlainText, searchDocuments } from './repositories/documents/search'; // 处理文档检索、纯文本提取和摘要排序。
export { reorderDocument } from './repositories/documents/directory'; // 集中处理目录防环和同级排序。
export { listTrashDocuments, deleteDocument, getTrashSubtreeImpact, restoreFromTrash, purgeFromTrash } from './repositories/documents/trash'; // 管理子树软删除、恢复、删除影响统计及永久删除。
export { createDocument, updateDocument, importDocumentsBatch } from './repositories/documents/documents'; // 负责创建、乐观锁更新和批量迁移，普通文档写入与历史保持原子性。
