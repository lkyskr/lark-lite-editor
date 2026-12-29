import type { DocItem } from '../../types/document'; // 引入文档项类型

/**
 * 内部文档与标题引用链接协议前缀（基于稳定文档 ID，重命名或移动目录后仍可跳转）
 */
export const DOC_REF_PROTOCOL = 'lark-doc://'; // 导出内部引用协议前缀

/**
 * 解析后的内部引用目标结构
 */
export interface ParsedDocRef { // 导出引用解析结果接口
  docId: string; // 目标文档 ID
  headingText: string | null; // 可选目标标题纯文本
} // 接口结束

/**
 * 从 HTML 正文中提取的标题条目结构
 */
export interface ExtractedDocHeading { // 导出提取标题项接口
  level: number; // 标题级别（1~3）
  text: string; // 标题纯文本内容
} // 接口结束

/**
 * 构造文档或文档章节的内部引用链接 href
 */
export function buildDocRefHref(docId: string, headingText?: string | null): string { // 导出链接构造函数
  const cleanId = encodeURIComponent(docId.trim()); // 编码文档 ID
  const cleanHeading = headingText?.trim(); // 清洗标题文本
  if (!cleanHeading) return `${DOC_REF_PROTOCOL}${cleanId}`; // 仅引用文档
  return `${DOC_REF_PROTOCOL}${cleanId}#${encodeURIComponent(cleanHeading)}`; // 引用文档指定章节标题
} // 构造函数结束

/**
 * 解析内部引用链接 href，非内部引用链接返回 null
 */
export function parseDocRefHref(href: string | null | undefined): ParsedDocRef | null { // 导出链接解析函数
  if (!href || !href.startsWith(DOC_REF_PROTOCOL)) return null; // 非本协议返回 null
  const body = href.slice(DOC_REF_PROTOCOL.length); // 截去协议前缀
  const hashIdx = body.indexOf('#'); // 查找章节锚点分隔符
  try { // 容错解码 URL 编码字符
    if (hashIdx < 0) { // 无章节锚点
      const docId = decodeURIComponent(body).trim(); // 解码文档 ID
      return docId ? { docId, headingText: null } : null; // 返回结果
    } // 无锚点结束
    const docId = decodeURIComponent(body.slice(0, hashIdx)).trim(); // 解码文档 ID
    const headingText = decodeURIComponent(body.slice(hashIdx + 1)).trim() || null; // 解码标题文本
    return docId ? { docId, headingText } : null; // 返回结果
  } catch { // 非法编码返回 null
    return null; // 异常兜底
  } // 捕获结束
} // 解析函数结束

/**
 * 去除 HTML 标签并还原常见实体，提取纯文本
 */
function stripInlineHtml(raw: string): string { // 定义轻量标签清洗函数
  return raw // 链式替换
    .replace(/<[^>]+>/g, '') // 移除内联标签
    .replace(/&nbsp;/g, ' ') // 还原空格
    .replace(/&amp;/g, '&') // 还原与号
    .replace(/&lt;/g, '<') // 还原小于号
    .replace(/&gt;/g, '>') // 还原大于号
    .replace(/&quot;/g, '"') // 还原双引号
    .replace(/&#39;/g, "'") // 还原单引号
    .replace(/\s+/g, ' ') // 合并多余空白
    .trim(); // 去除首尾空白
} // 清洗函数结束

/**
 * 从文档正文 HTML 中提取全部 H1~H3 标题列表（前后端通用纯函数，便于搜索章节与单元测试）
 */
export function extractHeadingsFromHtml(html: string): ExtractedDocHeading[] { // 导出标题提取函数
  if (!html) return []; // 空正文返回空数组
  const list: ExtractedDocHeading[] = []; // 结果数组
  const regex = /<h([1-3])(?:\s[^>]*)?>([\s\S]*?)<\/h\1>/gi; // 匹配 h1/h2/h3 标签
  let match: RegExpExecArray | null = regex.exec(html); // 首次匹配
  while (match !== null) { // 循环提取
    const level = Number(match[1]); // 标题级别
    const text = stripInlineHtml(match[2] ?? ''); // 提取纯文本
    if (text) list.push({ level, text }); // 忽略空标题
    match = regex.exec(html); // 下一次匹配
  } // 循环结束
  return list; // 返回标题列表
} // 标题提取结束

/**
 * 根据解析出的目标 docId 在正常文档与回收站中解析跳转状态（区分正常、已进回收站、已彻底删除）
 */
export function resolveDocRefTarget(
  refTarget: ParsedDocRef, // 解析后的引用目标
  activeDocs: DocItem[], // 当前未删除文档列表
  trashDocs: DocItem[] = [], // 可选回收站文档列表
):
  | { status: 'ok'; doc: DocItem }
  | { status: 'trashed'; doc: DocItem }
  | { status: 'missing' } { // 导出目标解析函数
  const active = activeDocs.find((d) => !d.isFolder && d.id === refTarget.docId); // 在正常文档中按 ID 查找（重命名/移动不受影响）
  if (active) return { status: 'ok', doc: active }; // 命中正常文档

  const trashed = trashDocs.find((d) => !d.isFolder && d.id === refTarget.docId); // 在回收站中查找
  if (trashed) return { status: 'trashed', doc: trashed }; // 命中回收站文档

  return { status: 'missing' }; // 已被彻底删除或不存在
} // 目标解析结束
