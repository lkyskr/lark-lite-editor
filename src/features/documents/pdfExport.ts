/** K07 PDF 导出与分页打印文档构建模块：净化编辑控件并内置表格、代码块与图片防横向裁切样式。 */

/** PDF 分页打印配置。 */
export interface PdfPrintOptions {
  orientation?: 'portrait' | 'landscape'; // 纸张方向：纵向 portrait 或横向 landscape。
  showTitle?: boolean; // 是否在首页顶部渲染文档主标题，默认 true。
}

/** 构造结果，包含完整独立打印 HTML 及检测到的排版风险提示。 */
export interface PdfDocumentBuildResult {
  html: string; // 可直接注入隐藏打印 iframe 或预览 iframe 的完整 HTML 文档。
  safeTitle: string; // 转义后的安全文档标题。
  hasWideTable: boolean; // 是否检测到列数较多（>= 6 列）的表格，供界面提示可切换横向。
}

/** 转义 HTML 文本中的特殊字符，防止标题或属性注入破坏打印文档。 */
export function escapePrintHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;') // 转义 & 符号。
    .replace(/</g, '&lt;') // 转义左尖括号。
    .replace(/>/g, '&gt;') // 转义右尖括号。
    .replace(/"/g, '&quot;') // 转义双引号。
    .replace(/'/g, '&#39;'); // 转义单引号。
}

/** 清理编辑器正文 HTML 中的交互属性、脚本与编辑控件，保留语义与排版属性。 */
export function sanitizePrintHtml(rawHtml: string): string {
  let cleaned = rawHtml; // 从原始正文开始逐步净化。
  cleaned = cleaned.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ''); // 移除任意嵌入脚本。
  cleaned = cleaned.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ''); // 移除内联样式块防止覆盖打印规则。
  cleaned = cleaned.replace(/<button\b[^>]*>[\s\S]*?<\/button>/gi, ''); // 移除代码块复制/折叠等编辑器按钮。
  cleaned = cleaned.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, ''); // 移除所有内联事件处理器。
  cleaned = cleaned.replace(/\s+contenteditable\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, ''); // 移除可编辑属性。
  cleaned = cleaned.replace(/\s+draggable\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, ''); // 移除拖拽属性。
  cleaned = cleaned.replace(/\s+tabindex\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, ''); // 移除编辑焦点顺序属性。
  cleaned = cleaned.replace(/<input\b([^>]*)type=["']checkbox["']([^>]*)>/gi, (_match, before: string, after: string) => { // 将待办复选框转为只读打印形态。
    const checked = /\bchecked\b/i.test(`${before}${after}`); // 检查勾选状态。
    return `<span class="pdf-checkbox" aria-hidden="true">${checked ? '☑' : '☐'}</span>`; // 统一输出清晰打印符号。
  });
  return cleaned.trim(); // 返回净化后的正文片段。
}

/** 检测 HTML 中是否包含列数达到 6 列及以上的宽表格，供预览提示切换横向纸张。 */
function detectWideTable(html: string): boolean {
  const rowMatches = html.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi); // 匹配全部表格行。
  if (!rowMatches) { // 无表格直接返回否。
    return false; // 不存在宽表格。
  }
  for (const row of rowMatches) { // 检查每一行的单元格数量。
    const cellMatches = row.match(/<(?:td|th)\b/gi); // 统计当前行单元格数。
    if (cellMatches && cellMatches.length >= 6) { // 6 列及以上在纵向 A4 下建议横向打印。
      return true; // 命中宽表格。
    }
  }
  return false; // 所有表格列数均适中。
}

/** 构建独立、完整的分页打印 HTML 文档，确保长表格、代码块和图片不被横向裁切且隐藏编辑控件。 */
export function buildPdfPrintDocument(
  title: string, // 文档标题。
  rawHtml: string, // 文档原始 HTML 正文。
  options: PdfPrintOptions = {}, // 可选纸张方向与标题显示配置。
): PdfDocumentBuildResult {
  const orientation = options.orientation ?? 'portrait'; // 默认采用 A4 纵向纸张。
  const showTitle = options.showTitle ?? true; // 默认展示文档一级主标题。
  const safeTitle = escapePrintHtml(title.trim() || '无标题文档'); // 兜底并转义标题。
  const sanitizedBody = sanitizePrintHtml(rawHtml); // 清理脚本与编辑控件。
  const hasWideTable = detectWideTable(sanitizedBody); // 检测是否存在宽表格。
  const pageWidthMm = orientation === 'landscape' ? '297mm' : '210mm'; // A4 纸张宽度（毫米）。
  const pageMinHeightMm = orientation === 'landscape' ? '210mm' : '297mm'; // A4 纸张高度（毫米）。

  const printStyles = `
    @page {
      size: A4 ${orientation};
      margin: 16mm 14mm;
    }
    * {
      box-sizing: border-box;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #f0f2f5;
      color: #1f2329;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif;
      font-size: 14px;
      line-height: 1.7;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .pdf-sheet {
      width: ${pageWidthMm};
      max-width: 100%;
      min-height: ${pageMinHeightMm};
      margin: 16px auto;
      padding: 16mm 14mm;
      background: #ffffff;
      box-shadow: 0 2px 12px rgba(0, 0, 0, 0.08);
      overflow-wrap: anywhere;
    }
    .pdf-doc-title {
      margin: 0 0 18px 0;
      padding-bottom: 10px;
      border-bottom: 1px solid #dee0e3;
      font-size: 26px;
      line-height: 1.35;
      font-weight: 700;
      word-break: break-word;
    }
    .pdf-content {
      width: 100%;
      max-width: 100%;
    }
    .pdf-content h1, .pdf-content h2, .pdf-content h3 {
      margin: 18px 0 10px 0;
      line-height: 1.4;
      break-after: avoid;
      page-break-after: avoid;
    }
    .pdf-content h1 { font-size: 22px; }
    .pdf-content h2 { font-size: 18px; }
    .pdf-content h3 { font-size: 15px; }
    .pdf-content p {
      margin: 0 0 10px 0;
      word-break: break-word;
      overflow-wrap: anywhere;
    }
    .pdf-content ul, .pdf-content ol {
      margin: 0 0 12px 0;
      padding-left: 22px;
    }
    .pdf-content ul[data-type="taskList"] {
      list-style: none;
      padding-left: 4px;
    }
    .pdf-content ul[data-type="taskList"] li {
      display: flex;
      align-items: flex-start;
      gap: 6px;
      margin-bottom: 4px;
    }
    .pdf-checkbox {
      flex-shrink: 0;
      font-size: 14px;
      line-height: 1.6;
    }
    .pdf-content blockquote {
      margin: 12px 0;
      padding: 6px 12px;
      border-left: 3px solid #3370ff;
      background: #f5f7fa;
      color: #4e5969;
    }
    .pdf-content [data-callout="true"] {
      margin: 12px 0;
      padding: 10px 14px;
      border-radius: 6px;
      border-left: 4px solid #3370ff;
      background: #eef4ff;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .pdf-content [data-callout="true"][data-theme="green"] {
      border-left-color: #2ea121;
      background: #edf9ec;
    }
    .pdf-content [data-callout="true"][data-theme="yellow"] {
      border-left-color: #d98200;
      background: #fff7e6;
    }
    .pdf-content [data-callout="true"][data-theme="red"] {
      border-left-color: #f54a45;
      background: #fff0f0;
    }
    .pdf-content pre {
      margin: 12px 0;
      padding: 12px 14px;
      border: 1px solid #e5e6eb;
      border-radius: 6px;
      background: #f5f6f7;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 12px;
      line-height: 1.55;
      white-space: pre-wrap;
      word-break: break-word;
      overflow-wrap: anywhere;
      max-width: 100%;
    }
    .pdf-content code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 0.92em;
      background: #f2f3f5;
      padding: 1px 4px;
      border-radius: 3px;
      word-break: break-word;
    }
    .pdf-content pre code {
      background: transparent;
      padding: 0;
    }
    .pdf-content table {
      width: 100%;
      max-width: 100%;
      margin: 12px 0;
      border-collapse: collapse;
      table-layout: fixed;
      font-size: 13px;
    }
    .pdf-content thead {
      display: table-header-group;
    }
    .pdf-content tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .pdf-content th, .pdf-content td {
      border: 1px solid #d0d3d9;
      padding: 6px 8px;
      text-align: left;
      vertical-align: top;
      word-break: break-word;
      overflow-wrap: anywhere;
    }
    .pdf-content th {
      background: #f5f6f7;
      font-weight: 600;
    }
    .pdf-content img {
      display: block;
      max-width: 100% !important;
      height: auto !important;
      margin: 10px auto;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .pdf-content img[data-align="left"] {
      margin-left: 0;
      margin-right: auto;
    }
    .pdf-content img[data-align="right"] {
      margin-left: auto;
      margin-right: 0;
    }
    .pdf-content a {
      color: #3370ff;
      text-decoration: underline;
      word-break: break-all;
    }
    .pdf-content hr {
      border: none;
      border-top: 1px solid #dee0e3;
      margin: 16px 0;
    }
    .ProseMirror-trailingBreak,
    .ProseMirror-separator,
    [data-editor-control],
    button,
    input:not([type="checkbox"]) {
      display: none !important;
    }
    @media print {
      html, body {
        background: #ffffff;
      }
      .pdf-sheet {
        width: 100%;
        min-height: auto;
        margin: 0;
        padding: 0;
        box-shadow: none;
      }
    }
  `.trim(); // 打印与分页预览共用同一套防裁切样式。

  const titleMarkup = showTitle ? `<h1 class="pdf-doc-title">${safeTitle}</h1>` : ''; // 按配置决定是否输出文档标题。
  const html = [ // 组装完整的独立 HTML 文档。
    '<!DOCTYPE html>', // HTML5 标准声明。
    '<html lang="zh-CN">', // 声明中文语言以便排版断行。
    '<head>', // 头部开始。
    '<meta charset="UTF-8">', // UTF-8 编码声明。
    `<title>${safeTitle}</title>`, // 浏览器打印保存 PDF 时默认采用该标题作为文件名。
    `<style>${printStyles}</style>`, // 注入防横向裁切与分页控制样式。
    '</head>', // 头部结束。
    '<body>', // 正文开始。
    '<main class="pdf-sheet">', // A4 纸张模拟容器。
    titleMarkup, // 可选文档主标题。
    `<article class="pdf-content">${sanitizedBody || '<p></p>'}</article>`, // 净化后的正文内容。
    '</main>', // 纸张容器结束。
    '</body>', // 正文结束。
    '</html>', // 文档结束。
  ].join('\n');

  return { // 返回构建结果与宽表格检测标志。
    html, // 完整打印文档。
    safeTitle, // 转义后标题。
    hasWideTable, // 是否建议切换横向纸张。
  };
}
