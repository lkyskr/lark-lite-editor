import type { DocItem } from '../../types/document'; // 引入文档项类型
import type { KeyValueStorageLike } from './draftStorage'; // 引入通用键值存储接口

export const LEGACY_DOCS_KEY = 'lark_lite_documents_v1'; // 旧版浏览器本地文档键名
export const MIGRATED_FLAG_KEY = 'lark_lite_migrated_to_sqlite_v1'; // 旧数据迁移完成标记键名

/**
 * 旧版 localStorage 数据迁移结果联合类型（S05 严格区分无需迁移、成功、解析失败与请求失败）
 */
export type LegacyMigrationResult = // 导出迁移结果类型
  | { status: 'none' } // 无需迁移或已完成
  | { status: 'success'; docs: DocItem[]; migratedInputCount: number } // 迁移成功并已打标
  | { status: 'parse-error'; error: string } // 本地旧数据 JSON 损坏或格式异常（保留原数据不打标）
  | { status: 'request-error'; error: string }; // 后端请求失败（保留原数据不打标，允许重试）

/**
 * 执行旧版 localStorage 文档到 SQLite 的安全迁移（S05）
 * - 解析失败：返回 parse-error，保留原数据，不写入完成标记
 * - 请求失败：返回 request-error，保留原数据，不写入完成标记，允许用户重试
 * - 迁移成功：写入完成标记并返回服务端最新文档列表
 */
export async function runLegacyMigration(
  storage: KeyValueStorageLike, // 浏览器 localStorage 或测试存储
  migrateFn: (legacyDocs: DocItem[]) => Promise<DocItem[]>, // 批量导入接口函数
): Promise<LegacyMigrationResult> { // 导出安全迁移主函数
  const alreadyMigrated = storage.getItem(MIGRATED_FLAG_KEY) === 'true'; // 读取迁移完成标记
  if (alreadyMigrated) { // 已成功迁移过则跳过
    return { status: 'none' }; // 返回无需迁移
  } // 已迁移判断结束

  const legacyRaw = storage.getItem(LEGACY_DOCS_KEY); // 读取旧版文档 JSON 字符串
  if (!legacyRaw) { // 无旧数据则无需迁移
    return { status: 'none' }; // 返回无需迁移
  } // 无数据判断结束

  let parsedDocs: DocItem[]; // 声明解析后的旧文档数组
  try { // 第一阶段：严格隔离 JSON 解析与格式校验
    const parsed = JSON.parse(legacyRaw) as unknown; // 反序列化旧数据
    if (!Array.isArray(parsed)) { // 校验顶层必须为数组
      return { // 返回解析失败且保留原数据不打标
        status: 'parse-error', // 解析失败状态
        error: '旧版浏览器本地数据格式异常（非文档数组），已保留原数据等待处理', // 可读错误原因
      }; // 返回结束
    } // 数组校验结束
    parsedDocs = parsed as DocItem[]; // 类型收窄为文档数组
  } catch (err) { // 捕获 JSON 语法损坏异常
    const detail = err instanceof Error ? err.message : 'JSON 解析失败'; // 提取错误详情
    return { // 返回解析失败且保留原数据不打标
      status: 'parse-error', // 解析失败状态
      error: `旧版浏览器本地数据解析失败（${detail}），已保留原数据未做覆盖`, // 可读错误原因
    }; // 返回结束
  } // 解析阶段结束

  if (parsedDocs.length === 0) { // 空数组无需发请求，直接标记完成
    storage.setItem(MIGRATED_FLAG_KEY, 'true'); // 写入完成标记
    return { status: 'none' }; // 返回无需迁移
  } // 空数组判断结束

  try { // 第二阶段：发起服务端批量导入请求（后端使用 INSERT OR IGNORE 保证幂等不重复）
    const latestDocs = await migrateFn(parsedDocs); // 提交旧文档数组到 SQLite
    storage.setItem(MIGRATED_FLAG_KEY, 'true'); // 仅在服务端成功返回后才标记已完成
    return { // 返回成功结果
      status: 'success', // 成功状态
      docs: latestDocs, // 最新服务端文档列表
      migratedInputCount: parsedDocs.length, // 本次提交的旧文档条数
    }; // 返回结束
  } catch (err) { // 捕获网络断开或服务端 500 失败
    const detail = err instanceof Error ? err.message : '网络或服务异常'; // 提取失败原因
    return { // 返回请求失败且保留原数据不打标，允许稍后重试
      status: 'request-error', // 请求失败状态
      error: `旧版文档迁移请求失败（${detail}），原数据已保留，可稍后重试`, // 可读错误原因
    }; // 返回结束
  } // 请求阶段结束
} // 迁移主函数结束
