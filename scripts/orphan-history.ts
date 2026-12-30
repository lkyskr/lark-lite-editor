/** 停服后统计孤立快照，只有显式指定 --apply 时才在备份成功后清理。 */
import { DatabaseSync } from 'node:sqlite'; // 默认只读，避免预览时建库或执行迁移。
import { DB_FILE_PATH, initDatabase, closeDatabase, runInTransaction } from '../server/db'; // 应用模式复用项目事务。
import { createConsistentBackup } from '../server/services/storage/backup'; // 清理前保存可恢复的完整副本。

const condition = 'NOT EXISTS (SELECT 1 FROM documents WHERE id = document_versions.doc_id)'; // 回收站文档仍有主表记录。
const preview = new DatabaseSync(DB_FILE_PATH, { readOnly: true }); // 只打开现有库。
let count = 0; // 孤立版本条数，零条时跳过写操作。
try {
  count = Number(preview.prepare('SELECT COUNT(*) AS total FROM document_versions WHERE ' + condition).get()?.total);
  console.info('孤立历史条数', count); // 仅展示数量，避免打印正文。
} finally {
  preview.close(); // 释放预览连接再启动备份。
}
if (count && process.argv.includes('--apply')) {
  try {
    await initDatabase(); // 打开同一资料库。
    const backup = createConsistentBackup({ prefix: 'pre-history-cleanup' }); // 备份失败即停止。
    console.info('清理前备份', backup.backupId); // 记录可恢复标识。
    runInTransaction((db) => {
      const result = db.prepare('DELETE FROM document_versions WHERE ' + condition).run(); // 再检查主表引用。
      if (Number(result.changes) !== count) throw new Error('数量已变化，回滚后请重新预览'); // 防止范围变化。
    });
  } finally {
    closeDatabase(); // 无论是否失败都释放连接。
  }
}
