/** 云文档主页逻辑单元测试：验证飞书风格相对时间格式化、位置路径计算、页签筛选与多字段排序。 */
import assert from 'node:assert/strict'; // 使用严格断言。
import { test } from 'node:test'; // 使用 Node.js 原生测试运行器。
import { buildHomeDocumentList, formatLarkHomeTime } from '../src/features/documents/homeHelpers'; // 被测模块。
import type { DocItem } from '../src/types/document'; // 文档节点模型。

/** 构造测试用文档或目录节点。 */
function createDoc(partial: Partial<DocItem> & Pick<DocItem, 'id' | 'title'>): DocItem {
  return { // 返回测试文档实体。
    id: partial.id, // 编号。
    title: partial.title, // 标题。
    content: '', // 正文。
    icon: partial.isFolder ? '📁' : '📄', // 图标。
    parentId: partial.parentId ?? null, // 父目录。
    isFolder: partial.isFolder ?? false, // 是否文件夹。
    pinned: partial.pinned ?? false, // 是否置顶。
    createdAt: partial.createdAt ?? 1700000000000, // 创建时间。
    updatedAt: partial.updatedAt ?? 1700000000000, // 更新时间。
  };
}

test('云文档主页: 飞书风格相对时间格式化覆盖今天、昨天、当年与跨年', () => {
  const now = new Date(2026, 11, 30, 15, 30, 0).getTime(); // 基准时间：2026-12-30 15:30。
  const today = new Date(2026, 11, 30, 9, 5, 0).getTime(); // 今天 09:05。
  const yesterday = new Date(2026, 11, 29, 20, 59, 0).getTime(); // 昨天 20:59。
  const thisYear = new Date(2026, 6, 28, 11, 38, 0).getTime(); // 2026年7月28日 11:38。
  const lastYear = new Date(2025, 11, 16, 14, 2, 0).getTime(); // 2025年12月16日。

  assert.equal(formatLarkHomeTime(today, now), '今天 09:05'); // 今天格式。
  assert.equal(formatLarkHomeTime(yesterday, now), '昨天 20:59'); // 昨天格式。
  assert.equal(formatLarkHomeTime(thisYear, now), '7月28日 11:38'); // 同年省略年份。
  assert.equal(formatLarkHomeTime(lastYear, now), '2025年12月16日'); // 跨年展示年月日。
});

test('云文档主页: 页签过滤、位置路径、模板识别与排序正确', () => {
  const folder = createDoc({ id: 'f1', title: '研发文档', isFolder: true }); // 一级文件夹。
  const docA = createDoc({ id: 'd1', title: '工作日报', parentId: null, pinned: true, createdAt: 1000, updatedAt: 2000 }); // 根目录置顶文档。
  const docB = createDoc({ id: 'd2', title: '【模板】周报', parentId: 'f1', pinned: false, createdAt: 3000, updatedAt: 4000 }); // 子目录模板文档。
  const docList = [folder, docA, docB]; // 全量节点列表。

  const recentRows = buildHomeDocumentList({ // 最近访问页签：docA 有真实访问记录应排最前。
    documentList: docList,
    recentEntries: [{ doc: docA, visitedAt: 9000 }],
    activeTab: 'recent',
    keyword: '',
    folderFilterId: '',
    sortField: 'visitedAt',
    sortDirection: 'desc',
  });
  assert.equal(recentRows.length, 2, '列表应排除文件夹仅展示普通文档'); // 排除文件夹。
  assert.equal(recentRows[0].doc.id, 'd1', '真实访问过的文档应排在未访问文档前'); // 最近访问优先。
  assert.equal(recentRows[0].locationPath, '我的文档库'); // 根目录显示我的文档库。
  assert.equal(recentRows[1].locationPath, '研发文档'); // 子目录显示文件夹名。
  assert.equal(recentRows[1].isTemplate, true, '【模板】前缀文档应标为模板'); // 模板识别。

  const pinnedRows = buildHomeDocumentList({ // 置顶页签只展示已置顶文档。
    documentList: docList,
    recentEntries: [],
    activeTab: 'pinned',
    keyword: '',
    folderFilterId: '',
    sortField: 'updatedAt',
    sortDirection: 'desc',
  });
  assert.deepEqual(pinnedRows.map((row) => row.doc.id), ['d1']); // 仅返回置顶项。

  const filteredByFolder = buildHomeDocumentList({ // 按目录与关键词联合筛选。
    documentList: docList,
    recentEntries: [],
    activeTab: 'all',
    keyword: '周报',
    folderFilterId: 'f1',
    sortField: 'createdAt',
    sortDirection: 'asc',
  });
  assert.deepEqual(filteredByFolder.map((row) => row.doc.id), ['d2']); // 精准命中子目录模板文档。
});
