/** 聊天消息安全行内格式解析、最近表情队列与聊天沉淀文档转换纯函数（IN-05 / IN-06 / E2E-02）。 */
import type { LanMessage } from '@/types/lan'; // 引入消息类型。

/** 安全行内文本片段模型（绝不通过 v-html 插入外部 HTML，避免 XSS）。 */
export interface SafeInlineSegment {
  /** 样式类型。 */
  type: 'text' | 'bold' | 'italic' | 'strike' | 'underline' | 'code'; // 五种行内格式 + 普通文本。
  /** 片段纯文本内容。 */
  text: string; // 文本内容。
}

/** 最近使用表情最大保留数量（IN-06）。 */
export const MAX_RECENT_EMOJIS = 18; // 最多保留 18 项。

/** 内置表情分类表（IN-06）。 */
export const EMOJI_CATEGORY_MAP: Record<string, string[]> = {
  常用: ['😀', '😄', '😁', '😂', '😉', '😊', '👍', '👏', '🎉', '🔥', '✅', '❤️', '🙏', '🤝', '💡', '🚀', '📌', '⚡'],
  情绪: ['😅', '🤔', '😮', '😢', '😭', '😤', '🥳', '😎', '🤯', '😴', '🤗', '😬', '🫡', '🤩', '🙃', '😌'],
  办公: ['📄', '📁', '📊', '📈', '📅', '⏰', '🔔', '📎', '🖥️', '💻', '🔧', '🛠️', '🧪', '🐛', '🔒', '🌐'],
};

/** 匹配五种安全行内标记的词法正则（**粗体**、*斜体*、~~删除线~~、__下划线__、`行内代码`）。 */
const INLINE_TOKEN_PATTERN = /(\*\*[^*\n]+\*\*|~~[^~\n]+~~|__[^_\n]+__|`[^`\n]+`|\*[^*\n]+\*)/g; // 贪婪匹配五种标记。

/**
 * 将纯文本按限定规则解析为安全行内渲染片段数组（IN-05）。
 * @param raw 原始消息文本。
 * @returns 结构化渲染片段数组。
 */
export function parseSafeInlineSegments(raw: string): SafeInlineSegment[] {
  if (!raw) { // 空文本返回空数组。
    return []; // 空数组。
  }
  const segments: SafeInlineSegment[] = []; // 结果片段集合。
  let lastIndex = 0; // 上次匹配结束偏移。
  for (const match of raw.matchAll(INLINE_TOKEN_PATTERN)) { // 逐个扫描行内标记。
    const idx = match.index ?? 0; // 当前匹配起点。
    if (idx > lastIndex) { // 补齐前序普通文本。
      segments.push({ type: 'text', text: raw.slice(lastIndex, idx) }); // 普通文本段。
    }
    const token = match[0]; // 完整命中词素。
    if (token.startsWith('**') && token.endsWith('**')) { // 粗体。
      segments.push({ type: 'bold', text: token.slice(2, -2) });
    } else if (token.startsWith('~~') && token.endsWith('~~')) { // 删除线。
      segments.push({ type: 'strike', text: token.slice(2, -2) });
    } else if (token.startsWith('__') && token.endsWith('__')) { // 下划线。
      segments.push({ type: 'underline', text: token.slice(2, -2) });
    } else if (token.startsWith('`') && token.endsWith('`')) { // 行内代码。
      segments.push({ type: 'code', text: token.slice(1, -1) });
    } else if (token.startsWith('*') && token.endsWith('*')) { // 斜体。
      segments.push({ type: 'italic', text: token.slice(1, -1) });
    } else { // 兜底普通文本。
      segments.push({ type: 'text', text: token });
    }
    lastIndex = idx + token.length; // 推进游标。
  }
  if (lastIndex < raw.length) { // 补齐尾部普通文本。
    segments.push({ type: 'text', text: raw.slice(lastIndex) }); // 尾部段。
  }
  return segments; // 返回安全片段列表。
}

/**
 * 更新最近使用表情列表：去重置顶并限制最多 18 项（IN-06）。
 * @param prevList 原最近表情列表。
 * @param emoji 本次选中的表情符号。
 * @returns 更新后的列表。
 */
export function updateRecentEmojiList(prevList: string[], emoji: string): string[] {
  return [emoji, ...prevList.filter((item) => item !== emoji)].slice(0, MAX_RECENT_EMOJIS); // 去重置顶并裁剪上限。
}

/** 转义 HTML 特殊字符，防止聊天沉淀文档时注入原始标签。 */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * 将多选聊天消息按原顺序生成云文档 HTML 正文（保留发言人与时间 E2E-02）。
 * @param messages 已按原顺序排列的消息数组。
 * @returns 安全的富文本 HTML 字符串。
 */
export function buildDocumentHtmlFromMessages(messages: LanMessage[]): string {
  const ordered = [...messages].sort((a, b) => a.seq - b.seq || a.createdAt - b.createdAt); // 严格保持原消息顺序。
  const blocks = ordered.map((msg) => { // 逐条转换为带发言人与时间的段落块。
    const timeStr = new Date(msg.createdAt).toLocaleString('zh-CN', { hour12: false }); // 本地时间。
    const body = escapeHtml(msg.content || '[非文本消息]').replace(/\n/g, '<br>'); // 转义正文并保留换行。
    return `<p><strong>${escapeHtml(msg.senderName)}</strong>（${escapeHtml(timeStr)}）：<br>${body}</p>`; // 生成标准段落。
  });
  return blocks.join('') || '<p></p>'; // 返回拼接 HTML。
}
