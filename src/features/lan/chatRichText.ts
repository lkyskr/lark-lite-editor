/** 聊天富文本与纯文本协议的转换；只生成白名单 JSON 节点，不执行或直接插入消息 HTML。 */
import type { JSONContent } from '@tiptap/core'; // 复用编辑器节点契约，草稿和传输仍保存可读文本。

const MARKERS: ReadonlyArray<readonly [string, string]> = [ // 长标记优先，兼容现有聊天格式且允许组合样式。
  ['**', 'bold'], ['~~', 'strike'], ['__', 'underline'], ['*', 'italic'],
];

/** href 为不可信链接地址；只允许网页和邮件协议，返回是否可用于链接节点。 */
export function isChatLink(href: string): boolean {
  return /^(https?:\/\/|mailto:)[^\s<>"\\]+$/i.test(href); // 阻止脚本协议、属性分隔符及本地文件地址。
}

/** raw 为消息中的行内文本；返回白名单节点，反斜线转义和代码字面量优先于格式语法。 */
function parseInline(raw: string): JSONContent[] {
  let remaining = raw.length * 8 + 100; // 解析工作预算随输入长度线性增长，防止大量未闭合标记反复回溯。
  /** start 为字符偏移，closing 为当前样式结束符；返回节点、下一偏移及是否闭合，不产生外部副作用。 */
  function read(start: number, closing = '', depth = 0): { nodes: JSONContent[]; next: number; closed: boolean } {
    const nodes: JSONContent[] = []; // 当前递归层的行内节点，保持原始顺序。
    let cursor = start; // 当前字符偏移，单位为 UTF-16 码元。
    /** text 为待追加字面文本；合并相邻无样式文本，避免每个字符产生一个编辑器节点。 */
    function append(text: string): void {
      const last = nodes[nodes.length - 1]; // 上一个节点，仅无样式文本可合并。
      if (last?.type === 'text' && !last.marks) {
        last.text = (last.text ?? '') + text; // 累积字面内容，不解释 HTML。
      } else if (text) {
        nodes.push({ type: 'text', text }); // 空文本节点不符合编辑器约束，因此跳过。
      }
    }
    while (cursor < raw.length) { // 每轮至少消费一个字符或一段已闭合标记。
      remaining -= 1; // 所有嵌套层共享预算，异常文本不会产生指数级解析工作。
      if (remaining < 0) {
        append(raw.slice(cursor)); // 超出预算时剩余内容按字面保留，优先保证消息可读和界面响应。
        return { nodes, next: raw.length, closed: false };
      }
      if (closing && raw.startsWith(closing, cursor)) {
        return { nodes, next: cursor + closing.length, closed: true }; // 当前层结束，交由外层恢复组合样式。
      }
      if (raw[cursor] === '\\' && cursor + 1 < raw.length && /[\\*~_`>.\-]/.test(raw[cursor + 1]!)) { // 只消费格式转义，Windows 路径等普通反斜线保持原样。
        append(raw[cursor + 1]!); // 转义字符按字面显示，保留用户输入的 Markdown 符号。
        cursor += 2; // 同时消费反斜线和被转义字符。
        continue;
      }
      if (raw[cursor] === '`') {
        const delimiter = raw.slice(cursor).match(/^`+/)![0]; // 连续反引号共同作为分隔符，允许代码内部包含较短反引号。
        const end = raw.indexOf(delimiter, cursor + delimiter.length); // 代码内不解析表情、HTML 或其他格式。
        if (end > cursor + delimiter.length) {
          const literal = raw.slice(cursor + delimiter.length, end); // 代码原文可能包含序列化器为隔离反引号而添加的首尾空格。
          nodes.push({ type: 'text', text: literal.startsWith(' ') && literal.endsWith(' ') && literal.length > 1 ? literal.slice(1, -1) : literal, marks: [{ type: 'code' }] }); // 仅移除一对边界填充，代码本身的空格仍被保留。
          cursor = end + delimiter.length; // 跳过完整代码字面量。
          continue;
        }
      }
      const link = raw.slice(cursor).match(/^\[([^\]\n]+)\]\(([^)\n]+)\)/); // 仅识别明确的行内链接，不把表情方括号当链接。
      if (link && isChatLink(link[2]!)) {
        nodes.push(...parseInline(link[1]!).map((node) => ({ ...node, marks: [...(node.marks ?? []), { type: 'link', attrs: { href: link[2]! } }] }))); // 链接标题也允许组合文字格式。
        cursor += link[0].length; // 已校验的链接作为完整节点消费。
        continue;
      }
      const marker = MARKERS.find(([token]) => raw.startsWith(token, cursor)); // token 为语法分隔符，按长标记优先匹配。
      if (marker && depth < 8) { // 最多解析八层组合样式，避免异常输入造成过深递归。
        const inner = read(cursor + marker[0].length, marker[0], depth + 1); // 嵌套解析允许粗体、删除线、斜体和下划线组合。
        if (inner.closed && inner.nodes.length) {
          nodes.push(...inner.nodes.map((node) => ({ ...node, marks: [...(node.marks ?? []), { type: marker[1] }] }))); // 为子节点追加外层样式。
          cursor = inner.next; // 完整标记已消费，继续解析后续普通文本。
          continue;
        }
      }
      append(raw[cursor]!); // 不闭合标记、未知格式及 HTML 都保留为普通文字。
      cursor += 1; // 推进字符位置，保证循环结束。
    }
    return { nodes, next: cursor, closed: !closing }; // 缺少结束符时由调用层按字面保留。
  }
  return read(0).nodes; // 从头解析整段，不接受外部节点类型或属性。
}

/** raw 为现有纯文本草稿或消息；返回可安全载入 TipTap 的文档，支持列表、引用、代码块和嵌套行内样式。 */
export function parseChatDocument(raw: string): JSONContent {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n'); // 统一换行，保留空行用于还原输入布局。
  const content: JSONContent[] = []; // 根级块节点，按原文顺序追加。
  let cursor = 0; // 当前行偏移，单位为行。
  while (cursor < lines.length) {
    const line = lines[cursor]!; // 当前行原文，代码内部不裁剪空白。
    const fence = line.match(/^(`{3,})([\w+-]*)$/); // 代码围栏长度可以变化，避免代码里的三反引号提前结束。
    if (fence) {
      const code: string[] = []; // 当前代码块各行，保留缩进和空行。
      cursor += 1; // 跳过开始围栏。
      while (cursor < lines.length && lines[cursor] !== fence[1]) {
        code.push(lines[cursor++]!); // 收集到同长度结束围栏或文档末尾。
      }
      content.push({ type: 'codeBlock', attrs: { language: fence[2] || null }, content: code.join('\n') ? [{ type: 'text', text: code.join('\n') }] : [] }); // 代码只含字面文本。
      if (cursor < lines.length) cursor += 1; // 存在结束围栏时跳过，未闭合则保留所有剩余代码。
      continue;
    }
    const list = line.match(/^(\s*)(- |\d+\. )(.*)$/); // 空格缩进表示嵌套层级，支持无序及有序项目。
    if (list) {
      const indent = list[1]!.length; // 当前列表缩进字符数，用于确定同级项目边界。
      const ordered = list[2] !== '- '; // 有序项目的起始编号保留在列表属性中。
      const items: JSONContent[] = []; // 当前层列表项节点。
      while (cursor < lines.length) {
        const item = lines[cursor]!.match(/^(\s*)(- |\d+\. )(.*)$/); // 读取下一个同级列表项。
        if (!item || item[1]!.length !== indent || (item[2] !== '- ') !== ordered) break; // 列表类型或缩进变化时交回根级解析。
        cursor += 1; // 当前项目首行已读取。
        const childLines: string[] = []; // 收集当前项目内部的缩进块。
        while (cursor < lines.length && lines[cursor]!.startsWith(' '.repeat(indent + 2))) {
          childLines.push(lines[cursor++]!.slice(indent + 2)); // 去掉一层缩进后递归恢复子列表和续行。
        }
        items.push({ type: 'listItem', content: [{ type: 'paragraph', content: parseInline(item[3]!) }, ...(childLines.length ? parseChatDocument(childLines.join('\n')).content ?? [] : [])] });
      }
      content.push({ type: ordered ? 'orderedList' : 'bulletList', attrs: ordered ? { start: Number.parseInt(list[2]!, 10) } : undefined, content: items });
      continue;
    }
    if (line.startsWith('> ')) {
      const quotes: string[] = []; // 当前连续引用行，去掉一层引用前缀后递归解析。
      while (cursor < lines.length && lines[cursor]!.startsWith('> ')) quotes.push(lines[cursor++]!.slice(2));
      content.push({ type: 'blockquote', content: parseChatDocument(quotes.join('\n')).content });
      continue;
    }
    content.push({ type: 'paragraph', content: parseInline(line) }); // 普通行和空行均作为段落，不解析原始 HTML。
    cursor += 1; // 消费当前普通行。
  }
  return { type: 'doc', content }; // 至少有一个空段落，满足空编辑器文档约束。
}

/** node 为编辑器可信节点；返回可读的纯文本协议内容，格式不依赖 HTML 或额外服务端字段。 */
export function serializeChatDocument(node: JSONContent): string {
  if (node.type === 'text') {
    let text = (node.text ?? '').replace(/[\\*~_`]/g, '\\$&'); // 转义格式字符，方括号表情保持现有协议与检索可读性。
    if (node.marks?.some((mark) => mark.type === 'code')) {
      const literal = node.text ?? ''; // 行内代码保持字面值，不套用其他样式或普通文字转义。
      const delimiter = '`'.repeat(Math.max(1, ...Array.from(literal.matchAll(/`+/g), (match) => match[0].length + 1))); // 分隔符比代码内最长连续反引号多一个。
      return delimiter + ' ' + literal + ' ' + delimiter; // 边界空格隔开代码自身的反引号与围栏，恢复时只移除这对填充。
    }
    for (const [token, type] of [...MARKERS].reverse()) {
      if (node.marks?.some((mark) => mark.type === type)) text = token + text + token; // 固定嵌套顺序，组合样式能够稳定还原。
    }
    const link = node.marks?.find((mark) => mark.type === 'link'); // 链接只接受允许的协议。
    return link && isChatLink(String(link.attrs?.href ?? '')) ? `[${text}](${String(link.attrs?.href).replace(/\)/g, '%29')})` : text;
  }
  if (node.type === 'hardBreak') return '\n'; // Shift+Enter 保留换行。
  const children = node.content ?? []; // 没有子节点的空段落序列化为空字符串。
  if (node.type === 'codeBlock') {
    const code = children.map((child) => child.text ?? '').join(''); // 代码内部不执行普通文本转义。
    const fence = '`'.repeat(Math.max(3, ...Array.from(code.matchAll(/`+/g), (match) => match[0].length + 1))); // 围栏比代码中的最长连续反引号多一个。
    return fence + String(node.attrs?.language ?? '').replace(/[^\w+-]/g, '') + '\n' + code + '\n' + fence;
  }
  if (node.type === 'bulletList' || node.type === 'orderedList') {
    return children.map((item, index) => { // item 为列表项，index 为当前序号（从零开始）。
      const lines = serializeChatDocument(item).split('\n'); // 子列表或续行增加两个空格缩进。
      const prefix = node.type === 'bulletList' ? '- ' : `${Number(node.attrs?.start ?? 1) + index}. `;
      return prefix + lines[0] + lines.slice(1).map((line) => '\n  ' + line).join('');
    }).join('\n'); // 同级项目各占一行。
  }
  const text = children.map(serializeChatDocument).join(node.type === 'paragraph' ? '' : '\n'); // 段落行内拼接，块节点按行拼接。
  if (node.type === 'paragraph') return text.replace(/^([>-])(?= )/gm, '\\$1').replace(/^(\d+)\.(?= )/gm, '$1\\.'); // 纯文本粘贴的列表或引用前缀不能在刷新后意外升级为块格式。
  return node.type === 'blockquote' ? text.split('\n').map((line) => '> ' + line).join('\n') : text; // 引用的每一行都保留前缀。
}
