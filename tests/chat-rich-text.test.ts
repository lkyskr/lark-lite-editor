/** 聊天富文本协议回归：验证组合格式、列表及代码在草稿恢复和发送后仍保持语义。 */
import assert from 'node:assert/strict'; // 使用严格断言比较节点语义。
import test from 'node:test'; // 沿用项目原生测试运行器。
import type { JSONContent } from '@tiptap/core'; // 只用于构造可信编辑器输出夹具。
import { isChatLink, parseChatDocument, serializeChatDocument } from '../src/features/lan/chatRichText'; // 测试生产转换逻辑，不复制实现。

/** node 为文档节点；递归返回文字节点，用于检查组合样式和文字内容。 */
function textNodes(node: JSONContent): JSONContent[] {
  return node.type === 'text' ? [node] : (node.content ?? []).flatMap(textNodes); // 按文档顺序展开，不读取任何真实会话。
}

test('组合样式与表情名称经过纯文本草稿往返仍保持完整', () => {
  const source: JSONContent = { type: 'doc', content: [{ type: 'paragraph', content: [
    { type: 'text', text: '按时打算', marks: [{ type: 'bold' }, { type: 'italic' }, { type: 'strike' }, { type: 'underline' }] }, // 同时应用截图中可组合的四种格式。
    { type: 'text', text: ' [大笑]' }, // 表情保持无来源前缀的可读标记。
  ] }] };
  const raw = serializeChatDocument(source); // 模拟父级草稿持久化及消息发送载荷。
  const restored = textNodes(parseChatDocument(raw)); // 模拟刷新、切换会话及接收端恢复。
  assert.equal(restored.map((node) => node.text).join(''), '按时打算 [大笑]'); // 文字和表情没有丢失或出现额外分隔符。
  assert.deepEqual(restored[0]?.marks?.map((mark) => mark.type).sort(), ['bold', 'italic', 'strike', 'underline']); // 四种组合格式都被恢复。
});

test('嵌套列表、有序起始编号与代码字面量可往返恢复', () => {
  const raw = '3. **任务**\n  - 子任务\n> 引用\n````typescript\nconst value = "```";\n[大笑] <script>alert(1)</script>\n````'; // 代码里包含三反引号、表情和 HTML，不能被解释。
  const first = parseChatDocument(raw); // 第一次接收解析。
  const second = parseChatDocument(serializeChatDocument(first)); // 编辑后重新输出并恢复。
  assert.deepEqual(second, first); // 块结构、语言和代码内容完整保留。
  assert.equal(first.content?.[0]?.attrs?.start, 3); // 有序列表不重置为一。
  assert.equal(first.content?.[0]?.content?.[0]?.content?.[1]?.type, 'bulletList'); // 子列表保留原层级。
  assert.equal(first.content?.[2]?.content?.[0]?.text, 'const value = "```";\n[大笑] <script>alert(1)</script>'); // 代码保持完全字面内容。
});

test('转义文字、未知 HTML 和危险链接不升级为可执行节点', () => {
  const source: JSONContent = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '**原文** __文字__ \\ <img src=x onerror=alert(1)>' }] }] }; // 模拟纯文本粘贴，不应自动变成样式或图片。
  const restored = textNodes(parseChatDocument(serializeChatDocument(source))); // 序列化转义必须在刷新后还原。
  assert.equal(restored.map((node) => node.text).join(''), source.content?.[0]?.content?.[0]?.text);
  assert.ok(restored.every((node) => !node.marks)); // 普通粘贴文本没有被误设格式。
  assert.equal(isChatLink('javascript:alert(1)'), false); // 脚本协议拒绝。
  assert.equal(isChatLink('file:///C:/private.txt'), false); // 本机文件地址拒绝。
  assert.equal(isChatLink('https://example.com/path?q=1'), true); // 正常网页链接可用。
  assert.equal(isChatLink('mailto:user@example.com'), true); // 邮件链接可用。
  assert.ok(textNodes(parseChatDocument('[危险](javascript:alert(1))')).every((node) => !node.marks)); // 危险链接只保留普通文字。
});

test('大量异常格式标记仍能返回可读文档', () => {
  const raw = '**_~~*'.repeat(2000); // 合成一万余字符的异常输入，不访问用户资料。
  const parsed = parseChatDocument(raw); // 预算限制防止深层回溯冻结界面。
  assert.ok(textNodes(parsed).length > 0); // 降级为可读文字也属于有效输出。
});

test('纯文本列表前缀、Windows 路径和包含反引号的行内代码保持字面值', () => {
  for (const text of ['- 普通粘贴文本', '1. 普通粘贴文本', '> 普通粘贴文本', 'C:\\Users\\test\\notes.txt']) { // text 为不能因草稿重载而改变语义的常见文本。
    const source: JSONContent = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }; // 模拟以纯文本粘贴后的编辑器文档。
    const restored = parseChatDocument(serializeChatDocument(source)); // 保存及恢复草稿。
    assert.equal(restored.content?.[0]?.type, 'paragraph'); // 普通文字仍为段落。
    assert.equal(textNodes(restored).map((node) => node.text).join(''), text); // 原始字符与路径分隔符保持原样。
  }
  const source: JSONContent = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'value = `literal`', marks: [{ type: 'code' }] }] }] }; // 代码字面量含反引号。
  assert.deepEqual(parseChatDocument(serializeChatDocument(source)), source); // 不会提前结束代码或丢掉内部反引号。
});
