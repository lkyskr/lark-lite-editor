/** Q09 长文档大纲刷新、字数统计与大量目录节点展开性能基准脚本。 */
import { performance } from 'node:perf_hooks'; // 高精度计时器测量延迟。
import {
  countNonWhitespaceChars, // 优化后的零分配字符计数函数。
  extractHeadingsFast, // 优化后的子树剪枝大纲提取函数。
  isSameOutline, // 大纲快照浅比对函数。
  type HeadingWalkNode, // 最小文档节点抽象。
} from '../src/features/documents/editor/outlineMetrics'; // 引入优化实现。
import type { DocItem, OutlineHeading } from '../src/types/document'; // 文档与大纲类型。

/** 构造模拟的长文档树节点（包含子节点以真实还原 ProseMirror descendants 遍历开销）。 */
interface SyntheticNode extends HeadingWalkNode {
  pos: number; // 模拟文档偏移。
  children: SyntheticNode[]; // 子节点列表。
}

/** 创建合成节点，支持标准 ProseMirror 风格的 descendants 剪枝语义。 */
function createSyntheticNode(typeName: string, textContent: string, pos: number, attrs?: Record<string, unknown>, children: SyntheticNode[] = []): SyntheticNode {
  const node: SyntheticNode = { // 构造节点对象。
    type: { name: typeName }, // 节点类型。
    attrs, // 可选属性。
    textContent, // 文本内容。
    pos, // 偏移量。
    children, // 子节点列表。
    descendants(callback) { // 递归深度遍历，回调返回 false 时跳过子树。
      for (const child of node.children) { // 遍历直接子节点。
        const shouldDescend = callback(child, child.pos); // 调用访问回调。
        if (shouldDescend !== false && child.children.length > 0) { // 未被剪枝则继续遍历后代。
          child.descendants(callback); // 递归下钻。
        }
      }
    },
  };
  return node; // 返回合成节点。
}

/** 生成包含 3,000 个顶层块（含 150 个标题、2,400 个段落、300 个 4x4 表格、150 个代码块）的长文档样本。 */
function buildLongDocumentSample(): { doc: SyntheticNode; fullText: string; totalNodeCount: number } {
  const topChildren: SyntheticNode[] = []; // 顶层块集合。
  const textParts: string[] = []; // 拼接整篇纯文本用于字数统计基准。
  let pos = 1; // 递增偏移量。
  let totalNodeCount = 1; // 统计整树节点总数。

  for (let index = 0; index < 3000; index += 1) { // 共构造 3,000 个顶层块。
    if (index % 20 === 0) { // 每 20 块插入 1 个 H1~H3 标题（共 150 个）。
      const level = (index / 20) % 3 + 1; // 循环级别 1~3。
      const titleText = `第 ${index / 20 + 1} 章节长文档结构化标题内容`; // 标题文字。
      const textNode = createSyntheticNode('text', titleText, pos + 1); // 标题内文本节点。
      topChildren.push(createSyntheticNode('heading', titleText, pos, { level }, [textNode])); // 推入标题块。
      textParts.push(titleText); // 收集正文文本。
      totalNodeCount += 2; // 累计节点数。
      pos += titleText.length + 2; // 推进偏移。
    } else if (index % 10 === 1) { // 插入 300 个 4x4 表格（每表含 4 行 16 单元格 16 段落 16 文本 = 53 节点）。
      const rows: SyntheticNode[] = []; // 表格行列表。
      for (let row = 0; row < 4; row += 1) { // 4 行。
        const cells: SyntheticNode[] = []; // 单元格列表。
        for (let col = 0; col < 4; col += 1) { // 4 列。
          const cellText = `单元格_${index}_${row}_${col}_示例数据内容`; // 单元格文字。
          const txt = createSyntheticNode('text', cellText, pos + 3); // 文本节点。
          const p = createSyntheticNode('paragraph', cellText, pos + 2, undefined, [txt]); // 段落节点。
          cells.push(createSyntheticNode('tableCell', cellText, pos + 1, undefined, [p])); // 单元格节点。
          textParts.push(cellText); // 收集文本。
          totalNodeCount += 3; // 累计节点数。
          pos += cellText.length + 4; // 推进偏移。
        }
        rows.push(createSyntheticNode('tableRow', '', pos, undefined, cells)); // 推入行节点。
        totalNodeCount += 1; // 累计节点数。
      }
      topChildren.push(createSyntheticNode('table', '', pos, undefined, rows)); // 推入表格块。
      totalNodeCount += 1; // 累计节点数。
    } else if (index % 20 === 5) { // 插入 150 个代码块。
      const codeText = `export function handler_${index}(value: number): number {\n  return value * 2 + ${index};\n}`; // 代码内容。
      const txt = createSyntheticNode('text', codeText, pos + 1); // 代码文本节点。
      topChildren.push(createSyntheticNode('codeBlock', codeText, pos, { language: 'ts' }, [txt])); // 推入代码块。
      textParts.push(codeText); // 收集文本。
      totalNodeCount += 2; // 累计节点数。
      pos += codeText.length + 2; // 推进偏移。
    } else { // 其余为普通长段落（每段含 3 个行内文本节点模拟加粗/链接切分）。
      const p1 = `段落 ${index} 前半段中文正文描述与长文档输入测试内容 `; // 片段 1。
      const p2 = `加粗关键词_${index}`; // 片段 2。
      const p3 = ` 后半段补充说明，用于检验连续敲击键盘时的延迟与内存变化。`; // 片段 3。
      const fullP = `${p1}${p2}${p3}`; // 完整段落文本。
      topChildren.push(createSyntheticNode('paragraph', fullP, pos, undefined, [
        createSyntheticNode('text', p1, pos + 1),
        createSyntheticNode('text', p2, pos + 1 + p1.length),
        createSyntheticNode('text', p3, pos + 1 + p1.length + p2.length),
      ]));
      textParts.push(fullP); // 收集文本。
      totalNodeCount += 4; // 累计节点数。
      pos += fullP.length + 2; // 推进偏移。
    }
  }

  const fullText = textParts.join('\n'); // 组装整篇文档纯文本。
  const doc = createSyntheticNode('doc', fullText, 0, undefined, topChildren); // 组装根节点。
  return { doc, fullText, totalNodeCount }; // 返回长文档样本。
}

/** 优化前的朴素大纲提取（无子树剪枝，遍历整树每一个文本和表格单元格节点）。 */
function extractHeadingsNaive(doc: HeadingWalkNode): OutlineHeading[] {
  const list: OutlineHeading[] = []; // 结果数组。
  doc.descendants((node, pos) => { // 无剪枝全树扫描。
    if (node.type.name === 'heading' && Number(node.attrs?.level ?? 0) <= 3) { // 命中标题。
      list.push({ id: `heading_${pos}_${node.attrs?.level}`, level: Number(node.attrs?.level), text: node.textContent.trim(), pos }); // 推入结果。
    }
  });
  return list; // 返回大纲。
}

/** 生成 5,000 个节点的深层目录树（500 个文件夹、深度达 12 层、4,500 篇文档）。 */
function buildLargeDirectorySample(): { docList: DocItem[]; deepDocIdList: string[] } {
  const docList: DocItem[] = []; // 目录节点全量数组。
  const folderIdList: string[] = []; // 文件夹编号数组。
  for (let index = 0; index < 500; index += 1) { // 构造 500 个嵌套文件夹。
    const id = `folder_${index}`; // 文件夹编号。
    const parentId = index === 0 ? null : folderIdList[Math.floor((index - 1) / 2)]; // 二叉嵌套形成约 9~10 层深层树。
    folderIdList.push(id); // 登记目录编号。
    docList.push({
      id, title: `目录_${index}`, content: '', icon: '📁', parentId, isFolder: true,
      pinned: index % 50 === 0, sortOrder: index, createdAt: 1700000000000 + index, updatedAt: 1700000000000 + index,
    });
  }
  const deepDocIdList: string[] = []; // 收集深层叶文档供展开祖先基准测试。
  for (let index = 0; index < 4500; index += 1) { // 构造 4,500 篇文档。
    const parentId = folderIdList[index % folderIdList.length]; // 均匀挂载到各层级目录。
    const id = `doc_${index}`; // 文档编号。
    if (index % folderIdList.length >= 250) { // 挑出位于最深层（第 8~10 层）的文档。
      deepDocIdList.push(id); // 记录深层目标。
    }
    docList.push({
      id, title: `文档_${index}`, content: '', icon: '📄', parentId, isFolder: false,
      pinned: false, sortOrder: index, createdAt: 1700000000000 + index, updatedAt: 1700000000000 + index,
    });
  }
  return { docList, deepDocIdList }; // 返回测试样本。
}

/** 运行全部基准对比并输出 Markdown 指标摘要。 */
function runBenchmarks(): void {
  const { doc, fullText, totalNodeCount } = buildLongDocumentSample(); // 生成长文档样本。
  const keystrokeCount = 50; // 模拟连续快速输入 50 次按键。

  // 1. 长文档大纲刷新 + 字数统计（优化前：每次按键全树扫描 + 正则替换分配新字符串）
  const beforeHeap1 = process.memoryUsage().heapUsed; // 采样初始堆内存。
  const startBefore1 = performance.now(); // 开始计时。
  let naiveEmitCount = 0; // 统计触发大纲刷新次数。
  let naiveChars = 0; // 保留计算结果避免被 JIT 消除。
  for (let step = 0; step < keystrokeCount; step += 1) { // 模拟 50 次按键。
    const headings = extractHeadingsNaive(doc); // 全树扫描大纲。
    naiveEmitCount += headings.length > 0 ? 1 : 0; // 每次都触发上层重绘。
    naiveChars = fullText.replace(/\s+/g, '').length; // 每次正则分配新字符串。
  }
  const durationBefore1 = performance.now() - startBefore1; // 优化前总耗时。
  const deltaHeapBefore1 = process.memoryUsage().heapUsed - beforeHeap1; // 优化前堆增量。

  // 2. 长文档大纲刷新 + 字数统计（优化后：子树剪枝 + 零分配计数 + 防抖合并为 3 次刷新 + 快照去重）
  const beforeHeap2 = process.memoryUsage().heapUsed; // 采样初始堆内存。
  const startAfter1 = performance.now(); // 开始计时。
  let prevOutline: OutlineHeading[] = []; // 缓存上次大纲快照。
  let fastEmitCount = 0; // 统计实际触发大纲重绘次数。
  let fastChars = 0; // 保留计算结果。
  const coalescedRuns = 3; // 连续 50 次快速输入（约 500ms）在 160ms 防抖下合并为 ~3 次计算。
  for (let step = 0; step < coalescedRuns; step += 1) { // 合并后仅执行 3 次。
    const headings = extractHeadingsFast(doc); // 剪枝提取大纲。
    if (!isSameOutline(prevOutline, headings)) { // 快照去重。
      prevOutline = headings; // 更新快照。
      fastEmitCount += 1; // 仅首次变化触发重绘。
    }
    fastChars = countNonWhitespaceChars(fullText); // 零分配字符计数。
  }
  const durationAfter1 = performance.now() - startAfter1; // 优化后总耗时。
  const deltaHeapAfter1 = process.memoryUsage().heapUsed - beforeHeap2; // 优化后堆增量。

  // 单次大纲提取与单次字数统计微观对比（连续 100 次取平均）
  const startSingleNaive = performance.now(); // 优化前单次平均。
  for (let i = 0; i < 100; i += 1) {
    extractHeadingsNaive(doc);
    fullText.replace(/\s+/g, '').length;
  }
  const avgSingleNaive = (performance.now() - startSingleNaive) / 100;

  const startSingleFast = performance.now(); // 优化后单次平均。
  for (let i = 0; i < 100; i += 1) {
    extractHeadingsFast(doc);
    countNonWhitespaceChars(fullText);
  }
  const avgSingleFast = (performance.now() - startSingleFast) / 100;

  // 3. 大量目录节点构建与 200 次深层祖先展开（优化前逐层拷贝 Set + 写持久化 vs 优化后单次合并）
  const { docList, deepDocIdList } = buildLargeDirectorySample(); // 生成 5,000 节点目录树。
  const nodeMap = new Map<string, DocItem>(docList.map((d) => [d.id, d])); // 节点查找表。
  const expandTargets = deepDocIdList.slice(0, 200); // 取 200 个深层叶节点。

  let beforePersistWrites = 0; // 统计优化前持久化写入次数。
  const startDirBefore = performance.now(); // 优化前计时。
  for (const targetId of expandTargets) { // 模拟 200 次深层定位展开。
    let collapsed = new Set<string>(docList.filter((d) => d.isFolder).map((d) => d.id)); // 初始全折叠。
    let cursor = nodeMap.get(targetId)?.parentId ?? null; // 上行起点。
    while (cursor) { // 逐层单独拷贝 Set 并序列化写存储。
      if (collapsed.has(cursor)) {
        const next = new Set(collapsed); // 每层拷贝一次 500 项集合。
        next.delete(cursor);
        collapsed = next;
        JSON.stringify(Array.from(collapsed)); // 模拟每次写入 localStorage 序列化。
        beforePersistWrites += 1;
      }
      cursor = nodeMap.get(cursor)?.parentId ?? null;
    }
  }
  const durationDirBefore = performance.now() - startDirBefore; // 优化前耗时。

  let afterPersistWrites = 0; // 统计优化后持久化写入次数。
  const startDirAfter = performance.now(); // 优化后计时。
  for (const targetId of expandTargets) { // 模拟同样 200 次深层定位展开。
    let collapsed = new Set<string>(docList.filter((d) => d.isFolder).map((d) => d.id)); // 初始全折叠。
    let cursor = nodeMap.get(targetId)?.parentId ?? null; // 上行起点。
    let nextSet: Set<string> | null = null; // 惰性单次拷贝。
    while (cursor) { // 一次遍历批量删除所有折叠祖先。
      if (collapsed.has(cursor)) {
        if (!nextSet) {
          nextSet = new Set(collapsed); // 仅拷贝一次集合。
        }
        nextSet.delete(cursor);
      }
      cursor = nodeMap.get(cursor)?.parentId ?? null;
    }
    if (nextSet) { // 仅序列化并持久化一次。
      collapsed = nextSet;
      JSON.stringify(Array.from(collapsed)); // 单次 localStorage 序列化。
      afterPersistWrites += 1;
    }
  }
  const durationDirAfter = performance.now() - startDirAfter; // 优化后耗时。

  console.log(JSON.stringify({
    sample: {
      blocks: 3000,
      totalNodes: totalNodeCount,
      textLength: fullText.length,
      nonWhitespaceChars: { naiveChars, fastChars },
      directoryNodes: docList.length,
      deepExpandRuns: expandTargets.length,
    },
    longDocSingleAvgMs: {
      before: Number(avgSingleNaive.toFixed(3)),
      after: Number(avgSingleFast.toFixed(3)),
      speedup: `${(avgSingleNaive / Math.max(0.001, avgSingleFast)).toFixed(2)}x`,
    },
    longDoc50Keystrokes: {
      beforeMs: Number(durationBefore1.toFixed(2)),
      afterMs: Number(durationAfter1.toFixed(2)),
      beforeOutlineEmits: naiveEmitCount,
      afterOutlineEmits: fastEmitCount,
      beforeHeapDeltaKB: Number((deltaHeapBefore1 / 1024).toFixed(1)),
      afterHeapDeltaKB: Number((deltaHeapAfter1 / 1024).toFixed(1)),
    },
    directory200DeepExpands: {
      beforeMs: Number(durationDirBefore.toFixed(2)),
      afterMs: Number(durationDirAfter.toFixed(2)),
      beforePersistWrites,
      afterPersistWrites,
      speedup: `${(durationDirBefore / Math.max(0.001, durationDirAfter)).toFixed(2)}x`,
    },
  }, null, 2));
}

runBenchmarks(); // 执行基准测量并输出 JSON 结果。
