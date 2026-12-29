/** 处理文档检索、纯文本提取和摘要排序。 */
import { listDocuments } from './queries'; // 搜索仅覆盖未删除节点。

/**
 * 全文搜索单条命中结果结构（M04）
 */
export interface SearchHit { // 导出全文搜索命中项接口
  id: string; // 命中节点 ID
  title: string; // 节点标题
  icon: string; // 节点图标
  isFolder: boolean; // 是否为文件夹
  parentId: string | null; // 父目录 ID
  updatedAt: number; // 更新时间戳
  matchedInTitle: boolean; // 是否在标题中命中
  matchedInContent: boolean; // 是否在正文中命中
  snippet: string; // 正文命中上下文摘要（纯文本，已剥离 HTML 标签）
} // 搜索命中项接口结束

/**
 * 将 HTML 正文剥离全部标签并还原常见实体，避免全文检索误命中 HTML 标签名或属性（M04）
 */
export function stripHtmlToPlainText(html: string): string { // 导出纯文本提取函数
  return html // 链式清洗 HTML
    .replace(/<[^>]+>/g, ' ') // 移除全部 HTML 标签
    .replace(/&nbsp;/g, ' ') // 还原不换行空格
    .replace(/&amp;/g, '&') // 还原与号
    .replace(/&lt;/g, '<') // 还原小于号
    .replace(/&gt;/g, '>') // 还原大于号
    .replace(/&quot;/g, '"') // 还原双引号
    .replace(/&#39;/g, "'") // 还原单引号
    .replace(/\s+/g, ' ') // 合并多余空白
    .trim(); // 去除首尾空格
} // 纯文本提取函数结束

/**
 * 在未删除节点中执行标题与正文全文检索（支持中文短语、命中摘要，排除 HTML 标签与回收站 M04）
 */
export function searchDocuments(rawQuery: string): SearchHit[] { // 导出全文检索函数
  const query = rawQuery.trim(); // 去除首尾空白
  if (!query) return []; // 空关键词返回空数组
  const lowerQuery = query.toLowerCase(); // 统一小写用于大小写不敏感匹配

  const activeDocs = listDocuments(); // 仅读取未移入回收站的正常节点（自动排除回收站）
  const hits: SearchHit[] = []; // 收集命中列表

  for (const doc of activeDocs) { // 遍历全部未删除节点
    const titleMatched = doc.title.toLowerCase().includes(lowerQuery); // 检测标题是否命中
    const plainText = doc.isFolder ? '' : stripHtmlToPlainText(doc.content); // 提取纯文本正文（排除 HTML 标签）
    const lowerText = plainText.toLowerCase(); // 转小写检索
    const contentIdx = doc.isFolder ? -1 : lowerText.indexOf(lowerQuery); // 查找中文/英文短语首次命中位置
    const contentMatched = contentIdx >= 0; // 判断正文是否命中

    if (!titleMatched && !contentMatched) continue; // 标题和正文均未命中则跳过

    let snippet = ''; // 生成正文命中上下文摘要
    if (contentMatched) { // 正文命中时截取关键词前后文
      const start = Math.max(0, contentIdx - 32); // 前置上下文起点
      const end = Math.min(plainText.length, contentIdx + query.length + 48); // 后置上下文终点
      const prefix = start > 0 ? '...' : ''; // 头部省略号
      const suffix = end < plainText.length ? '...' : ''; // 尾部省略号
      snippet = `${prefix}${plainText.slice(start, end)}${suffix}`; // 拼接命中摘要
    } else if (!doc.isFolder && plainText.length > 0) { // 仅标题命中时展示正文开头摘要
      snippet = plainText.length > 72 ? `${plainText.slice(0, 72)}...` : plainText; // 截断开头摘要
    } // 摘要分支结束

    hits.push({ // 推入命中项
      id: doc.id, // 节点 ID
      title: doc.title, // 标题
      icon: doc.icon, // 图标
      isFolder: doc.isFolder, // 文件夹标记
      parentId: doc.parentId, // 父目录 ID
      updatedAt: doc.updatedAt, // 更新时间
      matchedInTitle: titleMatched, // 标题命中标记
      matchedInContent: contentMatched, // 正文命中标记
      snippet, // 命中摘要
    }); // 推入结束
  } // 遍历结束

  hits.sort((a, b) => { // 排序：标题命中优先 -> 最近更新优先
    if (a.matchedInTitle !== b.matchedInTitle) return a.matchedInTitle ? -1 : 1; // 标题命中排前面
    return b.updatedAt - a.updatedAt; // 同级按最近更新倒序
  }); // 排序结束

  return hits; // 返回排序后的检索结果
} // 全文检索函数结束
