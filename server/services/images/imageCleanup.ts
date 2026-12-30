/** 在单进程内同步复核图片引用，只清理由本应用生成且超过保护期的普通文件。 */
import fs from 'node:fs'; // 检查真实目录项，跳过链接和子目录。
import path from 'node:path'; // 仅拼接经过白名单检查的目录项。
import { getActiveDbPaths, getDb } from '../../db/connection'; // 与活动资料库及隔离测试共用路径。
import { createConsistentBackup } from '../backup/backup'; // 删除之前先创建可恢复副本。

/** 当前资料库中由应用管理的图片统计，预览与清理复核共用同一次扫描规则。 */
interface ImageScan {
  totalCount: number; // 符合上传命名规则的普通图片文件总数，包含保护期内的文件。
  totalBytes: number; // 上述文件的逻辑大小之和，单位为字节。
  files: Array<{ name: string; bytes: number }>; // 可清理文件列表，name 为目录内文件名，bytes 为文件字节数。
}

/** 无参扫描当前库并返回占用和候选文件，路径或引用无法确认时抛错，避免误删。 */
export function scanUnusedImages(): ImageScan {
  const { uploadsDir } = getActiveDbPaths(); // 当前库图片目录。
  const referenced = new Set<string>(); // 文件名按小写比较，兼容 Windows 路径。
  const rows = getDb().prepare('SELECT content FROM documents UNION ALL SELECT content FROM document_versions'); // 包含回收站和全部历史。
  for (const row of rows.iterate()) { // 逐篇读取，不在内存保留全库正文。
    if (typeof row.content !== 'string') throw new Error('无法确认图片引用');
    const normalized = row.content // 先按 HTML 属性解析顺序还原受管文件名及 URL 转义可能使用的命名实体。
      .replace(/&(?:lowbar|UnderBar);/g, '_') // 两种下划线实体都可分隔时间戳和随机串。
      .replace(/&period;/g, '.') // 还原图片扩展名前的点。
      .replace(/&percnt;/g, '%') // 先还原百分号，供下一步识别 URL 编码。
      .replace(/&(?:Tab|NewLine);|[\t\r\n]/g, ''); // 浏览器解析 URL 时忽略制表符及换行，避免文件名被截断。
    // 替换回调接收完整转义片段 _ 和两位十六进制字符串 hex，返回对应字节字符，不改变原始正文。
    const html = normalized.replace(/%([a-f0-9]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))); // 扫描单层 URL 转义后的文件名。
    if (/uploads[^"'< >]*(?:&#|%[a-f0-9]{2})/i.test(html)) throw new Error('存在无法确认的图片路径'); // 跳过二次编码等可疑引用。
    for (const match of html.matchAll(/[0-9]{13}_[a-f0-9]{12}[.](?:png|jpg|webp|gif|bmp)/gi)) {
      referenced.add(match[0].toLowerCase()); // 只要正文出现文件名就保留。
    }
  }
  const cutoff = Date.now() - 24 * 60 * 60 * 1000; // 最近 24 小时上传的图片可能仍在编辑或撤销栈中。
  const scan: ImageScan = { totalCount: 0, totalBytes: 0, files: [] }; // 每次从零累计文件数、字节数和候选列表，避免复用上次预览。
  for (const entry of fs.readdirSync(uploadsDir, { withFileTypes: true })) { // entry 为当前上传目录的直接子项，不递归扫描。
    if (!entry.isFile() || !/^[0-9]{13}_[a-f0-9]{12}[.](png|jpg|webp|gif|bmp)$/.test(entry.name)) continue; // 手工文件和链接一律跳过。
    const info = fs.lstatSync(path.join(uploadsDir, entry.name)); // 不跟随符号链接。
    if (!info.isFile()) continue; // 排除读取目录后已替换为链接或目录的条目。
    scan.totalCount += 1; // 统计所有受管图片，保留已引用及近期上传的文件。
    scan.totalBytes += info.size; // 复用本次文件检查取得的字节数，无需再次读取磁盘。
    if (info.mtimeMs < cutoff && !referenced.has(entry.name)) { // 只有超出保护期且无引用时才允许清理。
      scan.files.push({ name: entry.name, bytes: info.size }); // 记录原文件名和可释放的字节数。
    }
  }
  return scan; // 无候选时也返回总占用，区分空图库与全部受保护的图库。
}

/** names 为用户预览确认的文件名。重新扫描取交集，返回清理数量和备份 ID。 */
export function cleanupImages(names: string[]) {
  const selected = new Set(names); // 请求只作为筛选条件，永不直接用于路径。
  // 过滤回调接收复核后的单个候选 file，返回用户是否选中过该文件，无副作用。
  const candidates = scanUnusedImages().files.filter((file) => selected.has(file.name)); // 仅保留确认名单与最新候选的交集。
  if (!candidates.length) return { count: 0 }; // 无可操作文件时不创建副本。
  const backup = createConsistentBackup({ prefix: 'pre-image-cleanup' }); // 同步校验失败则不删除。
  const { uploadsDir } = getActiveDbPaths();
  for (const file of candidates) {
    fs.unlinkSync(path.join(uploadsDir, file.name)); // 只移除本轮复核通过的直接子文件。
  }
  return { count: candidates.length, backupId: backup.backupId };
}
