/** 管理单个活动连接、路径、同步事务和关闭时的资源释放。 */
import fs from 'node:fs'; // 引入文件系统模块用于确保数据与上传目录存在
import path from 'node:path'; // 引入路径处理模块
import { DatabaseSync } from 'node:sqlite'; // 引入 Node.js 原生内置 SQLite 3 同步驱动（D02）

export const DATA_DIR = process.env.LARK_DATA_DIR // 优先使用环境变量指定的隔离数据目录（供测试或自定义存储）
  ? path.resolve(process.env.LARK_DATA_DIR) // 解析自定义数据目录绝对路径
  : path.resolve(process.cwd(), 'data'); // 默认使用项目根目录下的 data/ 目录
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads'); // 定义本地图片上传目录（data/uploads/）
export const DB_FILE_PATH = path.join(DATA_DIR, 'lark_lite.db'); // 定义标准 SQLite 3 单文件数据库路径

let dbInstance: DatabaseSync | null = null; // 持有全局复用的原生 SQLite 数据库连接（D02）
let activeDbFilePath: string = DB_FILE_PATH; // 记录当前实际打开的数据库物理路径
let activeUploadsDir: string = UPLOADS_DIR; // 记录当前实际对应的上传图片目录

/**
 * 返回当前已打开数据库的物理路径与对应上传图片目录（便于备份恢复精确匹配当前库）
 */
export function getActiveDbPaths(): { dataDir: string; dbFilePath: string; uploadsDir: string } { // 导出活动路径查询函数
  return { // 返回路径集合
    dataDir: path.dirname(activeDbFilePath), // 当前数据目录
    dbFilePath: activeDbFilePath, // 当前数据库路径
    uploadsDir: activeUploadsDir, // 当前图片目录
  }; // 返回结束
} // 路径查询函数结束

/**
 * 获取已就绪的原生 SQLite 连接实例（未初始化时抛出明确异常）
 */
export function getDb(): DatabaseSync { // 导出数据库实例访问器
  if (!dbInstance) { // 尚未初始化保护
    throw new Error('SQLite 数据库尚未初始化，请先调用 initDatabase()'); // 抛出异常
  } // 判空结束
  return dbInstance; // 返回复用连接
} // 访问器结束

/**
 * 在单个原子写事务内执行回调，任意步骤抛错时自动整体回滚（D05）
 */
export function runInTransaction<T>(fn: (db: DatabaseSync) => T): T { // 导出原子事务包装函数
  const db = getDb(); // 获取复用连接
  db.exec('BEGIN IMMEDIATE'); // 开启立即写锁事务避免并发升级死锁
  try { // 执行事务体
    const result = fn(db); // 执行业务写入逻辑
    db.exec('COMMIT'); // 全部成功则提交事务
    return result; // 返回执行结果
  } catch (err) { // 任意异常立即回滚
    try { // 保护性回滚避免掩盖原始异常
      db.exec('ROLLBACK'); // 回滚本次事务全部变更
    } catch { // 若事务已自动回滚则忽略
      // 忽略二次回滚错误
    } // 保护性回滚结束
    throw err; // 向上抛出原始错误
  } // 捕获结束
} // 原子事务包装函数结束

/** 打开 customDbPath 指定的库（默认使用环境配置），同步执行 setup 建表，失败时关闭连接并抛错。 */
export function openDatabase(customDbPath: string | undefined, setup: () => void): void {
  if (dbInstance) return; // 已初始化时直接复用现有连接（D02）

  const targetDbPath = customDbPath ? path.resolve(customDbPath) : DB_FILE_PATH; // 确定数据库目标路径
  const targetDataDir = path.dirname(targetDbPath); // 确定对应数据根目录
  const targetUploadsDir = customDbPath ? path.join(targetDataDir, 'uploads') : UPLOADS_DIR; // 确定对应图片目录
  fs.mkdirSync(targetDataDir, { recursive: true }); // 确保数据库父目录存在
  fs.mkdirSync(targetUploadsDir, { recursive: true }); // 确保上传图片目录存在

  let opened: DatabaseSync | null = null; // 临时持有待初始化连接
  try { // 初始化失败时确保关闭句柄且不覆盖原文件（D02）
    opened = new DatabaseSync(targetDbPath); // 直连物理 .db 文件（空目录自动建库，已有库直接打开）
    opened.exec('PRAGMA busy_timeout = 5000;'); // 设置 5 秒锁等待上限（D06）
    opened.exec('PRAGMA journal_mode = WAL;'); // 启用预写日志模式提升并发读写与崩溃安全性（D06）
    opened.exec('PRAGMA synchronous = FULL;'); // 开启完整同步落盘保障单机断电/强杀数据安全（D06）
    dbInstance = opened; // 登记全局复用连接
    activeDbFilePath = targetDbPath; // 更新活动数据库路径
    activeUploadsDir = targetUploadsDir; // 更新活动图片目录
    setup(); // 此时迁移与种子写入可通过 getDb 访问同一连接。
  } catch (err) { // 启动失败安全释放句柄
    dbInstance = null; // 重置全局引用
    if (opened) { // 关闭半初始化连接
      try { opened.close(); } catch { /* 忽略关闭异常 */ } // 安全关闭
    } // 关闭判断结束
    throw err; // 抛出异常由调用方处理
  } // 捕获结束
} // 初始化入口结束

/**
 * 优雅关闭原生 SQLite 数据库连接（D06：供进程退出与测试清理使用）
 */
export function closeDatabase(): void { // 导出数据库关闭函数
  if (!dbInstance) return; // 未打开直接返回
  const current = dbInstance; // 暂存实例
  dbInstance = null; // 清空全局引用
  current.close(); // 关闭连接并触发 WAL 正常收尾
} // 关闭函数结束

/**
 * 执行 SQLite 数据库完整性检查（PRAGMA integrity_check）
 */
export function checkDatabaseIntegrity(): string { // 导出完整性检查函数
  const db = getDb(); // 获取连接
  const row = db.prepare('PRAGMA integrity_check').get() as Record<string, unknown> | undefined; // 执行完整性检查
  return String(Object.values(row ?? {})[0] ?? 'unknown'); // 返回检查结论（正常为 'ok'）
} // 完整性检查结束
