/** E10 浏览器回归：仅在临时 HTML 中创建编辑器，不连接后端或真实资料库。 */
import { Editor } from '@tiptap/core'; // 直接使用与产品相同的编辑器内核。
import StarterKit from '@tiptap/starter-kit'; // 覆盖标题、列表、代码及撤销重做。
import Table from '@tiptap/extension-table'; // 核对办公表格的结构保留。
import TableRow from '@tiptap/extension-table-row'; // 表格行 schema。
import TableCell from '@tiptap/extension-table-cell'; // 普通单元格 schema。
import TableHeader from '@tiptap/extension-table-header'; // 表头单元格 schema。
import { Clipboard, cleanClipboardHTML } from '@/extensions/Clipboard'; // 复用产品粘贴入口。

/**
 * 断言失败时抛错，由页面统一显示失败原因。
 * @param condition 应满足的行为条件。
 * @param message 未满足时显示的诊断信息。
 */
function verify(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

/** 执行真实 DOM 解析和编辑器粘贴，页面结果供无头浏览器读取。 */
function runClipboardChecks(): void {
  const cleaned = cleanClipboardHTML('<style>bad</style><script>bad</script>'
    + '<p class="MsoNormal" onclick="bad()" style="margin:20px;font-family:Arial;color:red;font-weight:bold">正文</p>'
    + '<pre><code class="other language-typescript">const count = 1;</code></pre>'); // 合成 Office 和网页片段。
  verify(!/MsoNormal|onclick|margin|font-family|<style|<script/.test(cleaned), '外部布局或脚本未清除');
  verify(cleaned.includes('color:red') && cleaned.includes('font-weight:bold'), '支持的文字格式丢失');
  verify(cleaned.includes('language-typescript'), '代码语言丢失');
  const editor = new Editor({
    extensions: [StarterKit, Table, TableRow, TableCell, TableHeader, Clipboard], // 与产品复用相同表格 schema。
    content: '<p>原文</p>', // 独立编辑器拥有独立历史栈。
  });
  try {
    editor.commands.setTextSelection(3); // 定位原文末尾，模拟相邻编辑的历史合并边界。
    editor.commands.insertContent('输入'); // 粘贴前立即打字，不能与粘贴一起撤销。
    const beforePaste = editor.getHTML(); // 保存完整 HTML，用于检查撤销后的格式和文本。
    // 首段按默认粘贴语义接入当前段落，后续完整标题应保留块类型。
    editor.view.pasteHTML('<p>首段</p><h2>网页标题</h2><p><strong>粗体</strong><em>斜体</em></p><ul><li><p>项目</p></li></ul>');
    const afterPaste = editor.getHTML(); // 粘贴由默认 DOM 解析及插件共同处理。
    verify(afterPaste.includes('<h2>') && afterPaste.includes('<strong>') && afterPaste.includes('<ul>'), `语义格式丢失：${afterPaste}`);
    editor.commands.insertContent('后续'); // 同一轮事件内打字，验证粘贴后的撤销边界。
    editor.commands.undo();
    verify(editor.getHTML() === afterPaste, '后续输入与粘贴合并撤销');
    editor.commands.undo();
    verify(editor.getHTML() === beforePaste, '一次撤销未还原整次粘贴或误删前序输入');
    editor.commands.redo();
    verify(editor.getHTML() === afterPaste, '重做未完整恢复粘贴');
    editor.commands.setContent('<p>原文</p>'); // 重置正文，独立核对纯文本与换行。
    editor.commands.setTextSelection(3);
    const beforeText = editor.getHTML(); // 原正文作为纯文本粘贴的撤销基线。
    editor.view.pasteText('第一行\n第二行');
    verify(editor.getText().includes('第一行') && editor.getText().includes('第二行'), '纯文本换行丢失');
    editor.commands.undo();
    verify(editor.getHTML() === beforeText, '纯文本粘贴未一次撤销');
    // DOC-08: 按下 Ctrl+Shift+V 后即使剪贴板同时包含 HTML，也强制按纯文本粘贴且不保留富文本标签。
    const shiftVEvent = new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, shiftKey: true, bubbles: true }); // 模拟 Ctrl+Shift+V。
    editor.view.dom.dispatchEvent(shiftVEvent); // 触发纯文本粘贴窗口标记。
    const dt = new DataTransfer(); // 构造同时含 HTML 与纯文本的剪贴板载荷。
    dt.setData('text/html', '<p><strong>加粗文本</strong></p>'); // 富文本载荷。
    dt.setData('text/plain', '加粗文本'); // 纯文本载荷。
    const pasteEvt = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }); // 构造原生粘贴事件。
    editor.view.dom.dispatchEvent(pasteEvt); // 派发粘贴事件。
    verify(editor.getText().includes('加粗文本') && !editor.getHTML().includes('<strong>'), 'DOC-08 Ctrl+Shift+V 应强制按纯文本粘贴'); // 校验无富文本标签。
    editor.commands.undo(); // 撤销本次纯文本粘贴。
    verify(editor.getHTML() === beforeText, 'DOC-08 纯文本快捷键粘贴未一次撤销'); // 校验撤销边界。
    // Office 表格以标准 HTML 降级后仍保留行列及合并，不携带页面布局样式。
    editor.view.pasteHTML('<table style="width:900px"><tbody><tr><td colspan="2"><p>合并</p></td></tr>'
      + '<tr><td><p>甲</p></td><td><p>乙</p></td></tr></tbody></table>');
    verify(editor.getHTML().includes('colspan="2"') && editor.getText().includes('乙'), '表格结构或合并单元格丢失');
    editor.commands.undo();
    verify(editor.getHTML() === beforeText, '表格粘贴未一次撤销');
    document.body.dataset.result = 'passed'; // 只报告全部断言成功的结果。
  } finally {
    editor.destroy(); // 无论断言是否成功都释放监听和编辑器视图。
  }
}

try {
  runClipboardChecks(); // 同步执行，避免无头 dump-dom 早于测试完成。
} catch (error) {
  document.body.dataset.result = 'failed'; // 失败状态与错误文本由运行器一并报告。
  document.body.textContent = error instanceof Error ? error.message : String(error);
}
