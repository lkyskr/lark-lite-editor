import type { DocItem } from '../../types/document'; // 引入文档类型
import type { KeyValueStorageLike } from './draftStorage'; // 引入通用键值存储接口

export const RECENT_DOCS_STORAGE_KEY = 'lark_lite_recent_docs_v1'; // 最近访问记录本地存储键名
const MAX_RECENT_COUNT = 30; // 最多保留最近打开的 30 篇文档

/**
 * 单条最近访问记录结构（M08）
 */
export interface RecentDocEntry { // 导出最近访问记录接口
  docId: string; // 文档 ID
  visitedAt: number; // 实际打开时间戳（毫秒）
} // 接口结束

/**
 * 获取浏览器默认 localStorage（非浏览器环境返回 null）
 */
function getDefaultStorage(): KeyValueStorageLike | null { // 定义默认存储获取函数
  if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) { // 检测浏览器环境
    return globalThis.localStorage; // 返回 localStorage
  } // 检测结束
  return null; // 非浏览器返回 null
} // 函数结束

/**
 * 读取全部最近访问记录（按实际打开时间倒序）
 */
export function loadRecentDocEntries(storage: KeyValueStorageLike | null = getDefaultStorage()): RecentDocEntry[] { // 导出读取函数
  if (!storage) return []; // 无存储返回空
  try { // 捕获解析异常
    const raw = storage.getItem(RECENT_DOCS_STORAGE_KEY); // 读取 JSON 字符串
    if (!raw) return []; // 空值返回空数组
    const parsed = JSON.parse(raw) as unknown; // 反序列化
    if (!Array.isArray(parsed)) return []; // 非数组兜底
    return parsed // 过滤有效记录并按时间倒序
      .filter((item): item is RecentDocEntry => Boolean(item && typeof item.docId === 'string' && typeof item.visitedAt === 'number')) // 类型过滤
      .sort((a, b) => b.visitedAt - a.visitedAt); // 按实际打开时间倒序
  } catch { // 解析异常兜底
    return []; // 返回空数组
  } // 捕获结束
} // 读取函数结束

/**
 * 保存最近访问记录数组到本地存储
 */
function persistRecentEntries(entries: RecentDocEntry[], storage: KeyValueStorageLike | null): void { // 定义持久化函数
  if (!storage) return; // 无存储跳过
  try { // 捕获写入异常
    storage.setItem(RECENT_DOCS_STORAGE_KEY, JSON.stringify(entries.slice(0, MAX_RECENT_COUNT))); // 截断并写入
  } catch (err) { // 异常处理
    console.error('保存最近访问记录失败:', err); // 打印日志
  } // 捕获结束
} // 持久化结束

/**
 * 记录某篇文档的实际打开时间：重复打开不产生重复记录，自动置顶至最新位置（M08）
 */
export function recordRecentDocVisit(
  docId: string, // 被打开的文档 ID
  visitedAt: number = Date.now(), // 实际打开时间戳
  storage: KeyValueStorageLike | null = getDefaultStorage(), // 可选存储适配器
): RecentDocEntry[] { // 导出记录访问函数
  if (!docId) return loadRecentDocEntries(storage); // 空 ID 不处理
  const existing = loadRecentDocEntries(storage).filter((item) => item.docId !== docId); // 去重移除旧记录
  const next: RecentDocEntry[] = [{ docId, visitedAt }, ...existing].slice(0, MAX_RECENT_COUNT); // 置顶最新访问并限制条数
  persistRecentEntries(next, storage); // 持久化落盘
  return next; // 返回最新数组
} // 记录访问结束

/**
 * 当文档被删除或移入回收站时，自动从最近访问列表中移除（M08）
 */
export function removeRecentDocVisits(
  docIds: string[], // 被删除的节点 ID 列表
  storage: KeyValueStorageLike | null = getDefaultStorage(), // 可选存储适配器
): RecentDocEntry[] { // 导出移除访问函数
  if (docIds.length === 0) return loadRecentDocEntries(storage); // 空列表跳过
  const removedSet = new Set(docIds); // 转为集合
  const next = loadRecentDocEntries(storage).filter((item) => !removedSet.has(item.docId)); // 过滤掉已删文档
  persistRecentEntries(next, storage); // 写回存储
  return next; // 返回过滤后的列表
} // 移除访问结束

/**
 * 结合当前未删除文档列表返回有效的最近访问文档（自动过滤已删除项 M08）
 */
export function resolveRecentDocs(
  entries: RecentDocEntry[], // 原始访问记录
  activeDocs: DocItem[], // 当前未删除的全量节点
): Array<{ doc: DocItem; visitedAt: number }> { // 导出有效最近文档解析函数
  const docMap = new Map(activeDocs.filter((d) => !d.isFolder).map((d) => [d.id, d])); // 仅映射未删除普通文档
  const list: Array<{ doc: DocItem; visitedAt: number }> = []; // 结果数组
  const seen = new Set<string>(); // 防止异常重复

  for (const entry of entries) { // 按时间倒序遍历
    if (seen.has(entry.docId)) continue; // 去重
    const doc = docMap.get(entry.docId); // 查找有效文档
    if (!doc) continue; // 已删除文档自动忽略
    seen.add(entry.docId); // 记录已加入
    list.push({ doc, visitedAt: entry.visitedAt }); // 推入结果
  } // 遍历结束

  return list; // 返回有效最近浏览列表
} // 解析函数结束
