import type { DocItem } from '../../types/document'; // 引入文档项类型
import type { DocPatch } from './saveManager'; // 引入文档补丁类型

export const DRAFTS_STORAGE_KEY = 'lark_lite_unsaved_drafts_v1'; // 本地未提交草稿映射存储键名

/**
 * 通用轻量键值存储接口（兼容浏览器 localStorage 与单测内存存储）
 */
export interface KeyValueStorageLike { // 导出存储适配器接口
  getItem(key: string): string | null; // 读取键值
  setItem(key: string, value: string): void; // 写入键值
  removeItem(key: string): void; // 删除键值
} // 接口结束

/**
 * 单篇文档的本地未提交草稿记录结构（S04）
 */
export interface LocalDraftRecord { // 导出本地草稿记录接口
  docId: string; // 对应文档 ID
  patch: DocPatch; // 尚未同步到服务端的脏字段
  baseUpdatedAt: number; // 开始编辑时本地已知的服务端 updatedAt（用于检测服务端是否有更新版本）
  savedAt: number; // 草稿最后写入本地的毫秒时间戳
} // 草稿记录接口结束

/**
 * 重开页面时检测到的可恢复草稿候选条目
 */
export interface DraftRecoveryCandidate { // 导出草稿恢复候选接口
  docId: string; // 文档 ID
  doc: DocItem; // 服务端当前最新文档对象
  draft: LocalDraftRecord; // 本地保留的草稿记录
  hasNewerServerVersion: boolean; // 服务端版本是否比草稿基线更新（true 时必须告警，禁止静默覆盖）
  previewTitle: string; // 草稿预览标题
  previewSnippet: string; // 草稿正文纯文本摘要
} // 候选接口结束

/**
 * 获取默认浏览器 localStorage（在非浏览器环境返回 null）
 */
function getDefaultStorage(): KeyValueStorageLike | null { // 定义默认存储获取函数
  if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) { // 检测浏览器环境
    return globalThis.localStorage; // 返回 localStorage
  } // 检测结束
  return null; // 非浏览器环境返回 null
} // 默认存储函数结束

/**
 * 将 HTML 正文剥离标签并截断为可读纯文本预览摘要
 */
export function extractPlainTextPreview(html: string, maxLen = 140): string { // 导出纯文本摘要提取函数
  const stripped = html // 去除 HTML 标签并折叠空白
    .replace(/<[^>]+>/g, ' ') // 替换标签为空格
    .replace(/&nbsp;/g, ' ') // 还原不换行空格
    .replace(/&amp;/g, '&') // 还原与号
    .replace(/&lt;/g, '<') // 还原小于号
    .replace(/&gt;/g, '>') // 还原大于号
    .replace(/\s+/g, ' ') // 合并连续空白
    .trim(); // 去除首尾空白
  if (stripped.length <= maxLen) return stripped || '（空白正文）'; // 短文本直接返回
  return `${stripped.slice(0, maxLen)}...`; // 超长文本截断加省略号
} // 摘要函数结束

/**
 * 读取全部按文档存储的本地草稿字典
 */
export function loadAllDrafts(storage: KeyValueStorageLike | null = getDefaultStorage()): Record<string, LocalDraftRecord> { // 导出全量草稿读取函数
  if (!storage) return {}; // 无可用存储返回空字典
  try { // 捕获 JSON 解析异常
    const raw = storage.getItem(DRAFTS_STORAGE_KEY); // 读取原始字符串
    if (!raw) return {}; // 空值返回空字典
    const parsed = JSON.parse(raw) as unknown; // 反序列化
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}; // 非字典格式兜底
    return parsed as Record<string, LocalDraftRecord>; // 返回草稿字典
  } catch { // 解析失败兜底返回空对象
    return {}; // 返回空字典
  } // 捕获结束
} // 读取全量草稿结束

/**
 * 将草稿字典持久化写入存储
 */
function persistDraftMap(map: Record<string, LocalDraftRecord>, storage: KeyValueStorageLike | null): void { // 定义草稿字典写盘函数
  if (!storage) return; // 无可用存储跳过
  try { // 捕获配额超限异常
    const keys = Object.keys(map); // 检查剩余键数量
    if (keys.length === 0) { // 空字典直接移除键
      storage.removeItem(DRAFTS_STORAGE_KEY); // 清除存储项
    } else { // 否则序列化写入
      storage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(map)); // 写入 JSON
    } // 分支结束
  } catch (err) { // 写入异常处理
    console.error('写入本地草稿失败:', err); // 打印日志
  } // 捕获结束
} // 写盘函数结束

/**
 * 按文档保存或更新未提交草稿（保留最早的 baseUpdatedAt 以准确对比服务端是否变更）
 */
export function saveLocalDraft(
  docId: string, // 文档 ID
  patch: DocPatch, // 最新合并后的未提交补丁
  baseUpdatedAt: number, // 文档基线更新时间
  storage: KeyValueStorageLike | null = getDefaultStorage(), // 可选自定义存储
): void { // 导出单文档草稿写入函数
  const map = loadAllDrafts(storage); // 读取已有草稿表
  const existing = map[docId]; // 查找已有同文档草稿
  map[docId] = { // 更新该文档草稿记录
    docId, // 文档 ID
    patch: { ...patch }, // 保存补丁副本
    baseUpdatedAt: existing ? existing.baseUpdatedAt : baseUpdatedAt, // 保留最初编辑基线版本号
    savedAt: Date.now(), // 刷新草稿写入时间
  }; // 更新结束
  persistDraftMap(map, storage); // 持久化落盘
} // 写入草稿结束

/**
 * 删除指定文档的本地草稿（保存成功、文档删除或用户丢弃草稿时调用）
 */
export function removeLocalDraft(
  docId: string, // 文档 ID
  storage: KeyValueStorageLike | null = getDefaultStorage(), // 可选自定义存储
): void { // 导出单文档草稿清理函数
  const map = loadAllDrafts(storage); // 读取已有草稿表
  if (!(docId in map)) return; // 不存在时无需写盘
  delete map[docId]; // 删除对应条目
  persistDraftMap(map, storage); // 写回存储
} // 清理草稿结束

/**
 * 启动重开时比对本地草稿与服务端最新文档，生成可预览恢复候选清单（S04）
 * 任何情况下都不自动静默覆盖服务端数据，并标注服务端是否已有更新版本
 */
export function detectDraftRecoveryCandidates(
  docs: DocItem[], // 服务端最新文档列表
  drafts: Record<string, LocalDraftRecord>, // 本地草稿字典
): DraftRecoveryCandidate[] { // 导出恢复候选检测函数
  const docMap = new Map(docs.map((d) => [d.id, d])); // 构建文档查找表
  const candidates: DraftRecoveryCandidate[] = []; // 候选列表

  for (const draft of Object.values(drafts)) { // 遍历全部草稿
    const doc = docMap.get(draft.docId); // 查找对应服务端文档
    if (!doc || doc.isFolder) continue; // 文档已删或非普通文档则跳过

    const titleChanged = draft.patch.title !== undefined && draft.patch.title !== doc.title; // 判断标题是否有差异
    const contentChanged = draft.patch.content !== undefined && draft.patch.content !== doc.content; // 判断正文是否有差异
    const iconChanged = draft.patch.icon !== undefined && draft.patch.icon !== doc.icon; // 判断图标是否有差异
    if (!titleChanged && !contentChanged && !iconChanged) continue; // 与服务端完全一致时无需提示恢复

    const previewTitle = draft.patch.title ?? doc.title ?? '无标题文档'; // 计算预览标题
    const previewHtml = draft.patch.content ?? doc.content ?? ''; // 计算预览正文 HTML
    candidates.push({ // 推入候选列表
      docId: doc.id, // 文档 ID
      doc, // 服务端文档对象
      draft, // 本地草稿记录
      hasNewerServerVersion: doc.updatedAt > draft.baseUpdatedAt, // 检测服务端是否存在更新版本
      previewTitle, // 预览标题
      previewSnippet: extractPlainTextPreview(previewHtml), // 纯文本摘要
    }); // 推入结束
  } // 遍历结束

  candidates.sort((a, b) => b.draft.savedAt - a.draft.savedAt); // 按草稿写入时间倒序排列
  return candidates; // 返回恢复候选数组
} // 检测函数结束
