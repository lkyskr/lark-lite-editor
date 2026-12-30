/** K07 PDF 导出与分页打印文档单元测试：校验编辑控件净化、防裁切样式与宽表格检测。 */
import assert from 'node:assert/strict'; // 使用严格断言。
import { test } from 'node:test'; // 使用 Node.js 原生测试运行器。
import {
  buildPdfPrintDocument, // 构建完整 A4 分页打印 HTML。
  escapePrintHtml, // HTML 特殊字符转义。
  sanitizePrintHtml, // 编辑控件与危险标签净化。
} from '../src/features/documents/pdfExport'; // 被测模块。

test('K07: 净化编辑器交互控件、脚本与待办复选框并保留正文结构', () => {
  const rawHtml = [ // 包含脚本、内联事件、可编辑属性、代码块按钮与待办复选框。
    '<p contenteditable="true" onclick="alert(1)">正文内容</p>',
    '<script>window.hacked = true;</script>',
    '<pre><button type="button">复制</button><code class="language-ts">const x = 1;</code></pre>',
    '<ul data-type="taskList"><li data-checked="true"><input type="checkbox" checked>已完成</li><li><input type="checkbox">未完成</li></ul>',
  ].join('');

  const cleaned = sanitizePrintHtml(rawHtml); // 执行净化。
  assert.equal(cleaned.includes('<script'), false, '必须移除 script 标签'); // 脚本清除。
  assert.equal(cleaned.includes('onclick'), false, '必须移除内联事件属性'); // 事件清除。
  assert.equal(cleaned.includes('contenteditable'), false, '必须移除 contenteditable 属性'); // 编辑态清除。
  assert.equal(cleaned.includes('<button'), false, '必须移除编辑器内嵌按钮'); // 控件清除。
  assert.equal(cleaned.includes('const x = 1;'), true, '必须保留代码块正文'); // 正文保留。
  assert.equal(cleaned.includes('☑'), true, '已勾选待办应转为打印勾选符号'); // 待办完成态。
  assert.equal(cleaned.includes('☐'), true, '未勾选待办应转为打印空框符号'); // 待办未完成态。
});

test('K07: 构建 A4 分页打印文档包含表格/代码块/图片防裁切规则并识别宽表格', () => {
  assert.equal(escapePrintHtml('A < B & "C"'), 'A &lt; B &amp; &quot;C&quot;'); // 转义标题安全。
  const wideTableHtml = '<table><thead><tr><th>1</th><th>2</th><th>3</th><th>4</th><th>5</th><th>6</th></tr></thead><tbody><tr><td>a</td><td>b</td><td>c</td><td>d</td><td>e</td><td>f</td></tr></tbody></table>'; // 6 列宽表格。
  const portrait = buildPdfPrintDocument('测试<文档>', wideTableHtml, { orientation: 'portrait' }); // 纵向构建。

  assert.equal(portrait.hasWideTable, true, '6 列及以上表格应标记为宽表格'); // 宽表格提示。
  assert.equal(portrait.safeTitle, '测试&lt;文档&gt;', '文档标题必须转义'); // 标题防注入。
  assert.ok(portrait.html.includes('size: A4 portrait'), '应包含 A4 纵向分页声明'); // 分页方向。
  assert.ok(portrait.html.includes('table-layout: fixed'), '长表格应启用固定布局防止横向裁切'); // 表格防裁切。
  assert.ok(portrait.html.includes('white-space: pre-wrap'), '代码块应自动换行防止横向裁切'); // 代码块防裁切。
  assert.ok(portrait.html.includes('max-width: 100% !important'), '图片应限制最大宽度防止横向裁切'); // 图片防裁切。
  assert.ok(portrait.html.includes('display: table-header-group'), '表格表头应支持跨页重复'); // 跨页表头。

  const landscape = buildPdfPrintDocument('横向文档', '<p>短内容</p>', { orientation: 'landscape' }); // 横向构建。
  assert.equal(landscape.hasWideTable, false, '无宽表格不应误报'); // 正常内容不误报。
  assert.ok(landscape.html.includes('size: A4 landscape'), '应支持切换为 A4 横向'); // 横向分页声明。
});
