import { stopFileTransfers } from '../lan/lanFileTransport'; // 整库恢复前等待文件句柄关闭。
import { isLanDiscoveryRunning, startLanDiscovery, stopLanDiscovery } from '../lan/lanNetwork'; // 恢复隔离旧设备发现和旧任务回调。
import { createHash } from 'node:crypto'; // 根据库路径生成独立的定时备份目录前缀。
import fs from 'node:fs'; // 引入文件系统模块用于备份目录与图片文件复制
import path from 'node:path'; // 引入路径处理模块
import { DatabaseSync } from 'node:sqlite'; // 引入原生 SQLite 驱动用于校验备份快照
import {
  checkDatabaseIntegrity, // 完整性校验函数
  closeDatabase, // 关闭当前连接
  getActiveDbPaths, // 获取当前活动数据库与图片目录路径
  getDb, // 获取当前复用的原生连接
  initDatabase, // 重新打开数据库连接
} from '../../db'; // 导入数据库层工具

/**
 * 备份清单与校验结果统一结构（B02 / B03）
 */
export interface BackupManifest { // 导出备份清单接口
  formatVersion: number; // 清单格式版本号
  backupId: string; // 备份目录唯一名称
  createdAt: string; // 创建时间 ISO 字符串
  backupDir: string; // 备份目录物理路径
  integrityCheck: string; // SQLite 完整性检查结论
  totalNodes: number; // 总节点数
  folderCount: number; // 文件夹数量
  documentCount: number; // 文档数量
  taskListCount?: number; // 任务清单数量（兼容不含任务表的旧备份）
  taskCount?: number; // 任务数量（兼容不含任务表的旧备份）
  uploadFileCount: number; // 备份图片文件数
  referencedUploads: string[]; // 正文引用的图片列表
  missingUploads: string[]; // 引用但缺失的图片列表
} // 清单接口结束

/**
 * 恢复前校验结果结构（B03）
 */
export interface BackupInspectResult { // 导出恢复前校验接口
  valid: boolean; // 备份是否完整可恢复
  backupId: string; // 备份标识
  error?: string; // 损坏或无效时的可读错误原因
  manifest?: BackupManifest; // 校验通过时的详细清单
} // 校验结果接口结束

/**
 * 解析当前生效的备份根目录（默认位于项目 backups/，支持环境变量 LARK_BACKUP_DIR 覆盖）
 */
export function resolveBackupRoot(customRoot?: string): string { // 导出备份根目录解析函数
  if (customRoot) return path.resolve(customRoot); // 优先使用显式传入目录
  if (process.env.LARK_BACKUP_DIR) return path.resolve(process.env.LARK_BACKUP_DIR); // 其次使用环境变量
  return path.resolve(process.cwd(), 'backups'); // 默认使用项目根目录 backups/
} // 解析函数结束

/**
 * 校验备份 ID 防止路径穿越攻击
 */
function assertSafeBackupId(backupId: string): void { // 定义安全名称校验函数
  if (!backupId || !/^[a-zA-Z0-9._-]+$/.test(backupId) || backupId.includes('..')) { // 仅允许安全目录名字符
    throw new Error('非法的备份标识名称'); // 抛出异常
  } // 校验结束
} // 校验函数结束

/**
 * 格式化时间戳用于备份目录命名
 */
function formatTimestamp(date: Date): string { // 定义时间格式化函数
  const pad = (n: number) => String(n).padStart(2, '0'); // 两位补零
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}-${String(date.getMilliseconds()).padStart(3, '0')}`; // 精确到毫秒防重名
} // 格式化结束

/**
 * 递归统计目录下文件数量
 */
function countFiles(dir: string): number { // 定义目录文件统计函数
  if (!fs.existsSync(dir)) return 0; // 不存在返回 0
  let total = 0; // 计数器
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { // 遍历目录项
    const full = path.join(dir, entry.name); // 完整路径
    if (entry.isDirectory()) total += countFiles(full); // 递归子目录
    else if (entry.isFile()) total += 1; // 累加文件数
  } // 循环结束
  return total; // 返回总数
} // 统计函数结束

/**
 * 提取正文中引用的 /uploads/ 图片文件名集合
 */
function extractUploadRefs(html: string): string[] { // 定义图片引用提取函数
  const refs: string[] = []; // 结果数组
  const regex = /\/uploads\/([^"'<>)\s]+)/g; // 匹配图片路径
  let match: RegExpExecArray | null = regex.exec(html); // 首次匹配
  while (match !== null) { // 循环匹配
    refs.push(decodeURIComponent(match[1])); // 解码文件名
    match = regex.exec(html); // 下一次匹配
  } // 循环结束
  return refs; // 返回列表
} // 提取函数结束

/**
 * 只读校验指定备份目录内的数据库文件、完整性、节点数及图片缺失情况（B03）
 */
export function inspectBackup(backupId: string, customRoot?: string): BackupInspectResult { // 导出备份校验函数
  try { // 捕获全部校验与 IO 异常
    assertSafeBackupId(backupId); // 防止路径穿越
    const backupRoot = resolveBackupRoot(customRoot); // 解析根目录
    const backupDir = path.join(backupRoot, backupId); // 拼接备份目录
    const dbPath = path.join(backupDir, 'lark_lite.db'); // 备份库路径
    const uploadsDir = path.join(backupDir, 'uploads'); // 备份图片路径

    if (!fs.existsSync(backupDir) || !fs.existsSync(dbPath)) { // 校验核心文件存在
      return { valid: false, backupId, error: '备份目录或数据库文件不存在' }; // 返回无效
    } // 存在判断结束

    let db: DatabaseSync | null = null; // 声明只读连接
    try { // 打开并校验 SQLite 文件
      db = new DatabaseSync(dbPath, { readOnly: true }); // 只读打开不修改备份
      const integrityRow = db.prepare('PRAGMA integrity_check').get() as Record<string, unknown> | undefined; // 完整性检查
      const integrityCheck = String(Object.values(integrityRow ?? {})[0] ?? 'unknown'); // 提取结论
      if (integrityCheck.toLowerCase() !== 'ok') { // 完整性不通过
        return { valid: false, backupId, error: `备份数据库损坏（integrity_check=${integrityCheck}）` }; // 返回损坏
      } // 完整性判断结束

      const tableRow = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='documents'").get(); // 检查主表存在
      if (!tableRow) { // 缺少核心表
        return { valid: false, backupId, error: '备份数据库中缺少 documents 主表' }; // 返回无效
      } // 主表检查结束

      const rows = db.prepare('SELECT id, content, is_folder FROM documents').all() as Array<Record<string, unknown>>; // 读取统计字段
      const folderCount = rows.filter((r) => Number(r.is_folder ?? 0) === 1).length; // 统计文件夹数
      const documentCount = rows.length - folderCount; // 统计文档数

      const hasTaskListsTable = Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='task_lists'").get()); // 检查是否包含任务清单表
      const hasTasksTable = Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='tasks'").get()); // 检查是否包含任务表
      const taskListCount = hasTaskListsTable // 读取任务清单数量（旧备份记为 0）
        ? Number((db.prepare('SELECT COUNT(*) AS total FROM task_lists').get() as Record<string, unknown> | undefined)?.total ?? 0) // 统计清单数
        : 0; // 旧库默认 0
      const taskCount = hasTasksTable // 读取任务数量（旧备份记为 0）
        ? Number((db.prepare('SELECT COUNT(*) AS total FROM tasks').get() as Record<string, unknown> | undefined)?.total ?? 0) // 统计任务数
        : 0; // 旧库默认 0

      const refSet = new Set<string>(); // 收集正文引用图片
      for (const row of rows) { // 遍历正文
        for (const ref of extractUploadRefs(String(row.content ?? ''))) { // 提取引用
          refSet.add(ref); // 加入集合
        } // 内层结束
      } // 外层结束
      const referencedUploads = Array.from(refSet); // 转为数组
      const missingUploads = referencedUploads.filter((name) => !fs.existsSync(path.join(uploadsDir, name))); // 检查缺失图片

      let createdAt = fs.statSync(dbPath).mtime.toISOString(); // 默认用文件修改时间
      const manifestPath = path.join(backupDir, 'manifest.json'); // 读取已有清单时间
      if (fs.existsSync(manifestPath)) { // 存在清单时读取创建时间
        try { // 容错解析清单
          const existing = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Partial<BackupManifest>; // 解析 JSON
          if (existing.createdAt) createdAt = existing.createdAt; // 复用记录时间
        } catch { // 清单损坏不影响数据库真实校验
          // 忽略清单解析错误
        } // 捕获结束
      } // 清单判断结束

      return { // 返回通过的详细校验结果
        valid: true, // 校验通过
        backupId, // 备份标识
        manifest: { // 组装清单
          formatVersion: 1, // 版本 1
          backupId, // 标识
          createdAt, // 创建时间
          backupDir, // 目录路径
          integrityCheck, // 完整性结果
          totalNodes: rows.length, // 总节点数
          folderCount, // 文件夹数
          documentCount, // 文档数
          taskListCount, // 任务清单数
          taskCount, // 任务数
          uploadFileCount: countFiles(uploadsDir), // 图片文件数
          referencedUploads, // 引用列表
          missingUploads, // 缺失图片列表
        }, // 清单结束
      }; // 返回结束
    } finally { // 确保只读句柄关闭
      if (db) { // 关闭连接
        try { db.close(); } catch { /* 忽略关闭异常 */ } // 安全关闭
      } // 关闭判断结束
    } // finally 结束
  } catch (err) { // 捕获打开损坏文件等异常
    return { // 返回无效与原因
      valid: false, // 校验失败
      backupId, // 标识
      error: err instanceof Error ? err.message : '无法读取或校验该备份文件', // 友好中文错误
    }; // 返回结束
  } // 顶层捕获结束
} // 校验函数结束

/**
 * 使用 SQLite VACUUM INTO 生成 WAL 一致性热备份快照，并同步复制图片与清单（B02）
 */
export function createConsistentBackup(options?: { prefix?: string; customRoot?: string }): BackupManifest { // 导出一致热备份函数
  const db = getDb(); // 获取当前活跃连接
  const backupRoot = resolveBackupRoot(options?.customRoot); // 解析备份根目录
  const prefix = options?.prefix ?? 'snapshot'; // 目录前缀
  const backupId = `${prefix}-${formatTimestamp(new Date())}`; // 生成唯一备份目录名
  const backupDir = path.join(backupRoot, backupId); // 拼接目录路径
  const snapshotDbPath = path.join(backupDir, 'lark_lite.db'); // 目标快照文件路径
  const snapshotUploadsDir = path.join(backupDir, 'uploads'); // 目标图片目录路径

  fs.mkdirSync(backupRoot, { recursive: true }); // 允许首次使用尚未创建的根目录。
  fs.mkdirSync(backupDir); // 独占创建，重名则立即失败，避免错误清理既有副本。
  try { // 将快照、图片复制和清单写入纳入相同的失败处理。
    // 使用 SQLite 原生 VACUUM INTO 导出完整一致的单文件快照（包含 WAL 中已提交数据，不直接复制运行中的主库文件）
    const escapedPath = snapshotDbPath.replace(/'/g, "''"); // 转义单引号用于 SQL 字面量
    db.exec(`VACUUM INTO '${escapedPath}'`); // 执行一致性在线快照导出

    const { uploadsDir } = getActiveDbPaths(); // 读取当前活动图片目录
    if (fs.existsSync(uploadsDir)) { // 复制全部上传图片资源
      fs.cpSync(uploadsDir, snapshotUploadsDir, { recursive: true }); // 递归复制
    } else { // 无图片目录时创建空目录
      fs.mkdirSync(snapshotUploadsDir, { recursive: true }); // 创建空目录
    } // 复制结束

    const inspected = inspectBackup(backupId, options?.customRoot); // 立即对刚生成的快照做完整性核对
    if (!inspected.valid || !inspected.manifest) { // 校验未通过则清理残缺目录并抛错
      throw new Error(inspected.error || '备份快照校验失败'); // 抛出异常
    } // 校验结束

    const manifest: BackupManifest = { // 生成完整版本清单
      ...inspected.manifest, // 合并统计数据
      createdAt: new Date().toISOString(), // 写入精确创建时间
    }; // 清单结束
    fs.writeFileSync(path.join(backupDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8'); // 落盘版本清单
    return manifest; // 返回清单对象
  } catch (error) { // error 为本次导出、校验或写入失败的原始异常。
    fs.rmSync(backupDir, { recursive: true, force: true }); // 仅移除本次独占创建的未完成目录，避免列表误报成功。
    throw error; // 向调用者保留磁盘不足等具体原因。
  }
} // 一致热备份函数结束

/**
 * 列出备份根目录下的全部本地备份（按时间倒序）
 */
export function listBackups(customRoot?: string): BackupInspectResult[] { // 导出备份列表查询函数
  const backupRoot = resolveBackupRoot(customRoot); // 解析根目录
  if (!fs.existsSync(backupRoot)) return []; // 无目录返回空数组
  const entries = fs.readdirSync(backupRoot, { withFileTypes: true }).filter((e) => e.isDirectory()); // 读取所有子目录
  const results = entries.map((entry) => inspectBackup(entry.name, customRoot)); // 逐一读取与校验摘要
  results.sort((a, b) => { // 按创建时间倒序排列
    const ta = a.manifest?.createdAt ?? ''; // 时间 A
    const tb = b.manifest?.createdAt ?? ''; // 时间 B
    return tb.localeCompare(ta); // 倒序比较
  }); // 排序结束
  return results; // 返回列表
} // 列表查询函数结束

/**
 * 从指定备份恢复本地数据库与图片：先校验备份，再自动备份当前库，损坏备份绝不覆盖现有数据（B03）
 */
export async function restoreFromBackup(
  backupId: string, // 目标备份标识
  customRoot?: string, // 可选备份根目录
): Promise<{ restored: BackupManifest; safetyBackup: BackupManifest }> { // 导出安全恢复函数
  const inspected = inspectBackup(backupId, customRoot); // 第一步：恢复前严格校验目标备份
  if (!inspected.valid || !inspected.manifest) { // 损坏或无效时立即拒绝，绝不触碰当前库
    throw new Error(`拒绝恢复：${inspected.error || '备份文件校验未通过'}`); // 抛出明确错误
  } // 校验拦截结束

  const restartLan = isLanDiscoveryRunning(); // 保存恢复前生命周期，测试库不应启动网络。
  stopLanDiscovery(); // 停止旧库发现和调度，避免恢复期间新任务进入。
  await stopFileTransfers(); // 等待原路径读取与接收落盘全部停止。
  try { // 文件恢复异常也按原运行状态恢复服务。
  const safetyBackup = createConsistentBackup({ prefix: 'pre-restore', customRoot }); // 第二步：自动备份当前库防误操作

  const backupDir = inspected.manifest.backupDir; // 目标备份目录
  const backupDbPath = path.join(backupDir, 'lark_lite.db'); // 目标备份库文件
  const backupUploadsDir = path.join(backupDir, 'uploads'); // 目标备份图片目录
  const { dataDir, dbFilePath, uploadsDir } = getActiveDbPaths(); // 读取当前活动路径

  closeDatabase(); // 第三步：关闭当前数据库连接释放文件锁
  for (const suffix of ['-wal', '-shm']) { // 清理旧 WAL 伴生文件防止与恢复库冲突
    const sidecar = `${dbFilePath}${suffix}`; // 拼接伴生文件路径
    if (fs.existsSync(sidecar)) fs.rmSync(sidecar, { force: true }); // 移除伴生文件
  } // 伴生清理结束

  fs.mkdirSync(dataDir, { recursive: true }); // 确保数据目录存在
  fs.copyFileSync(backupDbPath, dbFilePath); // 覆盖主数据库文件

  if (fs.existsSync(uploadsDir)) { // 同步恢复图片目录
    fs.rmSync(uploadsDir, { recursive: true, force: true }); // 清空旧图片目录
  } // 清空结束
  if (fs.existsSync(backupUploadsDir)) { // 复制备份中的图片
    fs.cpSync(backupUploadsDir, uploadsDir, { recursive: true }); // 递归复制
  } else { // 无图片目录则重建空目录
    fs.mkdirSync(uploadsDir, { recursive: true }); // 创建空目录
  } // 图片恢复结束

  await initDatabase(dbFilePath); // 第四步：重新打开原目标库连接并完成结构检查
  getDb().prepare("UPDATE lan_transfers SET source_json='',part_path='',commit_target='',backup_path='',pending_action='',status=CASE WHEN status='completed' THEN status ELSE 'failed' END,error_message=CASE WHEN status='completed' THEN error_message ELSE '资料库恢复后请重新选择文件发送' END").run(); // 恢复记录不能自动授权原机器路径或清理旧临时对象。

  const integrity = checkDatabaseIntegrity(); // 恢复后再次核验完整性
  if (integrity.toLowerCase() !== 'ok') { // 异常告警
    throw new Error(`恢复后数据库完整性检查异常: ${integrity}`); // 抛出错误
  } // 完整性校验结束

  return { restored: inspected.manifest, safetyBackup }; // 返回恢复详情与恢复前自动备份信息
  } finally { // 按原生命周期重启，不主动打开已关闭数据库。
    if (restartLan) { // 只恢复原先活动的发现服务。
      try { // 数据库仍可用时才能恢复调度。
        getDb(); // 确认连接已打开。
        startLanDiscovery(); // 旧流已经全部关闭。
      } catch { // 连接未恢复时保留停服，由上层报错。
        // 不让网络错误掩盖资料库恢复失败。
      }
    }
  }
} // 安全恢复函数结束

/**
 * 为当前库创建并轮换定时快照。keep 为保留份数，customRoot 可覆盖默认目录。
 * 返回新清单。配置、写入或校验失败时抛错，只有新清单落盘后才会清理旧的定时快照。
 */
export function createScheduledBackup(keep: number, customRoot?: string): BackupManifest {
  if (!Number.isSafeInteger(keep) || keep < 1) throw new Error('定时备份保留份数必须为正整数'); // 禁止误配置为零。
  const root = resolveBackupRoot(customRoot); // 复用手动备份和恢复的根目录。
  const { dbFilePath, uploadsDir } = getActiveDbPaths(); // dbFilePath 区分资料库，uploadsDir 用于排除递归复制。
  fs.mkdirSync(root, { recursive: true }); // 先创建目录，便于解析实际路径。
  const relative = path.relative(fs.realpathSync(uploadsDir), fs.realpathSync(root)); // 计算根目录相对图片目录的真实位置。
  if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)) throw new Error('备份目录不能放在图片目录内'); // 防止复制自身。
  const owner = createHash('sha256').update(path.resolve(dbFilePath)).digest('hex').slice(0, 16); // 按当前库路径隔离共享目录中的轮换范围。
  const prefix = 'scheduled-' + owner; // 手动、冷备份和恢复前快照不使用此前缀。
  const latest = createConsistentBackup({ prefix, customRoot: root }); // 完整快照及清单写入失败时直接抛错，不触碰历史副本。
  if (latest.missingUploads.length) { // 数据库完整不代表正文引用的图片齐全。
    fs.rmSync(latest.backupDir, { recursive: true }); // 仅移除本次刚生成的缺图快照。
    throw new Error('定时备份缺少正文引用的图片，已保留历史版本'); // 阻止轮换并提示补齐图片。
  }
  const pattern = new RegExp('^' + prefix + '-[0-9]{8}-[0-9]{6}-[0-9]{3}$'); // 仅接受本库定时任务生成的完整名称。
  const older: string[] = []; // 仅收集真实目录，排除符号链接和刚创建的快照。
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) { // entry 是指定根目录下的直接子项。
    if (entry.isDirectory() && pattern.test(entry.name) && entry.name !== latest.backupId) older.push(entry.name); // 新快照不受系统时间回拨影响。
  }
  let remaining = keep - 1; // 最新副本已经占用一份。
  for (const id of older.sort().reverse()) { // id 按固定宽度的本地时间戳从新到旧排列。
    const dir = path.join(root, id); // 仅拼接上方严格匹配的单层目录名。
    if (!fs.existsSync(path.join(dir, 'manifest.json'))) continue; // 没有清单的目录不参与轮换。
    const snapshot = inspectBackup(id, root); // 重新校验当前文件，避免按旧清单误判。
    if (!snapshot.valid || snapshot.manifest?.missingUploads.length !== 0) continue; // 残缺快照不占有效名额，也不自动删除。
    if (remaining > 0) { // 优先保留最近的有效版本。
      remaining -= 1; // 消耗一个历史副本名额。
      continue; // 不清理保留范围内的目录。
    }
    fs.rmSync(dir, { recursive: true }); // 仅清理本库超额的已验证定时快照。
  }
  return latest; // 供定时器展示成功时间。
}
