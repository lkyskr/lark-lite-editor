/** 在单进程内同步复核图片引用，只清理由本应用生成且超过保护期的普通文件。 */
import fs from 'node:fs'; // 检查真实目录项，跳过链接和子目录。
import path from 'node:path'; // 仅拼接经过白名单检查的目录项。
import { getActiveDbPaths, getDb } from '../../db/connection'; // 与活动资料库及隔离测试共用路径。
import { createConsistentBackup } from '../backup/backup'; // 删除之前先创建可恢复副本。

/** 返回候选文件信息。任何读取异常都终止扫描，避免把未知状态误认为无引用。 */
export function scanUnusedImages() {
  const { uploadsDir } = getActiveDbPaths(); // 当前库图片目录。
  const referenced = new Set<string>(); // 文件名按小写比较，兼容 Windows 路径。
  const rows = getDb().prepare('SELECT content FROM documents UNION ALL SELECT content FROM document_versions'); // 包含回收站和全部历史。
  for (const row of rows.iterate()) { // 逐篇读取，不在内存保留全库正文。
    if (typeof row.content !== 'string') throw new Error('无法确认图片引用');
    const html = row.content.replace(/%([a-f0-9]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))); // 兼容转义文件名。
    if (/uploads[^"'< >]*(?:&#|%[a-f0-9]{2})/i.test(html)) throw new Error('存在无法确认的图片路径'); // 跳过二次编码等可疑引用。
    for (const match of html.matchAll(/[0-9]{13}_[a-f0-9]{12}[.](?:png|jpg|webp|gif|bmp)/gi)) {
      referenced.add(match[0].toLowerCase()); // 只要正文出现文件名就保留。
    }
  }
  const cutoff = Date.now() - 24 * 60 * 60 * 1000; // 最近 24 小时上传的图片可能仍在编辑或撤销栈中。
  const files = []; // 候选列表仅返回名称和字节数。
  for (const entry of fs.readdirSync(uploadsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !/^[0-9]{13}_[a-f0-9]{12}[.](png|jpg|webp|gif|bmp)$/.test(entry.name)) continue; // 手工文件和链接一律跳过。
    const info = fs.lstatSync(path.join(uploadsDir, entry.name)); // 不跟随符号链接。
    if (info.isFile() && info.mtimeMs < cutoff && !referenced.has(entry.name)) {
      files.push({ name: entry.name, bytes: info.size }); // 供预览统计。
    }
  }
  return files;
}

/** names 为用户预览确认的文件名。重新扫描取交集，返回清理数量和备份 ID。 */
export function cleanupImages(names: string[]) {
  const selected = new Set(names); // 请求只作为筛选条件，永不直接用于路径。
  const candidates = scanUnusedImages().filter((file) => selected.has(file.name)); // 新增引用优先保护。
  if (!candidates.length) return { count: 0 }; // 无可操作文件时不创建副本。
  const backup = createConsistentBackup({ prefix: 'pre-image-cleanup' }); // 同步校验失败则不删除。
  const { uploadsDir } = getActiveDbPaths();
  for (const file of candidates) {
    fs.unlinkSync(path.join(uploadsDir, file.name)); // 只移除本轮复核通过的直接子文件。
  }
  return { count: candidates.length, backupId: backup.backupId };
}
