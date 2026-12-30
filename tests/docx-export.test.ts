/** K08 Word (.docx) 导出单元测试：校验标准 OOXML 归档结构、标题/列表/表格/代码块/内嵌图片及特殊节点降级。 */
import assert from 'node:assert/strict'; // 使用严格断言。
import { test } from 'node:test'; // 使用 Node.js 原生测试运行器。
import { exportDocumentToDocx, sanitizeDocxFileName } from '../src/features/documents/docxExport'; // 被测模块。

/** 从标准 ZIP (.docx) 字节数组中提取全部条目路径与字节内容。 */
function extractDocxEntries(archive: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength); // 小端序读取 ZIP 元数据。
  const decoder = new TextDecoder('utf-8', { fatal: true }); // 解码 UTF-8 条目路径。
  const eocdOffset = archive.byteLength - 22; // 无注释时 EOCD 位于末尾 22 字节。
  assert.equal(view.getUint32(eocdOffset, true), 0x06054b50, '缺少标准 ZIP EOCD 签名'); // 校验 ZIP 合法性。
  const entryCount = view.getUint16(eocdOffset + 10, true); // 条目总数。
  const centralOffset = view.getUint32(eocdOffset + 16, true); // 中央目录偏移。
  const entries = new Map<string, Uint8Array>(); // 结果映射。
  let cursor = centralOffset; // 当前游标。
  for (let index = 0; index < entryCount; index += 1) { // 遍历中央目录项。
    const size = view.getUint32(cursor + 24, true); // 数据字节长度。
    const nameLen = view.getUint16(cursor + 28, true); // 路径长度。
    const extraLen = view.getUint16(cursor + 30, true); // 扩展字段长度。
    const commentLen = view.getUint16(cursor + 32, true); // 注释长度。
    const localOffset = view.getUint32(cursor + 42, true); // 本地文件头偏移。
    const name = decoder.decode(archive.subarray(cursor + 46, cursor + 46 + nameLen)); // 解码路径名。
    const localNameLen = view.getUint16(localOffset + 26, true); // 本地头路径长度。
    const localExtraLen = view.getUint16(localOffset + 28, true); // 本地头扩展长度。
    const dataStart = localOffset + 30 + localNameLen + localExtraLen; // 数据起点。
    entries.set(name, archive.slice(dataStart, dataStart + size)); // 提取条目字节。
    cursor += 46 + nameLen + extraLen + commentLen; // 推进游标。
  }
  return entries; // 返回解包后的全部文件。
}

/** 构造带有效 IHDR 宽高头的最小 PNG 二进制用于测试图片内嵌。 */
function makeMinimalPng(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24); // 8 字节签名 + 16 字节 IHDR 头部。
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0); // PNG 魔数。
  const view = new DataView(bytes.buffer); // 写入大端宽高。
  view.setUint32(16, width, false); // 图片宽度。
  view.setUint32(20, height, false); // 图片高度。
  return bytes; // 返回模拟 PNG。
}

test('K08: 导出标准 .docx 包含标题、列表、表格、代码块、内嵌图片与特殊节点降级', async () => {
  assert.equal(sanitizeDocxFileName('周报:2026/12.'), '周报_2026_12.docx'); // 清洗非法文件名字符。
  const pngBytes = makeMinimalPng(800, 400); // 800x400 测试图片（超过页宽应等比缩放）。
  const sampleHtml = [ // 覆盖标题、富文本、列表、待办、表格、代码块、高亮提示块与图片。
    '<h1>一、架构设计</h1>',
    '<p>包含 <strong>粗体</strong>、<em>斜体</em>、<code>行内代码</code> 与 &lt;转义&gt;。</p>',
    '<ul data-type="taskList"><li data-checked="true">已完成事项</li><li data-checked="false">待处理事项</li></ul>',
    '<ol><li>第一项</li><li>第二项</li></ol>',
    '<table><tbody><tr><th>名称</th><th>说明</th></tr><tr><td>核心</td><td>数据完整</td></tr></tbody></table>',
    '<pre><code class="language-ts">const ok = 1 &lt; 2;\nconsole.log(ok);</code></pre>',
    '<div data-callout="true" data-theme="green" data-emoji="🎯"><p>关键里程碑</p></div>',
    '<p><img src="/uploads/arch.png" alt="架构图" data-caption="系统分层图"></p>',
    '<p><img src="https://example.com/ext.png" alt="外链图"></p>',
  ].join('');

  const result = await exportDocumentToDocx({ // 执行 Word 导出。
    title: '研发方案', // 文档标题。
    html: sampleHtml, // 正文 HTML。
    loadImage: async (url) => { // 模拟本库图片成功、外链拒绝。
      if (url === '/uploads/arch.png') { // 本库图片返回模拟 PNG。
        return pngBytes; // 返回二进制。
      }
      throw new Error('外链不自动下载'); // 外链触发降级。
    },
  });

  assert.equal(result.fileName, '研发方案.docx'); // 文件名正确。
  assert.equal(result.imageCount, 1); // 1 张本库图片成功内嵌。
  assert.equal(result.warningList.length, 2); // 包含提示块降级与外链图片降级提示。

  const entries = extractDocxEntries(result.bytes); // 解包校验全部 OOXML 部件。
  const decoder = new TextDecoder('utf-8'); // 解码 XML 文本。
  assert.ok(entries.has('[Content_Types].xml'), '缺少 [Content_Types].xml'); // 类型清单。
  assert.ok(entries.has('_rels/.rels'), '缺少 _rels/.rels'); // 根关系。
  assert.ok(entries.has('word/styles.xml'), '缺少 word/styles.xml'); // 样式表。
  assert.ok(entries.has('word/_rels/document.xml.rels'), '缺少主文档关系文件'); // 文档关系。
  assert.deepEqual(entries.get('word/media/image1.png'), pngBytes, '内嵌图片字节应无损保留'); // 图片二进制一致。

  const docXml = decoder.decode(entries.get('word/document.xml')); // 读取主文档 XML。
  assert.ok(docXml.includes('<w:pStyle w:val="Title"/>'), '应包含文档主标题样式'); // 主标题。
  assert.ok(docXml.includes('<w:pStyle w:val="Heading1"/>'), '应包含一级标题样式'); // H1 标题。
  assert.ok(docXml.includes('&lt;转义&gt;'), 'XML 特殊字符必须正确转义'); // XML 安全转义。
  assert.ok(docXml.includes('☑ ') && docXml.includes('☐ '), '待办列表勾选态应保留'); // 待办符号。
  assert.ok(docXml.includes('1. ') && docXml.includes('2. '), '有序列表序号应保留'); // 有序列表。
  assert.ok(docXml.includes('<w:tbl>') && docXml.includes('数据完整'), '表格结构与内容应保留'); // 表格。
  assert.ok(docXml.includes('Consolas') && docXml.includes('const ok = 1 &lt; 2;'), '代码块应保留等宽字体与内容'); // 代码块。
  assert.ok(docXml.includes('🎯 ') && docXml.includes('关键里程碑'), '高亮提示块应降级为带图标可读卡片'); // 提示块降级。
  assert.ok(docXml.includes('r:embed="rIdImg1"') && docXml.includes('系统分层图'), '应内嵌图片并保留图注'); // 内嵌图片与图注。
  assert.ok(docXml.includes('[图片: 外链图]'), '失败或外链图片应降级为可读文本'); // 图片降级。
});
