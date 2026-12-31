/** 云文档主页数据处理工具：提供飞书风格相对时间格式化、目录路径解析与页签筛选排序。 */
import type { DocItem } from '../../types/document'; // 引入文档与文件夹实体类型。
import { getFolderOptions } from './folderOptions'; // 复用完整目录路径计算。

const TEMPLATE_TITLE_PREFIX = '【模板】'; // 自定义模板文档标题前缀。

/** 云文档主页支持的一级视图页签。 */
export type HomeTabType = 'recent' | 'all' | 'pinned';

/** 云文档主页支持的排序字段（DOC-02 增加按名称排序）。 */
export type HomeSortField = 'visitedAt' | 'updatedAt' | 'createdAt' | 'title';

/** 云文档主页排序方向。 */
export type HomeSortDirection = 'desc' | 'asc';

/** 列表与网格视图展示的单条文档行模型。 */
export interface HomeDocumentRow {
  doc: DocItem; // 原始文档实体。
  locationPath: string; // 所属目录路径，根目录显示「我的文档库」。
  visitedAt: number; // 最近访问时间戳（毫秒），未访问过则回退到 updatedAt。
  hasVisitedRecord: boolean; // 是否存在真实最近访问记录。
  isTemplate: boolean; // 是否为自定义模板文档。
}

/** 构建主页文档列表的入参。 */
export interface HomeDocumentQueryParams {
  documentList: DocItem[]; // 工作区全量未删除节点（含目录与文档）。
  recentEntries: Array<{ doc: DocItem; visitedAt: number }>; // 最近浏览记录列表。
  activeTab: HomeTabType; // 当前选中的页签。
  keyword: string; // 可选标题、正文或目录搜索关键词。
  folderFilterId: string; // 可选所属目录过滤（空字符串表示全部，'__ROOT__' 表示根目录）。
  sortField: HomeSortField; // 排序字段。
  sortDirection: HomeSortDirection; // 排序方向。
  matchedContentIds?: ReadonlySet<string>; // 可选由服务端全文搜索返回的正文命中文档编号集合（DOC-02）。
}

/** 将数字补足为两位字符串。 */
function padTwoDigits(value: number): string {
  return value < 10 ? `0${value}` : String(value); // 小于 10 前补 0。
}

/**
 * 将时间戳格式化为飞书云文档风格时间文本：
 * 今天显示「今天 HH:mm」，昨天显示「昨天 HH:mm」，同年显示「M月D日 HH:mm」，跨年显示「YYYY年M月D日」。
 */
export function formatLarkHomeTime(timestampMs: number, nowMs: number = Date.now()): string {
  const date = new Date(timestampMs); // 目标时间对象。
  const now = new Date(nowMs); // 基准当前时间对象。
  const hhmm = `${padTwoDigits(date.getHours())}:${padTwoDigits(date.getMinutes())}`; // 时分文本。

  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime(); // 今天零点时间戳。
  const yesterdayStart = todayStart - 24 * 60 * 60 * 1000; // 昨天零点时间戳。

  if (timestampMs >= todayStart && timestampMs < todayStart + 24 * 60 * 60 * 1000) { // 属于今天。
    return `今天 ${hhmm}`; // 飞书风格今天时间。
  }
  if (timestampMs >= yesterdayStart && timestampMs < todayStart) { // 属于昨天。
    return `昨天 ${hhmm}`; // 飞书风格昨天时间。
  }
  if (date.getFullYear() === now.getFullYear()) { // 同一年内。
    return `${date.getMonth() + 1}月${date.getDate()}日 ${hhmm}`; // 省略年份。
  }
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`; // 跨年展示完整年月日。
}

/** 去除 HTML 标签以提取可匹配的纯文本正文片段（供主页本地关键词检索兜底）。 */
function stripHtmlToPlainText(html: string): string {
  if (!html) { // 空正文直接返回空串。
    return ''; // 避免无意义正则处理。
  }
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); // 移除标签并折叠空白。
}

/** 按页签、关键词、所属目录和排序规则构建云文档主页展示列表。 */
export function buildHomeDocumentList(params: HomeDocumentQueryParams): HomeDocumentRow[] {
  const {
    documentList, // 全量目录与文档。
    recentEntries, // 最近访问记录。
    activeTab, // 当前页签。
    keyword, // 关键词。
    folderFilterId, // 目录过滤。
    sortField, // 排序字段。
    sortDirection, // 排序方向。
    matchedContentIds, // 服务端全文搜索命中的文档编号集合。
  } = params;

  const folderPathMap = new Map<string, string>(); // 目录编号到完整路径映射。
  for (const option of getFolderOptions(documentList)) { // 复用统一目录路径生成器。
    folderPathMap.set(option.value, option.label); // 登记完整路径。
  }

  const visitedMap = new Map<string, number>(); // 文档编号到最近访问时间映射。
  for (const entry of recentEntries) { // 遍历最近浏览记录。
    visitedMap.set(entry.doc.id, entry.visitedAt); // 记录访问时间戳。
  }

  const trimmedKeyword = keyword.trim().toLowerCase(); // 规范化搜索关键词。
  const rowList: HomeDocumentRow[] = []; // 收集符合条件的文档行。

  for (const item of documentList) { // 遍历全部节点。
    if (item.isFolder) { // 主页列表仅展示普通文档。
      continue; // 跳过文件夹。
    }
    if (activeTab === 'pinned' && !item.pinned) { // 置顶页签只展示已置顶文档。
      continue; // 过滤未置顶项。
    }
    if (folderFilterId === '__ROOT__' && item.parentId !== null) { // 仅看根目录文档。
      continue; // 过滤子目录文档。
    }
    if (folderFilterId && folderFilterId !== '__ROOT__' && item.parentId !== folderFilterId) { // 按指定目录过滤。
      continue; // 过滤非目标目录文档。
    }
    const locationPath = item.parentId ? (folderPathMap.get(item.parentId) ?? '我的文档库') : '我的文档库'; // 计算所在位置名称。
    if (trimmedKeyword) { // 关键词匹配标题、所在目录路径或正文（含服务端全文检索结果 DOC-02）。
      const titleMatched = (item.title || '无标题文档').toLowerCase().includes(trimmedKeyword); // 标题匹配。
      const pathMatched = locationPath.toLowerCase().includes(trimmedKeyword); // 目录路径匹配。
      const remoteContentMatched = Boolean(matchedContentIds?.has(item.id)); // 服务端全文索引命中。
      const localContentMatched = !remoteContentMatched && Boolean(item.content) // 内存已加载正文兜底匹配。
        && stripHtmlToPlainText(item.content).toLowerCase().includes(trimmedKeyword); // 去除 HTML 标签后比对。
      if (!titleMatched && !pathMatched && !remoteContentMatched && !localContentMatched) { // 均未命中时过滤。
        continue; // 过滤不相关项。
      }
    }
    const recordedVisit = visitedMap.get(item.id); // 读取真实访问时间。
    if (activeTab === 'recent' && recordedVisit === undefined) { // 最近访问只列真实打开过的文档。
      continue; // 未访问的文档仍可从全部或置顶查找。
    }
    rowList.push({ // 组装主页展示行。
      doc: item, // 文档实体。
      locationPath, // 位置路径。
      visitedAt: recordedVisit ?? item.updatedAt, // 无访问记录时回退最近更新时间。
      hasVisitedRecord: recordedVisit !== undefined, // 标记是否有真实访问记录。
      isTemplate: (item.title || '').startsWith(TEMPLATE_TITLE_PREFIX), // 标记模板文档。
    });
  }

  const factor = sortDirection === 'asc' ? 1 : -1; // 升降序乘子。
  rowList.sort((left, right) => { // 执行确定性排序。
    if (activeTab === 'recent' && sortField === 'visitedAt' && left.hasVisitedRecord !== right.hasVisitedRecord) { // 最近访问页签优先显示真实访问过的文档。
      return left.hasVisitedRecord ? -1 : 1; // 已访问项排前。
    }
    if (sortField === 'title') { // 按文档名称中文自然排序（DOC-02）。
      const leftTitle = left.doc.title || '无标题文档'; // 左侧展示名称。
      const rightTitle = right.doc.title || '无标题文档'; // 右侧展示名称。
      const cmp = leftTitle.localeCompare(rightTitle, 'zh-CN'); // 按中文拼音/字符顺序比较。
      if (cmp !== 0) { // 名称不同时按当前方向排序。
        return cmp * factor; // 返回方向校正后的比较结果。
      }
      return right.doc.updatedAt - left.doc.updatedAt; // 同名文档按最近更新时间倒序稳定排布。
    }
    const leftVal = sortField === 'visitedAt' ? left.visitedAt : sortField === 'createdAt' ? left.doc.createdAt : left.doc.updatedAt; // 左侧排序值。
    const rightVal = sortField === 'visitedAt' ? right.visitedAt : sortField === 'createdAt' ? right.doc.createdAt : right.doc.updatedAt; // 右侧排序值。
    if (leftVal !== rightVal) { // 主排序字段不等。
      return (leftVal - rightVal) * factor; // 按方向排序。
    }
    return (left.doc.updatedAt - right.doc.updatedAt) * factor; // 次级按更新时间稳定排序。
  });

  return rowList; // 返回最终列表。
}
