/** 固定表情索引、白名单消息标记及本机常用统计；运行时只使用随包资源。 */
import catalog from '@/assets/emoji/feishu.json'; // 由固定来源导入脚本生成的静态元数据。
import type { LanEmojiItem, LanEmojiSegment, LanEmojiUsage } from '@/types/emoji'; // 跨组件共享的表情契约。
import { MAX_RECENT_EMOJIS } from './messageFormatting'; // 沿用既有十八项常用区上限。

export const FEISHU_EMOJI_LIST: readonly LanEmojiItem[] = catalog as LanEmojiItem[]; // 构建期可信索引，不接受消息中指定资源地址。
/** emoji 为索引项；返回稳定编号及对应图案，不产生副作用。 */
const emojiById = new Map(FEISHU_EMOJI_LIST.map((emoji) => [emoji.id, emoji])); // 常用区与选择操作按编号查找。
/** emoji 为索引项；返回名称及对应图案，不产生副作用。 */
const emojiByName = new Map(FEISHU_EMOJI_LIST.map((emoji) => [emoji.name, emoji])); // 消息仅按已知名称解析，未知名称保持普通文字。
const EMOJI_TOKEN_PATTERN = /\[(?:飞书:)?([^\[\]\r\n]{1,40})\]/g; // 新标记只含名称，同时兼容历史前缀；仍须通过名称白名单才能显示图片。
const USAGE_STORAGE_KEY = 'lark_lite_feishu_emoji_usage_v1'; // 每个 A/B 源与桌面配置分别保存，不进入聊天数据库。
const DEFAULT_COMMON_NAMES = [ // 首次打开沿用参考图的常用组合，不凭空新增资源。
  'OK', '捂脸', '笑哭', '了解', '看', '泣不成声', '流泪', '比心', '赞',
  'Yes', '碰拳', '+1', '完成', '送心', '送你小红花', '大笑', '双手合十', '满月脸',
];

/** id 为随包图案编号；返回白名单条目，未知编号返回 undefined，无副作用。 */
export function getEmojiById(id: string): LanEmojiItem | undefined {
  return emojiById.get(id); // 不按编号拼接任意文件路径。
}

/** emoji 为可信索引项；返回相对应用入口的本机资源地址，不请求外部 CDN。 */
export function getEmojiUrl(emoji: LanEmojiItem): string {
  return 'emoji/feishu/' + emoji.file; // 应用及离线测试入口均从同级静态目录加载。
}

/** emoji 为可信图案；返回可在现有纯文本协议、草稿和历史中保存的稳定标记，无副作用。 */
export function getEmojiToken(emoji: LanEmojiItem): string {
  return `[${emoji.name}]`; // 输入、草稿与新消息统一使用无来源前缀的可读名称，不插入 HTML。
}

/** text 为会话正文或草稿；返回隐藏已知表情来源前缀的纯文本预览，不修改存储或传输内容。 */
export function formatEmojiPreview(text: string): string {
  return splitEmojiSegments(text).map((segment) => // segment 为按原顺序解析的白名单表情或普通文本片段。
    segment.emoji ? `[${segment.emoji.name}]` : segment.text, // 已知表情仅显示名称；普通文本与未知标记原样保留。
  ).join(''); // 无分隔拼回预览，保留原有空格、换行及连续表情顺序。
}

/** text 为现有消息正文；返回仅含纯文本和本机白名单图案的片段，未知或恶意标记原样保留。 */
export function splitEmojiSegments(text: string): LanEmojiSegment[] {
  const result: LanEmojiSegment[] = []; // 保持正文片段原顺序。
  let lastIndex = 0; // 上一个已识别图案之后的偏移。
  for (const match of text.matchAll(EMOJI_TOKEN_PATTERN)) { // match 为候选标记，不接受其中的 URL 或 HTML。
    const emoji = emojiByName.get(match[1]!); // 只允许当前包内的名称。
    if (!emoji) { // 未知名称不进行图片替换。
      continue; // 由后续普通文本段保留原始内容。
    }
    const index = match.index!; // matchAll 提供的当前标记起始位置。
    if (index > lastIndex) { // 保留图案前面的原始字符和换行。
      result.push({ text: text.slice(lastIndex, index) }); // 不解释任何外部标记。
    }
    result.push({ text: match[0], emoji }); // 图案来源只能是本地静态索引。
    lastIndex = index + match[0].length; // 推进到已匹配标记之后。
  }
  if (lastIndex < text.length) { // 保留末尾文本及所有未识别标记。
    result.push({ text: text.slice(lastIndex) }); // Vue 按普通文本转义输出。
  }
  return result; // 不返回可执行 HTML 或用户指定的资源路径。
}

/** 无参数；读取当前配置的本机统计，缓存损坏或存储受限时返回空统计，不影响聊天。 */
function readUsage(): Record<string, LanEmojiUsage> {
  const result: Record<string, LanEmojiUsage> = {}; // 只接收已知图案的合法计数。
  try { // localStorage 是外部持久化边界，逐字段收窄一次。
    const parsed: unknown = JSON.parse(localStorage.getItem(USAGE_STORAGE_KEY) ?? '{}'); // 首次使用默认为空。
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) { // 只接受对象形式的统计记录。
      return result; // 损坏数据不进入排序。
    }
    for (const emoji of FEISHU_EMOJI_LIST) { // emoji 为有上限的可信资源列表条目。
      const entry = (parsed as Record<string, unknown>)[emoji.id]; // 忽略外部缓存中的未知键名。
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) { // 不读取错误记录的内部属性。
        continue; // 当前图案保持默认使用次数。
      }
      const value = entry as Record<string, unknown>; // 单条外部统计记录的收窄边界。
      if (typeof value.count === 'number' && Number.isSafeInteger(value.count) && value.count > 0
        && typeof value.lastUsedAt === 'number' && Number.isFinite(value.lastUsedAt) && value.lastUsedAt >= 0) { // 只接受有效次数和时刻。
        result[emoji.id] = { count: value.count, lastUsedAt: value.lastUsedAt }; // 不保留缓存中的其他字段。
      }
    }
  } catch { // 禁用存储或旧缓存格式不阻止选择表情。
    return result; // 使用首次打开的常用组合。
  }
  return result; // 返回只包含当前资源的统计。
}

/** usage 为本机合法统计；返回按次数、最近时间排序的十八个编号，不足时补充默认常用项。 */
function orderCommonIds(usage: Record<string, LanEmojiUsage>): string[] {
  const usedList = Object.keys(usage); // 已实际使用的图案编号。
  /** first、second 为已知图案编号；按频次优先，同次数按最近选择时刻排序。 */
  usedList.sort((first, second) => usage[second]!.count - usage[first]!.count
    || usage[second]!.lastUsedAt - usage[first]!.lastUsedAt); // 不改变消息顺序，只调整常用面板。
  const result = new Set(usedList); // 使用有序集合避免默认项与实际统计重复。
  for (const name of DEFAULT_COMMON_NAMES) { // name 为参考图中的默认常用名称。
    const emoji = emojiByName.get(name); // 资源范围变化时忽略缺少的默认项。
    if (emoji) { // 只显示真实存在的图片。
      result.add(emoji.id); // 追加默认候选，不覆盖实际使用排序。
    }
  }
  return [...result].slice(0, MAX_RECENT_EMOJIS); // 常用区保持两行九列。
}

/** 无参数；返回当前本机常用图案编号，不产生网络请求或更改聊天数据。 */
export function loadCommonEmojiIds(): string[] {
  return orderCommonIds(readUsage()); // 刷新或切换页面后仍能恢复常用区。
}

/** id 为用户选择的白名单图案编号；累加本机使用次数并返回新常用排序，存储失败时本次仍可发送。 */
export function recordEmojiUse(id: string): string[] {
  const usage = readUsage(); // 读取当前配置的已确认统计。
  if (!emojiById.has(id)) { // 不为任意外部编号生成统计或资源路径。
    return orderCommonIds(usage); // 保留当前常用区。
  }
  usage[id] = {
    count: Math.min(Number.MAX_SAFE_INTEGER, (usage[id]?.count ?? 0) + 1), // 真实次数优先，不把“最近”冒充“最常使用”。
    lastUsedAt: Date.now(), // 当前选择发生时刻，单位毫秒。
  };
  try { // 用户禁用浏览器存储时不影响本次发送。
    localStorage.setItem(USAGE_STORAGE_KEY, JSON.stringify(usage)); // 仅保存编号和计数，不保存正文或图片数据。
  } catch { // 不因缓存写入失败弹出打断聊天的错误。
    // 返回本次内存排序，后续仍可正常选取表情。
  }
  return orderCommonIds(usage); // 通知组件显式更新常用区。
}
