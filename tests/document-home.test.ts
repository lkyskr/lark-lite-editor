/** 云文档主页逻辑单元测试：验证飞书风格相对时间格式化、位置路径计算、页签筛选与多字段排序。 */
import assert from 'node:assert/strict'; // 使用严格断言。
import { test } from 'node:test'; // 使用 Node.js 原生测试运行器。
import { ref } from 'vue'; // 引入响应式引用供组合式函数测试。
import { buildHomeDocumentList, formatLarkHomeTime } from '../src/features/documents/homeHelpers'; // 被测主页工具模块。
import { MAX_OPENED_DOCS, useOpenedDocs } from '../src/features/documents/useOpenedDocs'; // 被测最近打开文档 Hook。
import type { DocItem, WorkspaceView } from '../src/types/document'; // 文档节点与视图模型。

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
  assert.equal(recentRows.length, 1, '最近访问必须排除未打开文档'); // 即使有更新时间也不能视为已访问。
  assert.equal(recentRows[0].doc.id, 'd1'); // 只保留有访问记录的文档。
  assert.equal(recentRows[0].locationPath, '我的文档库'); // 根目录显示我的文档库。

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

  assert.equal(filteredByFolder[0].locationPath, '研发文档'); // 全部文档仍显示未访问的子目录文档。
  assert.equal(filteredByFolder[0].isTemplate, true); // 验证未访问的模板仍能识别。

  const docWithBody = createDoc({ // 构造含正文的测试文档验证 DOC-02 正文检索与名称排序。
    id: 'd3',
    title: '架构设计',
    parentId: 'f1',
    createdAt: 5000,
    updatedAt: 6000,
  });
  docWithBody.content = '<p>本方案采用 SQLite WAL 模式持久化</p>'; // 写入本地富文本正文。
  const extendedList = [folder, docA, docB, docWithBody]; // 扩展测试文档集。

  const bodyLocalHits = buildHomeDocumentList({ // 验证本地正文纯文本命中（忽略 HTML 标签）。
    documentList: extendedList,
    recentEntries: [],
    activeTab: 'all',
    keyword: 'WAL',
    folderFilterId: '',
    sortField: 'title',
    sortDirection: 'asc',
  });
  assert.deepEqual(bodyLocalHits.map((row) => row.doc.id), ['d3'], '主页筛选应命中已加载文档正文'); // 校验本地正文命中。

  const bodyRemoteHits = buildHomeDocumentList({ // 验证服务端全文检索命中编号集合合并生效。
    documentList: extendedList,
    recentEntries: [],
    activeTab: 'all',
    keyword: '远端正文词',
    folderFilterId: 'f1',
    sortField: 'title',
    sortDirection: 'asc',
    matchedContentIds: new Set(['d2']),
  });
  assert.deepEqual(bodyRemoteHits.map((row) => row.doc.id), ['d2'], '主页筛选应合并服务端正文命中结果与目录条件'); // 校验服务端正文命中。

  const titleAscRows = buildHomeDocumentList({ // 验证按名称升序排序（DOC-02）。
    documentList: [
      createDoc({ id: 'n1', title: 'Beta 方案', updatedAt: 100 }),
      createDoc({ id: 'n2', title: 'Alpha 方案', updatedAt: 200 }),
      createDoc({ id: 'n3', title: 'Gamma 方案', updatedAt: 300 }),
    ],
    recentEntries: [],
    activeTab: 'all',
    keyword: '',
    folderFilterId: '',
    sortField: 'title',
    sortDirection: 'asc',
  });
  assert.deepEqual(titleAscRows.map((row) => row.doc.id), ['n2', 'n1', 'n3'], '名称升序应按自然序排列'); // 校验名称升序。

  const titleDescRows = buildHomeDocumentList({ // 验证按名称降序排序（DOC-02）。
    documentList: [
      createDoc({ id: 'n1', title: 'Beta 方案', updatedAt: 100 }),
      createDoc({ id: 'n2', title: 'Alpha 方案', updatedAt: 200 }),
      createDoc({ id: 'n3', title: 'Gamma 方案', updatedAt: 300 }),
    ],
    recentEntries: [],
    activeTab: 'all',
    keyword: '',
    folderFilterId: '',
    sortField: 'title',
    sortDirection: 'desc',
  });
  assert.deepEqual(titleDescRows.map((row) => row.doc.id), ['n3', 'n1', 'n2'], '名称降序应按逆自然序排列'); // 校验名称降序。
});

test('NAV-04: 最近打开文档去重置顶、最多保留 6 项且关闭单项和全部不影响原文档', () => {
  const storageMap = new Map<string, string>(); // 隔离模拟 localStorage 内存存储。
  const prevStorage = (globalThis as { localStorage?: Storage }).localStorage; // 备份原有全局存储对象。
  (globalThis as { localStorage: Storage }).localStorage = { // 注入轻量内存版 localStorage。
    get length() { // 返回键数量。
      return storageMap.size; // 读取映射大小。
    },
    clear() { // 清空存储。
      storageMap.clear(); // 清除所有键值。
    },
    getItem(key: string) { // 读取单项。
      return storageMap.has(key) ? (storageMap.get(key) ?? null) : null; // 不存在返回 null。
    },
    key(index: number) { // 按下标读取键名。
      return Array.from(storageMap.keys())[index] ?? null; // 返回对应键或 null。
    },
    removeItem(key: string) { // 移除单项。
      storageMap.delete(key); // 删除键。
    },
    setItem(key: string, value: string) { // 写入单项。
      storageMap.set(key, String(value)); // 保存字符串值。
    },
  };

  try { // 执行断言并确保结束后恢复全局存储。
    const docList = Array.from({ length: 8 }, (_, idx) => { // 构造 8 篇测试文档以验证 6 项上限。
      return createDoc({ id: `doc-${idx + 1}`, title: `文档 ${idx + 1}` }); // 生成独立编号文档。
    });
    const docsRef = ref<DocItem[]>(docList); // 全量目录响应式引用。
    const activeDocIdRef = ref('doc-1'); // 当前激活文档引用。
    const activeViewRef = ref<WorkspaceView>('editor'); // 当前处于编辑器视图。
    const opened = useOpenedDocs(docsRef, activeDocIdRef, activeViewRef); // 创建最近打开 Hook 实例。

    for (const doc of docList) { // 依次打开 8 篇文档。
      opened.recordOpenedDoc(doc.id); // 记录已打开文档。
    }
    assert.equal(opened.railOpenedDocList.value.length, MAX_OPENED_DOCS, '最多保留 6 条最近打开记录'); // 校验上限为 6。
    assert.deepEqual( // 校验保留的是最近打开的 6 篇且按倒序排列。
      opened.railOpenedDocList.value.map((item) => item.id),
      ['doc-8', 'doc-7', 'doc-6', 'doc-5', 'doc-4', 'doc-3'],
    );

    opened.recordOpenedDoc('doc-5'); // 重新打开列表中已有的 doc-5。
    assert.equal(opened.railOpenedDocList.value[0].id, 'doc-5', '重新打开后应置顶'); // 校验置顶。
    assert.equal(opened.railOpenedDocList.value.filter((item) => item.id === 'doc-5').length, 1, '不应重复出现'); // 校验去重。

    let switchedId = ''; // 记录自动切换到的目标文档编号。
    activeDocIdRef.value = 'doc-5'; // 模拟当前正在编辑 doc-5。
    opened.handleCloseOpenedDoc('doc-5', (nextId) => { // 关闭当前文档记录。
      switchedId = nextId; // 记录回调目标。
    });
    assert.equal(switchedId, 'doc-8', '关闭当前文档记录后应切换到下一篇'); // 校验自动切换。
    assert.equal(docsRef.value.some((item) => item.id === 'doc-5'), true, '关闭记录不应删除原文档'); // 校验原文档完好。

    opened.handleCloseAllOpenedDocs(); // 清空全部快捷记录。
    assert.equal(opened.railOpenedDocList.value.length, 0, '批量关闭后快捷列表应为空'); // 校验清空结果。
    assert.equal(docsRef.value.length, 8, '批量关闭快捷记录不影响目录中的原文档'); // 校验目录不变。
  } finally { // 恢复全局 localStorage 引用。
    if (prevStorage === undefined) { // 原先不存在则删除。
      delete (globalThis as { localStorage?: Storage }).localStorage; // 清理测试注入。
    } else { // 原先存在则还原。
      (globalThis as { localStorage?: Storage }).localStorage = prevStorage; // 还原引用。
    }
  }
});
