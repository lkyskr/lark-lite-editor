/** 文件类型、体积与文本转换规则；不注册监听、不写库，供队列和测试共同使用。 */
import { markdownToHtml } from './editor/markdown'; // 复用既有 Markdown 标题及正文规则。
import { cleanClipboardHTML } from '@/extensions/Clipboard'; // 清理转换结果中意外生成的事件和外部样式。

/** 一次最多确认 50 个文件，避免无界文件队列。 */
export const IMPORT_FILE_COUNT = 50;

/** file 为外部文件；返回拒绝原因，空字符串表示可进入文本读取。 */
export function validateImportFile(file: Pick<File, 'name' | 'size'>): string {
  if (!/\.(md|markdown|txt)$/i.test(file.name)) {
    return '仅支持 .md、.markdown、.txt 文档，文件夹暂不支持';
  }
  if (!file.size) {
    return '文件为空'; // 空文件不创建无意义文档。
  }
  return ''; // 已取消文件体积上限，非空且格式正确即可导入。
}

/** 单文件导入转换可选配置（DOC-06）。 */
export interface ConvertImportFileOptions {
  /** 为真时将 .md/.markdown 与 .txt 统一按纯文本转义导入，保留字面符号与 HTML 标签。 */
  plainTextOnly?: boolean; // 强制纯文本导入开关。
}

/**
 * 严格解析 UTF-8；TXT 或启用纯文本模式时转义 HTML，否则 Markdown 按已有规则转换后过滤属性。
 * @param fileName 文件名，用于格式判断和无标题时兜底。
 * @param bytes 完整源文件字节，非法 UTF-8 拒绝而非乱码导入。
 * @param options 可选导入模式配置（支持强制纯文本导入）。
 * @returns 标题、正文以及相对路径图片提示。
 */
export function convertImportFile(
  fileName: string, // 源文件名。
  bytes: ArrayBuffer, // 源文件字节。
  options?: ConvertImportFileOptions, // 可选转换配置。
): { title: string; content: string; warning: string } {
  let text: string; // 只存储解码后的原始文本，读取失败交由队列显示。
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\r\n?/g, '\n'); // 移除 BOM 并统一换行。
  } catch {
    throw new Error('文件不是有效的 UTF-8 文本，请转换编码后重试');
  }
  if (!text.trim() || text.includes('\0')) {
    throw new Error('文件为空或包含非文本内容'); // 过滤空白及伪装扩展名的二进制文件。
  }
  const fallbackTitle = fileName.replace(/\.(md|markdown|txt)$/i, '').trim() || '导入的文档'; // 保留文件名中的其他点号。
  if (options?.plainTextOnly || /\.txt$/i.test(fileName)) { // 纯文本模式或 TXT 文件均保持字面内容（DOC-06）。
    const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); // 所有 HTML 仅作为文本显示。
    return { title: fallbackTitle, content: `<p>${escaped.replace(/\n/g, '<br>')}</p>`, warning: '' }; // 包括连续空行。
  }
  const parsed = markdownToHtml(text); // 仅 Markdown 使用格式解析，TXT 中的 # 不作为标题。
  const container = new DOMParser().parseFromString(cleanClipboardHTML(parsed.html), 'text/html'); // 脱离活动页面清理转换结果。
  for (const anchor of container.querySelectorAll('a[href]')) {
    if (!/^(https?:|mailto:|tel:|lark-doc:\/\/)/i.test(anchor.getAttribute('href') ?? '')) {
      anchor.removeAttribute('href'); // 拒绝危险协议，保留可读链接文字。
    }
  }
  const warning = /!\[[^\]]*\]\([^)]+\)/i.test(text) // 文件导入不自动下载外部或相邻资源。
    ? '图片仅恢复独立成行的本库 /uploads/ 引用，原文件需仍存在。其他图片请另行上传。' : ''; // 区分引用和实际文件。
  return { title: parsed.title === '导入的文档' ? fallbackTitle : parsed.title, content: container.body.innerHTML, warning };
}
