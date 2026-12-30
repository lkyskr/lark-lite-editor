/** 从已保存正文中按稳定文档 ID 查找反向链接，仅返回来源摘要，不返回整篇正文。 */
import { getDb } from '../../db/connection'; // 读取当前连接，不创建持久化索引或改变旧库格式。
import { stripHtmlToPlainText } from './search'; // 摘要与全文搜索使用相同的常见实体和空白处理。

/** 单个来源文档及该文档内的引用上下文。 */
export interface BacklinkSource {
  id: string; // 来源文档稳定 ID，用于跳转。
  title: string; // 来源最新标题，不依赖引用标签中缓存的名字。
  icon: string; // 来源图标。
  updatedAt: number; // 来源保存时间，单位毫秒。
  referenceCount: number; // 来源内指向目标文档或章节的引用总数。
  contexts: string[]; // 最多 3 段纯文本摘要，每段最多约 160 个字符。
}

/** value 为 HTML 属性值；还原命名及数字实体后才能与内部协议精确比较。 */
function decodeAttribute(value: string): string {
  return value.replace(/&#(x[0-9a-f]+|\d+);?/gi, (_whole, code: string) => {
    const point = code.toLowerCase().startsWith('x') ? parseInt(code.slice(1), 16) : Number(code); // 数字实体可为十进制或十六进制。
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : ''; // 非 Unicode 码点不进入链接解析。
  }).replace(/&quot;/gi, '"').replace(/&apos;|&#39;/gi, "'")
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&'); // 最后还原 &，不重复解码转义文本。
}

/**
 * 分页读取引用 targetId 的其他有效文档，文档级去重并稳定排序。
 * @param targetId 目标普通文档 ID，读取轻量字段核对其有效性。
 * @param offset 从零开始的来源文档偏移量，路由限制为非负安全整数。
 * @returns 最多 20 个来源摘要及是否有下一页；目标不存在、已删除或为文件夹时返回 null。
 */
export function listBacklinks(targetId: string, offset = 0): { items: BacklinkSource[]; hasMore: boolean } | null {
  if (!getDb().prepare('SELECT id FROM documents WHERE id=? AND deleted_at IS NULL AND is_folder=0').get(targetId)) {
    return null; // 只读取目标有效性，不为列表请求加载目标正文。
  }
  const resultList: BacklinkSource[] = []; // 最多保留 21 个来源，第 21 个仅用于判断后续页。
  let matchedCount = 0; // 对精确匹配后的来源计数，不能在字符串粗筛前分页。
  const rows = getDb().prepare(`SELECT id,title,icon,updated_at,content FROM documents
    WHERE deleted_at IS NULL AND is_folder=0 AND id<>? AND instr(content,'lark-doc://')>0
    ORDER BY updated_at DESC,id`).iterate(targetId); // 按行读取候选正文，避免批量复制整库正文。
  for (const row of rows) {
    const html = String(row.content).replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ''); // 排除不属于正文的注释及脚本样式。
    const contexts: string[] = []; // 当前来源最多返回 3 个引用上下文，减少响应大小。
    let referenceCount = 0; // 同一来源只展示一行，但保留真实引用次数。
    const anchorPattern = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi; // 编辑器持久化 HTML 的语义链接节点。
    for (const match of html.matchAll(anchorPattern)) {
      const attribute = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(match[1]!); // 不把 data-href 或普通文字当成真实链接。
      const href = decodeAttribute(attribute?.[1] ?? attribute?.[2] ?? attribute?.[3] ?? ''); // 解析实体编码的属性。
      if (!href.startsWith('lark-doc://')) {
        continue;
      }
      try {
        const linkedId = decodeURIComponent(href.slice('lark-doc://'.length).split('#')[0]!).trim(); // 章节锚点不改变文档归属。
        if (linkedId !== targetId) {
          continue; // 精确匹配，拒绝前缀相同或仅文本中出现的目标 ID。
        }
      } catch {
        continue; // 损坏的 URL 编码不影响其他有效引用。
      }
      referenceCount++;
      if (contexts.length < 3) {
        const index = match.index ?? 0; // 当前链接在来源 HTML 中的位置，单位为字符串字符。
        const before = stripHtmlToPlainText(html.slice(Math.max(0, index - 320), index)).slice(-48); // 引用前最多 48 字符。
        const label = stripHtmlToPlainText(match[2] ?? '').slice(0, 64); // 引用标签最多 64 字符，始终以纯文本返回。
        const after = stripHtmlToPlainText(html.slice(index + match[0].length, index + match[0].length + 320)).slice(0, 48); // 引用后最多 48 字符。
        contexts.push(`${before} ${label} ${after}`.trim()); // 不将来源 HTML 或链接属性传给界面渲染。
      }
    }
    if (!referenceCount || matchedCount++ < offset) {
      continue; // 无真实链接的粗筛候选及前序页来源不进入结果。
    }
    resultList.push({ id: String(row.id), title: String(row.title), icon: String(row.icon),
      updatedAt: Number(row.updated_at), referenceCount, contexts });
    if (resultList.length > 20) {
      break; // 已知存在下一页，停止读取后续正文。
    }
  }
  return { items: resultList.slice(0, 20), hasMore: resultList.length > 20 };
}
