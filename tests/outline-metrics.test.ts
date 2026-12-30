/** Q09 长文档大纲剪枝提取、快照比对与零分配字数统计单元测试。 */
import assert from 'node:assert/strict'; // 使用严格断言。
import { test } from 'node:test'; // 使用 Node.js 原生测试运行器。
import {
  countNonWhitespaceChars, // 零分配非空白字符计数。
  extractHeadingsFast, // 子树剪枝大纲提取。
  isSameOutline, // 大纲快照浅比较。
  type HeadingWalkNode, // 文档节点接口。
} from '../src/features/documents/editor/outlineMetrics'; // 被测模块。

test('Q09: 剪枝提取一至三级标题，跳过表格/代码块内部并正确去重与统计字数', () => {
  let visitedTableChild = false; // 记录是否误入表格子树。
  let visitedCodeChild = false; // 记录是否误入代码块子树。

  const tableChild: HeadingWalkNode = {
    type: { name: 'heading' },
    attrs: { level: 1 },
    textContent: '表格内不应收录',
    descendants: () => undefined,
  };
  const tableNode: HeadingWalkNode = {
    type: { name: 'table' },
    textContent: '',
    descendants: (cb) => {
      visitedTableChild = true;
      cb(tableChild, 20);
    },
  };
  const codeNode: HeadingWalkNode = {
    type: { name: 'codeBlock' },
    textContent: 'const a = 1;',
    descendants: () => {
      visitedCodeChild = true;
    },
  };
  const h1Node: HeadingWalkNode = { type: { name: 'heading' }, attrs: { level: 1 }, textContent: ' 一级标题 ', descendants: () => undefined };
  const h4Node: HeadingWalkNode = { type: { name: 'heading' }, attrs: { level: 4 }, textContent: '四级忽略', descendants: () => undefined };
  const root: HeadingWalkNode = {
    type: { name: 'doc' },
    textContent: '',
    descendants: (cb) => {
      if (cb(h1Node, 1) !== false) h1Node.descendants(cb);
      if (cb(tableNode, 10) !== false) tableNode.descendants(cb);
      if (cb(codeNode, 30) !== false) codeNode.descendants(cb);
      if (cb(h4Node, 40) !== false) h4Node.descendants(cb);
    },
  };

  const headings = extractHeadingsFast(root); // 执行剪枝提取。
  assert.equal(visitedTableChild, false, '必须剪枝跳过表格内部节点'); // 表格剪枝生效。
  assert.equal(visitedCodeChild, false, '必须剪枝跳过代码块内部节点'); // 代码块剪枝生效。
  assert.equal(headings.length, 1); // 仅收录 1 个 H1 标题。
  assert.equal(headings[0].text, '一级标题'); // 去除首尾空白。

  assert.equal(isSameOutline(headings, [{ ...headings[0] }]), true, '相同快照应判定一致'); // 相同快照去重。
  assert.equal(isSameOutline(headings, [{ ...headings[0], text: '已修改' }]), false, '标题变化应判定不一致'); // 变化触发刷新。
  assert.equal(countNonWhitespaceChars('你好 世界\t\n\u3000ABC\u00a0123'), 10, '应跳过空格/制表/换行/全角与不换行空格'); // 零分配字符计数准确。
});
