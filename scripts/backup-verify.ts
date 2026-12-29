import fs from 'node:fs'; // 引入文件系统模块用于目录复制与文件校验
import path from 'node:path'; // 引入路径处理模块
import initSqlJs from 'sql.js'; // 引入 sql.js 用于离线核对备份副本数据库

/**
 * 备份核对结果摘要接口
 */
interface BackupVerificationReport { // 定义核对报告数据结构
  createdAt: string; // 备份创建 ISO 时间戳
  sourceDbPath: string; // 源数据库路径
  backupDir: string; // 备份目标目录
  backupDbPath: string; // 备份数据库文件路径
  integrityCheck: string; // SQLite 完整性检查结果
  totalNodes: number; // 总节点数
  folderCount: number; // 文件夹节点数
  documentCount: number; // 文档节点数
  brokenParentLinks: string[]; // 断链节点 ID 列表
  totalContentBytes: number; // 所有文档正文总字节数
  uploadFileCount: number; // 备份 uploads 目录文件总数
  referencedUploads: string[]; // 正文中引用的 /uploads/ 文件清单
  missingUploads: string[]; // 引用但缺失的图片文件清单
} // 报告接口结束

/**
 * 格式化本地时间戳用于备份目录命名（YYYYMMDD-HHmmss）
 */
function formatBackupTimestamp(date: Date): string { // 定义时间戳格式化函数
  const pad = (n: number) => String(n).padStart(2, '0'); // 补零辅助函数
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`; // 拼接紧凑时间字符串
} // 格式化函数结束

/**
 * 递归统计目录下所有文件数量
 */
function countFilesRecursive(dir: string): number { // 定义目录文件计数函数
  if (!fs.existsSync(dir)) return 0; // 目录不存在返回 0
  let count = 0; // 计数器
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { // 遍历目录项
    const fullPath = path.join(dir, entry.name); // 拼接完整路径
    if (entry.isDirectory()) { // 子目录递归统计
      count += countFilesRecursive(fullPath); // 累加子目录文件数
    } else if (entry.isFile()) { // 普通文件计数加一
      count += 1; // 递增计数
    } // 类型判断结束
  } // 遍历结束
  return count; // 返回总数
} // 计数函数结束

/**
 * 提取正文中引用的 /uploads/ 图片相对文件名
 */
function extractUploadReferences(html: string): string[] { // 定义图片引用提取函数
  const refs: string[] = []; // 引用结果数组
  const regex = /\/uploads\/([^"'<>)\s]+)/g; // 匹配 /uploads/ 静态图片路径
  let match: RegExpExecArray | null = regex.exec(html); // 执行首次匹配
  while (match !== null) { // 遍历全部命中
    refs.push(decodeURIComponent(match[1])); // 解码并记录文件名
    match = regex.exec(html); // 继续下一次匹配
  } // 匹配循环结束
  return refs; // 返回引用数组
} // 提取函数结束

/**
 * 执行迁移前冷备份并对副本做完整性、目录、正文和图片核对（保留原库不动）
 */
async function runPreMigrationBackup(): Promise<void> { // 定义主流程异步函数
  const dataDir = process.env.LARK_DATA_DIR // 支持通过环境变量指定源数据目录
    ? path.resolve(process.env.LARK_DATA_DIR) // 解析自定义目录
    : path.resolve(process.cwd(), 'data'); // 默认使用项目 data/
  const sourceDbPath = path.join(dataDir, 'lark_lite.db'); // 源数据库路径
  const sourceUploadsDir = path.join(dataDir, 'uploads'); // 源图片目录路径

  if (!fs.existsSync(sourceDbPath)) { // 校验源数据库存在
    throw new Error(`未找到源数据库文件: ${sourceDbPath}`); // 抛出明确错误
  } // 存在校验结束

  const backupRoot = process.env.LARK_BACKUP_DIR // 支持指定备份根目录
    ? path.resolve(process.env.LARK_BACKUP_DIR) // 解析自定义备份根目录
    : path.resolve(process.cwd(), 'backups'); // 默认备份至项目 backups/（已在 .gitignore 排除）
  const backupDir = path.join(backupRoot, `pre-migration-${formatBackupTimestamp(new Date())}`); // 构造独立时间戳备份目录
  const backupDbPath = path.join(backupDir, 'lark_lite.db'); // 副本数据库路径
  const backupUploadsDir = path.join(backupDir, 'uploads'); // 副本图片目录路径

  fs.mkdirSync(backupDir, { recursive: true }); // 创建独立备份目录
  fs.copyFileSync(sourceDbPath, backupDbPath); // 只读复制主数据库文件，保留原库不动
  if (fs.existsSync(sourceUploadsDir)) { // 若存在 uploads 目录则完整复制
    fs.cpSync(sourceUploadsDir, backupUploadsDir, { recursive: true }); // 递归复制所有上传图片
  } else { // 不存在时创建空目录保持结构一致
    fs.mkdirSync(backupUploadsDir, { recursive: true }); // 创建空 uploads 目录
  } // 图片复制结束

  const SQL = await initSqlJs(); // 初始化 sql.js 引擎用于核对副本
  const db = new SQL.Database(new Uint8Array(fs.readFileSync(backupDbPath))); // 仅打开备份副本

  const integrityStmt = db.prepare('PRAGMA integrity_check'); // 执行 SQLite 完整性检查
  integrityStmt.step(); // 读取检查结果行
  const integrityCheck = String(Object.values(integrityStmt.getAsObject())[0] ?? 'unknown'); // 提取检查结论
  integrityStmt.free(); // 释放句柄

  const rows: Array<{ id: string; title: string; content: string; isFolder: boolean; parentId: string | null }> = []; // 节点集合
  const stmt = db.prepare('SELECT id, title, content, is_folder, parent_id FROM documents'); // 读取全部节点做核对
  while (stmt.step()) { // 逐行遍历
    const row = stmt.getAsObject(); // 读取单行对象
    rows.push({ // 推入标准化记录
      id: String(row.id ?? ''), // 节点 ID
      title: String(row.title ?? ''), // 节点标题
      content: String(row.content ?? ''), // 正文 HTML
      isFolder: Number(row.is_folder ?? 0) === 1, // 是否为文件夹
      parentId: row.parent_id ? String(row.parent_id) : null, // 父节点 ID
    }); // 记录结束
  } // 遍历结束
  stmt.free(); // 释放查询语句
  db.close(); // 关闭副本数据库句柄

  const idSet = new Set(rows.map((r) => r.id)); // 构建 ID 集合用于检查父节点断链
  const brokenParentLinks = rows // 查找父节点不存在的异常记录
    .filter((r) => r.parentId !== null && !idSet.has(r.parentId)) // 过滤断链节点
    .map((r) => r.id); // 提取断链 ID

  const folderCount = rows.filter((r) => r.isFolder).length; // 统计文件夹数
  const documentCount = rows.filter((r) => !r.isFolder).length; // 统计文档数
  const totalContentBytes = rows.reduce((sum, r) => sum + Buffer.byteLength(r.content, 'utf8'), 0); // 统计正文总字节数

  const refSet = new Set<string>(); // 收集所有正文引用的上传图片
  for (const row of rows) { // 遍历节点正文
    for (const ref of extractUploadReferences(row.content)) { // 提取每个引用
      refSet.add(ref); // 加入去重集合
    } // 引用遍历结束
  } // 正文遍历结束

  const referencedUploads = Array.from(refSet); // 转为数组
  const missingUploads = referencedUploads.filter((filename) => !fs.existsSync(path.join(backupUploadsDir, filename))); // 检查缺失图片
  const uploadFileCount = countFilesRecursive(backupUploadsDir); // 统计备份图片文件总数

  const report: BackupVerificationReport = { // 组装核对报告
    createdAt: new Date().toISOString(), // 备份时间
    sourceDbPath, // 源库路径
    backupDir, // 备份目录
    backupDbPath, // 副本库路径
    integrityCheck, // 完整性检查结果
    totalNodes: rows.length, // 节点总数
    folderCount, // 文件夹数
    documentCount, // 文档数
    brokenParentLinks, // 断链列表
    totalContentBytes, // 正文总字节数
    uploadFileCount, // 图片文件数
    referencedUploads, // 引用图片列表
    missingUploads, // 缺失图片列表
  }; // 报告组装结束

  fs.writeFileSync(path.join(backupDir, 'manifest.json'), JSON.stringify(report, null, 2), 'utf8'); // 将核对报告写入备份清单

  console.log('[B01 迁移前备份] 备份与核对完成:'); // 输出摘要标题
  console.log(JSON.stringify(report, null, 2)); // 打印完整核对报告

  if (integrityCheck.toLowerCase() !== 'ok') { // 完整性检查不通过时返回失败退出码
    throw new Error(`备份数据库完整性检查失败: ${integrityCheck}`); // 抛出异常
  } // 完整性判断结束
  if (missingUploads.length > 0) { // 若有引用图片缺失则告警
    throw new Error(`备份中缺少以下引用图片: ${missingUploads.join(', ')}`); // 抛出异常
  } // 缺失图片判断结束
} // 主流程结束

runPreMigrationBackup().catch((err) => { // 执行备份并捕获顶层异常
  console.error('[B01 迁移前备份] 失败:', err); // 打印错误信息
  process.exit(1); // 非零退出
}); // 调用结束
