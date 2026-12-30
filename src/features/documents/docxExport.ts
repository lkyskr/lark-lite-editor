/** K08 Word (.docx) 导出模块：零外部依赖生成标准 OOXML 压缩包，支持标题、列表、表格、代码块、内嵌图片与特殊节点可读降级。 */
import { buildZipBytes, type ZipEntryInput } from './zipBuilder'; // 复用标准 ZIP 打包工具生成 .docx 归档。

const EMU_PER_PIXEL = 9525; // 96 DPI 下 1 像素对应的 Office EMU 单位数。
const MAX_IMAGE_WIDTH_EMU = 5400000; // A4 内容区最大图片宽度（约 15 厘米），防止图片超出页宽。
const DEFAULT_IMAGE_WIDTH_PX = 480; // 无法识别图片尺寸时的兜底像素宽度。
const DEFAULT_IMAGE_HEIGHT_PX = 320; // 无法识别图片尺寸时的兜底像素高度。

/** Word 导出参数配置。 */
export interface DocxExportOptions {
  title: string; // 文档标题，渲染于首页顶部并作为建议文件名。
  html: string; // 编辑器 HTML 正文。
  loadImage?: (url: string, signal?: AbortSignal) => Promise<Uint8Array>; // 可选图片加载器，默认拉取同源本库图片。
  signal?: AbortSignal; // 可选取消信号，支持导出中途取消。
}

/** Word 导出结果。 */
export interface DocxExportResult {
  bytes: Uint8Array; // 标准 .docx 压缩包字节。
  blob: Blob; // 可直接用于浏览器下载的 Word Blob。
  fileName: string; // 清洗后的 .docx 文件名。
  imageCount: number; // 成功内嵌到文档中的图片数量。
  warningList: string[]; // 特殊节点降级或图片拉取失败的提示列表。
}

/** 内部图片关系记录。 */
interface EmbeddedImageInfo {
  relId: string; // Word 关系编号（如 rId1）。
  mediaPath: string; // ZIP 内资源路径（如 word/media/image1.png）。
  ext: string; // 小写图片扩展名（png/jpg/gif/bmp）。
  contentType: string; // 对应 MIME 类型。
  data: Uint8Array; // 图片原始二进制字节。
  widthEmu: number; // 缩放后的 EMU 宽度。
  heightEmu: number; // 缩放后的 EMU 高度。
}

/** 行内样式片段。 */
interface InlineRun {
  text: string; // 纯文本片段。
  bold?: boolean; // 是否加粗。
  italic?: boolean; // 是否斜体。
  underline?: boolean; // 是否下划线。
  strike?: boolean; // 是否删除线。
  code?: boolean; // 是否行内代码。
  highlight?: boolean; // 是否高亮底色。
}

/** 转义 XML 文本中的特殊保留字符，避免生成的 OOXML 损坏。 */
export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;') // 转义 & 符号。
    .replace(/</g, '&lt;') // 转义左尖括号。
    .replace(/>/g, '&gt;') // 转义右尖括号。
    .replace(/"/g, '&quot;') // 转义双引号。
    .replace(/'/g, '&apos;') // 转义单引号。
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ''); // 剔除 XML 1.0 禁止的控制字符。
}

/** 解码常见 HTML 实体，还原段落与代码块内的真实字符。 */
function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ') // 不换行空格还原为普通空格。
    .replace(/&lt;/gi, '<') // 左尖括号实体。
    .replace(/&gt;/gi, '>') // 右尖括号实体。
    .replace(/&quot;/gi, '"') // 双引号实体。
    .replace(/&#39;|&apos;/gi, "'") // 单引号实体。
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCodePoint(Number(code))) // 十进制数字实体。
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => String.fromCodePoint(parseInt(hex, 16))) // 十六进制实体。
    .replace(/&amp;/gi, '&'); // 最后还原 & 避免二次解码。
}

/** 清洗导出文件名中的非法字符并附加 .docx 扩展名。 */
export function sanitizeDocxFileName(title: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_') // 替换各平台非法文件名字符。
    .replace(/\.+$/g, '') // 去除末尾句点。
    .trim(); // 去除首尾空白。
  return `${cleaned || '无标题文档'}.docx`; // 兜底默认文件名并附加扩展名。
}

/** 读取二进制图片头部信息，返回扩展名、MIME 类型及像素宽高。 */
function inspectImageBinary(data: Uint8Array): { ext: string; contentType: string; width: number; height: number } {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength); // 读取二进制头部字段。
  if (data.length >= 24 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) { // PNG 魔数。
    const width = view.getUint32(16, false) || DEFAULT_IMAGE_WIDTH_PX; // IHDR 块大端宽度。
    const height = view.getUint32(20, false) || DEFAULT_IMAGE_HEIGHT_PX; // IHDR 块大端高度。
    return { ext: 'png', contentType: 'image/png', width, height }; // 返回 PNG 元数据。
  }
  if (data.length >= 10 && data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46) { // GIF 魔数。
    const width = view.getUint16(6, true) || DEFAULT_IMAGE_WIDTH_PX; // 小端宽度。
    const height = view.getUint16(8, true) || DEFAULT_IMAGE_HEIGHT_PX; // 小端高度。
    return { ext: 'gif', contentType: 'image/gif', width, height }; // 返回 GIF 元数据。
  }
  if (data.length >= 26 && data[0] === 0x42 && data[1] === 0x4d) { // BMP 魔数。
    const width = Math.abs(view.getInt32(18, true)) || DEFAULT_IMAGE_WIDTH_PX; // DIB 宽度。
    const height = Math.abs(view.getInt32(22, true)) || DEFAULT_IMAGE_HEIGHT_PX; // DIB 高度。
    return { ext: 'bmp', contentType: 'image/bmp', width, height }; // 返回 BMP 元数据。
  }
  if (data.length >= 4 && data[0] === 0xff && data[1] === 0xd8) { // JPEG 魔数。
    let offset = 2; // 跳过 SOI 标记。
    while (offset + 8 < data.length) { // 遍历段标记查找 SOF 帧头。
      if (data[offset] !== 0xff) { // 非标记字节退出。
        break; // 回退默认尺寸。
      }
      const marker = data[offset + 1]; // 读取段类型。
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) { // 基准/渐进 SOF 帧。
        const height = view.getUint16(offset + 5, false) || DEFAULT_IMAGE_HEIGHT_PX; // 大端高度。
        const width = view.getUint16(offset + 7, false) || DEFAULT_IMAGE_WIDTH_PX; // 大端宽度。
        return { ext: 'jpeg', contentType: 'image/jpeg', width, height }; // 返回 JPEG 元数据。
      }
      const segmentLength = view.getUint16(offset + 2, false); // 读取当前段长度。
      if (segmentLength < 2) { // 防御非法段长度导致死循环。
        break; // 回退默认尺寸。
      }
      offset += 2 + segmentLength; // 跳转到下一段。
    }
    return { ext: 'jpeg', contentType: 'image/jpeg', width: DEFAULT_IMAGE_WIDTH_PX, height: DEFAULT_IMAGE_HEIGHT_PX }; // 未找到 SOF 使用默认尺寸。
  }
  return { ext: 'png', contentType: 'image/png', width: DEFAULT_IMAGE_WIDTH_PX, height: DEFAULT_IMAGE_HEIGHT_PX }; // 未知位图按 PNG 兜底。
}

/** 按页宽限制将像素尺寸等比换算为 Word EMU 尺寸。 */
function computeImageEmuSize(widthPx: number, heightPx: number): { widthEmu: number; heightEmu: number } {
  const rawWidth = Math.max(1, widthPx) * EMU_PER_PIXEL; // 原始宽度（EMU）。
  const rawHeight = Math.max(1, heightPx) * EMU_PER_PIXEL; // 原始高度（EMU）。
  if (rawWidth <= MAX_IMAGE_WIDTH_EMU) { // 未超出页宽直接保留原比例。
    return { widthEmu: Math.round(rawWidth), heightEmu: Math.round(rawHeight) }; // 返回整数 EMU。
  }
  const ratio = MAX_IMAGE_WIDTH_EMU / rawWidth; // 计算等比缩放系数。
  return { // 等比缩放至页宽以内。
    widthEmu: MAX_IMAGE_WIDTH_EMU, // 钳制到最大页宽。
    heightEmu: Math.max(1, Math.round(rawHeight * ratio)), // 等比缩放高度。
  };
}

/** 默认通过同源 fetch 拉取本库图片二进制数据。 */
async function defaultLoadImage(url: string, signal?: AbortSignal): Promise<Uint8Array> {
  if (!url.startsWith('/uploads/')) { // 仅自动拉取本库受管图片，不发起外部跨域请求。
    throw new Error('外部图片链接不自动嵌入，已转为可读文本'); // 触发安全降级。
  }
  const response = await fetch(url, { signal }); // 发起同源静态资源请求。
  if (!response.ok) { // 非 2xx 响应视为资源缺失。
    throw new Error(`图片读取失败（HTTP ${response.status}）`); // 抛出明确原因。
  }
  return new Uint8Array(await response.arrayBuffer()); // 返回图片字节。
}

/** 从标签属性字符串 attrs 中提取指定属性 attrName 的值。 */
function readHtmlAttribute(attrs: string, attrName: string): string {
  const pattern = new RegExp(`${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'); // 匹配双引号、单引号或无引号属性。
  const match = attrs.match(pattern); // 执行匹配。
  if (!match) { // 未找到该属性。
    return ''; // 返回空字符串。
  }
  return decodeHtmlEntities(match[1] ?? match[2] ?? match[3] ?? ''); // 解码属性值中的实体。
}

/** 将简单行内 HTML 片段解析为带格式标记的 InlineRun 列表。 */
function parseInlineRuns(innerHtml: string): InlineRun[] {
  const runList: InlineRun[] = []; // 输出格式化片段列表。
  const styleStack: Array<keyof Omit<InlineRun, 'text'>> = []; // 维护嵌套行内样式栈。
  const tokenPattern = /<(\/?)([a-z0-9]+)\b([^>]*)>|([^<]+)/gi; // 逐个切分标签与纯文本。

  for (const match of innerHtml.matchAll(tokenPattern)) { // 遍历所有词法单元。
    const isClosing = match[1] === '/'; // 是否为闭合标签。
    const tag = (match[2] ?? '').toLowerCase(); // 小写标签名。
    const attrs = match[3] ?? ''; // 标签属性串。
    const textPart = match[4]; // 纯文本段。

    if (textPart !== undefined) { // 处理纯文本。
      const decoded = decodeHtmlEntities(textPart); // 解码实体字符。
      if (decoded) { // 忽略空段。
        const run: InlineRun = { text: decoded }; // 构造当前文本片段。
        for (const style of styleStack) { // 叠加当前栈内全部有效格式。
          run[style] = true; // 设置样式标志。
        }
        runList.push(run); // 追加到输出列表。
      }
      continue; // 继续下一单元。
    }

    if (tag === 'br') { // 行内换行符。
      runList.push({ text: '\n' }); // 用换行符标记软回车。
      continue; // 无需压栈。
    }

    if (tag === 'img' && !isClosing) { // 行内图片降级为可读描述（独立图片块在块级单独处理）。
      const alt = readHtmlAttribute(attrs, 'alt') || '图片'; // 读取描述文字。
      runList.push({ text: `[图片: ${alt}]` }); // 输出可读占位。
      continue; // 无需压栈。
    }

    let styleKey: keyof Omit<InlineRun, 'text'> | null = null; // 映射标签到 Word 样式键。
    if (tag === 'strong' || tag === 'b') { // 粗体标签。
      styleKey = 'bold'; // 映射粗体。
    } else if (tag === 'em' || tag === 'i') { // 斜体标签。
      styleKey = 'italic'; // 映射斜体。
    } else if (tag === 'u') { // 下划线标签。
      styleKey = 'underline'; // 映射下划线。
    } else if (tag === 's' || tag === 'del' || tag === 'strike') { // 删除线标签。
      styleKey = 'strike'; // 映射删除线。
    } else if (tag === 'code') { // 行内代码标签。
      styleKey = 'code'; // 映射等宽代码样式。
    } else if (tag === 'mark') { // 高亮标签。
      styleKey = 'highlight'; // 映射黄色高亮。
    }

    if (styleKey) { // 更新嵌套样式栈。
      if (!isClosing) { // 开始标签入栈。
        styleStack.push(styleKey); // 压入样式。
      } else { // 闭合标签弹出最近匹配的样式。
        const lastIdx = styleStack.lastIndexOf(styleKey); // 查找最近入栈位置。
        if (lastIdx >= 0) { // 找到则移除。
          styleStack.splice(lastIdx, 1); // 弹出样式。
        }
      }
    }
  }
  return runList; // 返回行内格式化片段。
}

/** 将 InlineRun 列表序列化为 OOXML <w:r> 元素字符串。 */
function serializeRunsToXml(runList: InlineRun[], extraBold = false): string {
  if (!runList.length) { // 空段落返回空字符串。
    return ''; // 允许空段落存在。
  }
  const xmlParts: string[] = []; // 收集各 <w:r> 片段。
  for (const run of runList) { // 遍历每个样式片段。
    if (run.text === '\n') { // 软回车转为 Word 换行元素。
      xmlParts.push('<w:r><w:br/></w:r>'); // 输出段落内换行。
      continue; // 处理下一个片段。
    }
    const rPrList: string[] = []; // 收集当前片段的样式属性节点。
    if (run.bold || extraBold) { // 加粗属性。
      rPrList.push('<w:b/>'); // 开启粗体。
    }
    if (run.italic) { // 斜体属性。
      rPrList.push('<w:i/>'); // 开启斜体。
    }
    if (run.underline) { // 下划线属性。
      rPrList.push('<w:u w:val="single"/>'); // 单下划线。
    }
    if (run.strike) { // 删除线属性。
      rPrList.push('<w:strike/>'); // 开启删除线。
    }
    if (run.code) { // 行内代码使用等宽字体与浅灰底色。
      rPrList.push('<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:shd w:val="clear" w:fill="F2F3F5"/>'); // 代码样式。
    }
    if (run.highlight) { // 高亮文本使用黄色底纹。
      rPrList.push('<w:highlight w:val="yellow"/>'); // 黄色荧光笔高亮。
    }
    const rPr = rPrList.length ? `<w:rPr>${rPrList.join('')}</w:rPr>` : ''; // 组装属性块。
    xmlParts.push(`<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(run.text)}</w:t></w:r>`); // 保留首尾空格。
  }
  return xmlParts.join(''); // 返回完整行内 XML。
}

/** 生成普通或带样式的 OOXML 段落元素。 */
function buildParagraphXml(innerRunsXml: string, pPrXml = ''): string {
  const pPr = pPrXml ? `<w:pPr>${pPrXml}</w:pPr>` : ''; // 可选段落属性块。
  return `<w:p>${pPr}${innerRunsXml}</w:p>`; // 返回完整段落节点。
}

/** 生成单张内嵌图片的 OOXML 段落元素。 */
function buildImageParagraphXml(image: EmbeddedImageInfo, index: number, altText: string): string {
  const safeAlt = escapeXml(altText || `image_${index}`); // 转义图片描述。
  return [ // 标准 WordprocessingML DrawingML 内联图片结构。
    '<w:p>',
    '<w:pPr><w:jc w:val="center"/><w:spacing w:before="120" w:after="120"/></w:pPr>',
    '<w:r>',
    '<w:drawing>',
    '<wp:inline distT="0" distB="0" distL="0" distR="0">',
    `<wp:extent cx="${image.widthEmu}" cy="${image.heightEmu}"/>`,
    `<wp:docPr id="${index}" name="${safeAlt}"/>`,
    '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">',
    '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">',
    '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">',
    '<pic:nvPicPr>',
    `<pic:cNvPr id="${index}" name="${safeAlt}"/>`,
    '<pic:cNvPicPr/>',
    '</pic:nvPicPr>',
    '<pic:blipFill>',
    `<a:blip r:embed="${image.relId}"/>`,
    '<a:stretch><a:fillRect/></a:stretch>',
    '</pic:blipFill>',
    '<pic:spPr>',
    `<a:xfrm><a:off x="0" y="0"/><a:ext cx="${image.widthEmu}" cy="${image.heightEmu}"/></a:xfrm>`,
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>',
    '</pic:spPr>',
    '</pic:pic>',
    '</a:graphicData>',
    '</a:graphic>',
    '</wp:inline>',
    '</w:drawing>',
    '</w:r>',
    '</w:p>',
  ].join('');
}

/** 将高亮提示块主题名映射为 Word 边框色与浅底色。 */
function resolveCalloutColors(theme: string): { border: string; fill: string } {
  if (theme === 'green') { // 绿色成功提示。
    return { border: '2EA121', fill: 'EDF9EC' }; // 绿边框浅绿底。
  }
  if (theme === 'yellow') { // 黄色注意提示。
    return { border: 'D98200', fill: 'FFF7E6' }; // 橙边框浅黄底。
  }
  if (theme === 'red') { // 红色警告提示。
    return { border: 'F54A45', fill: 'FFF0F0' }; // 红边框浅红底。
  }
  return { border: '3370FF', fill: 'EEF4FF' }; // 默认蓝色信息提示。
}

/** 生成标准 OOXML [Content_Types].xml 文件内容。 */
function buildContentTypesXml(imageList: EmbeddedImageInfo[]): string {
  const extSet = new Map<string, string>(); // 去重记录实际用到的图片扩展名与 MIME 类型。
  for (const image of imageList) { // 收集内嵌图片类型。
    extSet.set(image.ext, image.contentType); // 登记扩展名映射。
  }
  const extraDefaults = Array.from(extSet.entries()) // 为每种图片类型生成 Default 声明。
    .map(([ext, contentType]) => `<Default Extension="${ext}" ContentType="${contentType}"/>`)
    .join('');
  return [ // 组装标准 Content Types 清单。
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    extraDefaults,
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>',
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>',
    '</Types>',
  ].join('');
}

/** 生成根级 _rels/.rels 关系文件。 */
function buildRootRelsXml(): string {
  return [ // 声明主文档入口关系。
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>',
    '</Relationships>',
  ].join('');
}

/** 生成 word/_rels/document.xml.rels，包含样式表与全部内嵌图片关系。 */
function buildDocumentRelsXml(imageList: EmbeddedImageInfo[]): string {
  const imageRels = imageList // 为每张内嵌图片写入关系项。
    .map((image) => `<Relationship Id="${image.relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${image.mediaPath.split('/').pop()}"/>`)
    .join('');
  return [ // 组装主文档关系清单。
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
    imageRels,
    '</Relationships>',
  ].join('');
}

/** 生成 word/styles.xml，定义正文与 H1–H3 标题样式。 */
function buildStylesXml(): string {
  return [ // 定义中文友好的默认字体与三级标题样式。
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">',
    '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="Microsoft YaHei" w:hAnsi="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>',
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:after="120" w:line="320" w:lineRule="auto"/></w:pPr></w:style>',
    '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:pPr><w:spacing w:before="120" w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="44"/><w:szCs w:val="44"/></w:rPr></w:style>',
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:keepNext/><w:spacing w:before="280" w:after="140"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:style>',
    '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="30"/><w:szCs w:val="30"/></w:rPr></w:style>',
    '<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="100"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr></w:style>',
    '</w:styles>',
  ].join('');
}

/** 将编辑器 HTML 正文导出为标准 Word (.docx) 文档，支持标题、列表、表格、图片、代码块及特殊节点可读降级。 */
export async function exportDocumentToDocx(options: DocxExportOptions): Promise<DocxExportResult> {
  const {
    title, // 文档标题。
    html, // 编辑器 HTML 正文。
    loadImage = defaultLoadImage, // 图片资源加载器。
    signal, // 取消信号。
  } = options;

  const warningSet = new Set<string>(); // 汇总格式降级或图片失败提示。
  const imageList: EmbeddedImageInfo[] = []; // 成功内嵌的图片清单。
  const bodyXmlList: string[] = []; // 顺序收集 Word 主文档块级 XML。

  const cleanTitle = title.trim() || '无标题文档'; // 兜底文档主标题。
  bodyXmlList.push(buildParagraphXml(serializeRunsToXml([{ text: cleanTitle }]), '<w:pStyle w:val="Title"/>')); // 写入首页主标题。

  const cleanedHtml = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '') // 剔除脚本。
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ''); // 剔除内联样式块。

  const blockPattern = /<(h[1-3]|p|pre|blockquote|ul|ol|table|hr|div|img)\b([^>]*)>(?:([\s\S]*?)<\/\1>)?/gi; // 匹配顶层块级节点。

  for (const match of cleanedHtml.matchAll(blockPattern)) { // 逐块转换为 WordprocessingML。
    if (signal?.aborted) { // 支持导出中途取消。
      throw new DOMException('Word 导出已取消', 'AbortError'); // 中止导出流程。
    }
    const tag = match[1].toLowerCase(); // 块级标签名。
    const attrs = match[2] ?? ''; // 标签属性。
    const inner = match[3] ?? ''; // 块内部 HTML。

    if (tag === 'h1' || tag === 'h2' || tag === 'h3') { // 一至三级标题。
      const level = tag.slice(1); // 提取级别数字。
      const runs = parseInlineRuns(inner); // 解析标题内文本格式。
      bodyXmlList.push(buildParagraphXml(serializeRunsToXml(runs), `<w:pStyle w:val="Heading${level}"/>`)); // 应用标题样式。
      continue; // 处理下一个块。
    }

    if (tag === 'hr') { // 分割线转为底部细边框段落。
      bodyXmlList.push(buildParagraphXml('', '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="DEE0E3"/></w:pBdr>')); // 写入水平线。
      continue; // 处理下一个块。
    }

    if (tag === 'pre') { // 代码块降级为等宽字体浅灰底框段落。
      const codeInner = inner.replace(/<button\b[^>]*>[\s\S]*?<\/button>/gi, '').replace(/<\/?code\b[^>]*>/gi, ''); // 去除代码标签和复制按钮。
      const plainCode = decodeHtmlEntities(codeInner.replace(/<[^>]+>/g, '')); // 提取纯代码文本。
      const codeLineList = plainCode.replace(/\r\n/g, '\n').split('\n'); // 逐行输出保留缩进。
      for (const codeLine of codeLineList) { // 每行作为一段紧凑等宽段落。
        const lineRuns = serializeRunsToXml([{ text: codeLine || ' ', code: true }]); // 空行保留空格维持行高。
        const pPr = '<w:shd w:val="clear" w:fill="F5F6F7"/><w:ind w:left="240" w:right="240"/><w:spacing w:before="0" w:after="40" w:line="260" w:lineRule="auto"/>'; // 代码块浅底缩进样式。
        bodyXmlList.push(buildParagraphXml(lineRuns, pPr)); // 追加代码行。
      }
      continue; // 处理下一个块。
    }

    if (tag === 'blockquote') { // 引用块带左蓝线与缩进。
      const textRuns = parseInlineRuns(inner.replace(/<\/p>\s*<p\b[^>]*>/gi, '<br>').replace(/<\/?p\b[^>]*>/gi, '')); // 合并引用内段落。
      const pPr = '<w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="3370FF"/></w:pBdr><w:ind w:left="360"/><w:shd w:val="clear" w:fill="F5F7FA"/>'; // 引用块样式。
      bodyXmlList.push(buildParagraphXml(serializeRunsToXml(textRuns), pPr)); // 写入引用段落。
      continue; // 处理下一个块。
    }

    if (tag === 'div' && /data-callout\s*=\s*["']true["']/i.test(attrs)) { // 高亮提示块按可读卡片降级。
      const emoji = readHtmlAttribute(attrs, 'data-emoji') || '💡'; // 读取提示块图标。
      const theme = readHtmlAttribute(attrs, 'data-theme') || 'blue'; // 读取主题色。
      const colors = resolveCalloutColors(theme); // 映射边框与填充色。
      const textRuns = parseInlineRuns(inner.replace(/<\/p>\s*<p\b[^>]*>/gi, '<br>').replace(/<\/?p\b[^>]*>/gi, '')); // 合并提示块内段落。
      const combinedRuns: InlineRun[] = [{ text: `${emoji} `, bold: true }, ...textRuns]; // 保留提示图标前缀。
      const pPr = `<w:pBdr><w:left w:val="single" w:sz="24" w:space="10" w:color="${colors.border}"/></w:pBdr><w:shd w:val="clear" w:fill="${colors.fill}"/><w:ind w:left="240" w:right="240"/>`; // 卡片边框与底色。
      bodyXmlList.push(buildParagraphXml(serializeRunsToXml(combinedRuns), pPr)); // 写入提示块段落。
      warningSet.add('高亮提示块已按带边框与底色的可读卡片格式导出'); // 告知用户特殊节点降级。
      continue; // 处理下一个块。
    }

    if (tag === 'ul' || tag === 'ol') { // 无序、有序与待办列表。
      const isTaskList = /data-type\s*=\s*["']taskList["']/i.test(attrs); // 检测待办列表。
      const itemMatches = Array.from(inner.matchAll(/<li\b([^>]*)>([\s\S]*?)<\/li>/gi)); // 匹配全部列表项。
      itemMatches.forEach((itemMatch, itemIndex) => { // 逐项生成列表段落。
        const liAttrs = itemMatch[1] ?? ''; // 列表项属性。
        const liInner = itemMatch[2] ?? ''; // 列表项内容。
        let prefix = '• '; // 默认无序列表项目符号。
        if (tag === 'ol') { // 有序列表使用数字序号。
          prefix = `${itemIndex + 1}. `; // 从 1 开始编号。
        } else if (isTaskList) { // 待办列表使用清晰勾选符号。
          const checked = /data-checked\s*=\s*["']true["']/i.test(liAttrs) || /\bchecked\b/i.test(liInner); // 读取完成态。
          prefix = checked ? '☑ ' : '☐ '; // 输出对应状态符号。
        }
        const cleanedLi = liInner.replace(/<input\b[^>]*>/gi, '').replace(/<\/?label\b[^>]*>/gi, '').replace(/<\/?div\b[^>]*>/gi, '').replace(/<\/?p\b[^>]*>/gi, ''); // 清理待办辅助标签。
        const runs: InlineRun[] = [{ text: prefix }, ...parseInlineRuns(cleanedLi)]; // 拼接前缀与正文。
        bodyXmlList.push(buildParagraphXml(serializeRunsToXml(runs), '<w:ind w:left="360"/>')); // 缩进输出列表项。
      });
      continue; // 处理下一个块。
    }

    if (tag === 'table') { // 表格转换为标准 OOXML <w:tbl>。
      if (/(?:colspan|rowspan)\s*=\s*["']?(?!1\b)\d+/i.test(inner)) { // 检测跨行/跨列合并单元格。
        warningSet.add('表格中的合并单元格已按常规单元格展开导出'); // 提示合并结构降级。
      }
      const rowMatches = Array.from(inner.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)); // 提取所有表格行。
      const trXmlList: string[] = []; // 收集各行 XML。
      for (const rowMatch of rowMatches) { // 逐行构建单元格。
        const cellMatches = Array.from(rowMatch[1].matchAll(/<(th|td)\b[^>]*>([\s\S]*?)<\/\1>/gi)); // 提取当前行所有单元格。
        const tcXmlList: string[] = []; // 收集当前行单元格 XML。
        for (const cellMatch of cellMatches) { // 逐个转换单元格。
          const isHeader = cellMatch[1].toLowerCase() === 'th'; // 表头单元格加粗浅底。
          const cellHtml = cellMatch[2].replace(/<\/p>\s*<p\b[^>]*>/gi, '<br>').replace(/<\/?p\b[^>]*>/gi, ''); // 多段合并为行内换行。
          const cellRuns = parseInlineRuns(cellHtml); // 解析单元格内格式。
          const tcPr = isHeader ? '<w:tcPr><w:shd w:val="clear" w:fill="F5F6F7"/></w:tcPr>' : '<w:tcPr/>'; // 表头浅灰底色。
          const cellParagraph = buildParagraphXml(serializeRunsToXml(cellRuns, isHeader), '<w:spacing w:before="40" w:after="40"/>'); // 紧凑段落。
          tcXmlList.push(`<w:tc>${tcPr}${cellParagraph}</w:tc>`); // 写入单元格。
        }
        if (tcXmlList.length) { // 跳过空行。
          trXmlList.push(`<w:tr>${tcXmlList.join('')}</w:tr>`); // 写入表格行。
        }
      }
      if (trXmlList.length) { // 生成完整带细边框表格。
        const tblPr = [ // 表格宽度 100% 且四边带浅灰细框线。
          '<w:tblPr>',
          '<w:tblW w:w="5000" w:type="pct"/>',
          '<w:tblBorders>',
          '<w:top w:val="single" w:sz="4" w:space="0" w:color="D0D3D9"/>',
          '<w:left w:val="single" w:sz="4" w:space="0" w:color="D0D3D9"/>',
          '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="D0D3D9"/>',
          '<w:right w:val="single" w:sz="4" w:space="0" w:color="D0D3D9"/>',
          '<w:insideH w:val="single" w:sz="4" w:space="0" w:color="D0D3D9"/>',
          '<w:insideV w:val="single" w:sz="4" w:space="0" w:color="D0D3D9"/>',
          '</w:tblBorders>',
          '</w:tblPr>',
        ].join('');
        bodyXmlList.push(`<w:tbl>${tblPr}${trXmlList.join('')}</w:tbl>`); // 写入表格节点。
      }
      continue; // 处理下一个块。
    }

    if (tag === 'img' || (tag === 'p' && /<img\b/i.test(inner))) { // 独立图片节点或包含图片的段落。
      const imgMatch = tag === 'img' ? [match[0], attrs] : inner.match(/<img\b([^>]*)>/i); // 提取图片标签属性。
      if (imgMatch) { // 处理图片嵌入。
        const imgAttrs = imgMatch[1] ?? ''; // 图片属性串。
        const src = readHtmlAttribute(imgAttrs, 'src'); // 读取图片地址。
        const alt = readHtmlAttribute(imgAttrs, 'alt'); // 读取替代文字。
        const caption = readHtmlAttribute(imgAttrs, 'data-caption'); // 读取图注说明。
        if (src) { // 存在有效图片地址。
          try { // 尝试拉取并嵌入图片二进制。
            const imageBytes = await loadImage(src, signal); // 拉取图片字节。
            const meta = inspectImageBinary(imageBytes); // 识别格式与原始尺寸。
            const size = computeImageEmuSize(meta.width, meta.height); // 计算适配页宽的 EMU 尺寸。
            const nextIndex = imageList.length + 1; // 递增图片序号。
            const embedded: EmbeddedImageInfo = { // 构造内嵌图片元数据。
              relId: `rIdImg${nextIndex}`, // 唯一关系编号。
              mediaPath: `word/media/image${nextIndex}.${meta.ext}`, // ZIP 内资源路径。
              ext: meta.ext, // 图片扩展名。
              contentType: meta.contentType, // 图片 MIME 类型。
              data: imageBytes, // 原始二进制字节。
              widthEmu: size.widthEmu, // 宽度（EMU）。
              heightEmu: size.heightEmu, // 高度（EMU）。
            };
            imageList.push(embedded); // 登记内嵌图片。
            bodyXmlList.push(buildImageParagraphXml(embedded, nextIndex, alt)); // 写入内嵌图片段落。
            if (caption) { // 存在图注时在图片下方输出居中说明文字。
              bodyXmlList.push(buildParagraphXml(serializeRunsToXml([{ text: caption, italic: true }]), '<w:jc w:val="center"/>')); // 图注段落。
            }
            continue; // 图片已处理完毕。
          } catch (error) { // 图片拉取失败或外链按可读文本降级。
            if (error instanceof Error && error.name === 'AbortError') { // 主动取消向上抛出。
              throw error; // 终止导出。
            }
            warningSet.add(`部分图片未能内嵌，已降级为文本占位（${alt || src}）`); // 记录降级原因。
            bodyXmlList.push(buildParagraphXml(serializeRunsToXml([{ text: `[图片: ${alt || src}]` }]))); // 输出可读文本占位。
            continue; // 继续处理后续块。
          }
        }
      }
    }

    if (tag === 'p') { // 普通段落。
      const runs = parseInlineRuns(inner); // 解析行内格式。
      bodyXmlList.push(buildParagraphXml(serializeRunsToXml(runs))); // 输出普通段落。
    }
  }

  const documentXml = [ // 组装主文档 word/document.xml。
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">',
    '<w:body>',
    bodyXmlList.join(''),
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>',
    '</w:body>',
    '</w:document>',
  ].join('');

  const encoder = new TextEncoder(); // 统一采用 UTF-8 编码全部 XML 部件。
  const entryList: ZipEntryInput[] = [ // 按标准 OOXML 包结构组织条目。
    { path: '[Content_Types].xml', data: encoder.encode(buildContentTypesXml(imageList)) }, // 内容类型声明。
    { path: '_rels/.rels', data: encoder.encode(buildRootRelsXml()) }, // 根关系声明。
    { path: 'word/document.xml', data: encoder.encode(documentXml) }, // 主文档正文。
    { path: 'word/styles.xml', data: encoder.encode(buildStylesXml()) }, // 字体与标题样式定义。
    { path: 'word/_rels/document.xml.rels', data: encoder.encode(buildDocumentRelsXml(imageList)) }, // 主文档与图片关系。
  ];
  for (const image of imageList) { // 追加全部内嵌图片二进制资源。
    entryList.push({ path: image.mediaPath, data: image.data }); // 写入 word/media/。
  }

  const bytes = buildZipBytes(entryList); // 打包为标准 .docx 字节数组。
  const blob = new Blob([bytes.buffer as ArrayBuffer], { // 构造 Word 标准 MIME Blob。
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });

  return { // 返回完整导出结果。
    bytes, // 原始字节。
    blob, // 可下载 Blob。
    fileName: sanitizeDocxFileName(cleanTitle), // 清洗后的 .docx 文件名。
    imageCount: imageList.length, // 内嵌图片计数。
    warningList: Array.from(warningSet), // 格式降级提示列表。
  };
}
