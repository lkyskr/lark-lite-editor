/** 白名单聊天正文渲染器：与编辑器共享格式解析，所有文字交给 Vue 转义，不使用 v-html。 */
import { defineComponent, h, type VNodeChild } from 'vue'; // 按节点生成安全视图，避免把消息 HTML 直接挂入 DOM。
import type { JSONContent } from '@tiptap/core'; // 只消费共享解析器产生的受限节点。
import EmojiText from './EmojiText.vue'; // 非代码正文允许将本机白名单表情显示为图片。
import { isChatLink, parseChatDocument } from '@/features/lan/chatRichText'; // 与输入预览一致地还原组合格式、列表和代码。

/** node 为受限节点；返回 Vue 虚拟节点或文本，不接收消息指定的组件和事件。 */
function renderNode(node: JSONContent): VNodeChild {
  if (node.type === 'text') {
    let result: VNodeChild = node.marks?.some((mark) => mark.type === 'code')
      ? h('code', { class: 'lan-inline-code' }, node.text ?? '')
      : h(EmojiText, { text: node.text ?? '' }); // 行内代码按字面显示，其余文字保留表情能力。
    for (const mark of node.marks ?? []) { // mark 为解析器允许的文字标记，未知标记不会生成任意元素。
      const tag = { bold: 'strong', italic: 'em', strike: 'del', underline: 'u' }[mark.type]; // 样式名映射到固定语义标签。
      if (tag) result = h(tag, null, [result]); // 包装组合样式，保留里面的表情或文字。
      if (mark.type === 'link' && isChatLink(String(mark.attrs?.href ?? ''))) {
        result = h('a', { href: mark.attrs?.href, target: '_blank', rel: 'noopener noreferrer' }, [result]); // 网页与邮件链接隔离新窗口上下文。
      }
    }
    return result;
  }
  if (node.type === 'hardBreak') return h('br'); // 行内换行不创建额外段落间距。
  if (node.type === 'codeBlock') {
    return h('pre', { class: 'lan-message-codeblock' }, [h('code', null, (node.content ?? []).map((child) => child.text ?? '').join(''))]); // 代码始终作为纯文字呈现，不替换表情或 HTML。
  }
  const tag = { doc: 'div', paragraph: 'p', bulletList: 'ul', orderedList: 'ol', listItem: 'li', blockquote: 'blockquote' }[node.type ?? '']; // 块节点同样只使用固定标签映射。
  const children = (node.content ?? []).map(renderNode); // 只递归渲染受限子节点。
  return h(tag ?? 'span', node.type === 'orderedList' ? { start: Number(node.attrs?.start ?? 1) } : null, node.type === 'paragraph' && !children.length ? [h('br')] : children); // 有序列表保留起始编号；空段落用换行维持高度。
}

export default defineComponent({
  name: 'ChatMessageText', // Vue 调试视图中的正文组件名。
  props: { text: { type: String, required: true } }, // text 为未经 HTML 解释的原始消息。
  setup(props) {
    return () => h('div', { class: 'lan-rich-message' }, [renderNode(parseChatDocument(props.text))]); // 每次正文变化重新解析；动态内容由 Vue 安全转义。
  },
});
