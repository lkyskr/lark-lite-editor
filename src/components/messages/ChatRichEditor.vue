<script setup lang="ts">
/** 聊天编辑区：拥有选区、组合格式和代码块，输出沿用现有纯文本草稿及发送协议。 */
import { onBeforeUnmount, watch } from 'vue'; // 管理外部草稿同步和编辑器生命周期。
import { EditorContent, useEditor } from '@tiptap/vue-3'; // 使用项目已有 TipTap，避免浏览器 execCommand 的兼容性差异。
import StarterKit from '@tiptap/starter-kit'; // 提供段落、列表、引用和常用行内样式。
import Underline from '@tiptap/extension-underline'; // 补充截图中的下划线切换。
import Link from '@tiptap/extension-link'; // 链接作为编辑器标记保存，不插入任意 HTML。
import Placeholder from '@tiptap/extension-placeholder'; // 空编辑区显示接收人提示。
import { LarkCodeBlockExtension } from '@/extensions/code/LarkCodeBlock'; // 复用带语言选择、行号、换行和复制按钮的代码块。
import { isChatLink, parseChatDocument, serializeChatDocument } from '@/features/lan/chatRichText'; // 统一草稿恢复与可读文本输出。

const props = defineProps<{
  modelValue: string; // 父级维护的会话草稿，切换会话时替换。
  placeholder: string; // 当前接收人提示，由工作区提供。
}>();
const emit = defineEmits<{
  'update:modelValue': [value: string]; // 用户编辑后同步纯文本草稿。
  keydown: [event: KeyboardEvent]; // 交由工作区处理发送、提及和输入法保护。
  paste: [event: ClipboardEvent]; // 交由工作区接收粘贴图片。
}>();
let lastOutput = props.modelValue; // 记住最近输出，避免父级回显触发内容重置或光标跳动。
const editor = useEditor({
  extensions: [
    StarterKit.configure({ codeBlock: false, heading: false, horizontalRule: false }), // 聊天只开放截图中的格式，不启用文档标题与分割线。
    Underline,
    Link.configure({ openOnClick: false, autolink: false, validate: isChatLink }), // 编辑时点击链接不跳页，只允许明确安全协议。
    Placeholder.configure({ placeholder: () => props.placeholder }), // 回调读取最新接收人，不固化初次会话。
    LarkCodeBlockExtension.configure({ defaultLanguage: null }), // 新代码块默认 Plain Text，用户可选择语言。
  ],
  content: parseChatDocument(props.modelValue), // 初次载入时只解析白名单节点。
  editorProps: {
    attributes: { class: 'lan-rich-input', role: 'textbox', 'aria-label': '消息内容', 'aria-multiline': 'true' }, // 保留可访问输入语义。
    handleDOMEvents: {
      keydown: (_view, event) => { // _view 为编辑器视图；event 为原生事件，先保护代码块内的普通回车。
        if (editor.value?.isActive('codeBlock') && event.key === 'Enter' && !event.ctrlKey && !event.metaKey) return false; // 代码编辑时 Enter 换行，Ctrl/Cmd+Enter 仍按发送设置处理。
        emit('keydown', event); // 同步调用工作区，是否阻止默认由既有快捷键逻辑决定。
        return event.defaultPrevented; // 已发送或选择提及时不再让编辑器处理同一个按键。
      },
      paste: (_view, event) => { // _view 为编辑器视图；图片粘贴沿用现有附件预览流程。
        emit('paste', event);
        if (event.defaultPrevented) return true; // 图片已被工作区接收，避免重复插入。
        const text = event.clipboardData?.getData('text/plain'); // 外部文本始终按纯文字粘贴，避免导入外部 HTML 样式或图片。
        if (text !== undefined) {
          event.preventDefault(); // 阻止默认的 HTML 粘贴处理。
          insertText(text); // 按当前位置插入文字及换行，不执行消息内 HTML。
          return true;
        }
        return false; // 无文本或图片时让编辑器处理其余合法事件。
      },
    },
  },
  onUpdate: ({ editor: current }) => { // current 为本次事务提交后的编辑器实例。
    lastOutput = current.isEmpty ? '' : serializeChatDocument(current.getJSON()); // 空格式段落和空代码块不算可发送正文。
    emit('update:modelValue', lastOutput); // 仅用户编辑更新父级草稿，外部回填不重复发事件。
  },
});

watch(() => props.modelValue, (value) => { // value 为父级新草稿；发送成功清空或切换会话时才需要覆盖编辑器。
  if (value !== lastOutput) {
    lastOutput = value; // 先更新同步标记，防止重入更新。
    editor.value?.commands.setContent(parseChatDocument(value), false); // 静默恢复文档，不触发更新回调。
  }
});

/** text 为要插入的纯文字；替换编辑器当前选区，保留当前文字格式和撤销历史，无返回值。 */
function insertText(text: string): void {
  if (editor.value?.isActive('codeBlock')) {
    editor.value.chain().focus().command(({ tr }) => { // tr 为当前编辑事务，代码内容使用原始文字插入，不创建段落或 hardBreak。
      tr.insertText(text); // 保留代码中的换行、缩进和尖括号。
      return true; // 通知命令链此次插入已处理。
    }).run();
    return;
  }
  const lines = text.split('\n'); // 按行拆分，换行转为明确的 hardBreak，避免当作 HTML 解析。
  editor.value?.chain().focus().insertContent(lines.flatMap((line, index) => [
    ...(index ? [{ type: 'hardBreak' }] : []), // 第二行起插入换行节点。
    ...(line ? [{ type: 'text', text: line }] : []), // 空行只保留换行，禁止创建空文本节点。
  ])).run(); // 插入完成后光标停在新文本末尾。
}

/** label 为成员名，filter 为当前提及过滤词；在真实光标处替换未完成的 @，保留后面的原文与样式。 */
function insertMention(label: string, filter: string): void {
  const current = editor.value; // 固定本次编辑实例。
  if (!current) return; // 编辑器尚未挂载或已经销毁时忽略。
  const { from, to, $from } = current.state.selection; // from/to 为选区边界，$from 提供当前段落内位置。
  const before = $from.parent.textBetween(0, $from.parentOffset); // 只读取当前段落光标之前的文字，避免跨段替换。
  const suffix = before.endsWith('@' + filter) ? '@' + filter : before.endsWith('@') ? '@' : ''; // 仅移除本次未完成提及，不改变其他 @ 字符。
  current.chain().focus().insertContentAt({ from: from - suffix.length, to }, { type: 'text', text: '@' + label + ' ' }).run(); // 插入成员名后留一个空格，继续编辑。
}

/** name 为工具栏格式名；切换当前选区或后续输入样式，链接通过单独的地址输入流程设置。 */
function toggleFormat(name: string): void {
  const chain = editor.value?.chain().focus(); // 恢复编辑器原选区，避免点击工具栏后丢失光标。
  if (!chain) return; // 编辑器尚未挂载时忽略操作。
  switch (name) {
    case 'bold': chain.toggleBold().run(); break; // 切换粗体。
    case 'strike': chain.toggleStrike().run(); break; // 切换删除线。
    case 'italic': chain.toggleItalic().run(); break; // 切换斜体。
    case 'underline': chain.toggleUnderline().run(); break; // 切换下划线。
    case 'orderedList': chain.toggleOrderedList().run(); break; // 切换有序列表。
    case 'bulletList': chain.toggleBulletList().run(); break; // 切换无序列表。
    case 'blockquote': chain.toggleBlockquote().run(); break; // 切换引用块。
    case 'codeBlock':
      if (editor.value?.isActive('codeBlock')) chain.toggleCodeBlock().run(); // 允许从当前代码块退出到普通段落。
      else chain.toggleCodeBlock().updateAttributes('codeBlock', { autoWrap: true }).run(); // 新聊天代码块默认换行，长行保持在输入框宽度内。
      break;
    case 'link': chain.extendMarkRange('link').unsetLink().run(); break; // 已有链接按钮允许移除链接。
  }
}

/** href 为经校验的网页或邮件地址；为当前选区设置链接，空选区插入地址文字。 */
function setLink(href: string): void {
  if (!isChatLink(href) || !editor.value) return; // 不向编辑器写入危险地址或不存在的实例。
  const chain = editor.value.chain().focus(); // 使用先前保留的选区。
  if (editor.value.state.selection.empty) chain.insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] }).run();
  else chain.setLink({ href }).run(); // 选中内容保持原样，仅附加链接标记。
}

/** name 为格式名；返回光标或选区是否正在使用此格式，用于工具栏选中态。 */
function isActive(name: string): boolean {
  return editor.value?.isActive(name) ?? false; // useEditor 在事务后更新响应式引用，父级状态随选区变化。
}

/** name 为格式名；代码块中只允许代码块退出按钮，其余格式不可用。 */
function isDisabled(name: string): boolean {
  return isActive('codeBlock') && name !== 'codeBlock'; // 代码字面量不混入普通富文本格式。
}

/** 无参数；将焦点恢复到当前编辑选区，不改变草稿内容。 */
function focus(): void {
  editor.value?.commands.focus();
}

defineExpose({ insertText, insertMention, toggleFormat, setLink, isActive, isDisabled, focus }); // 工作区只操作公开编辑行为，不直接访问内部 DOM。
onBeforeUnmount(() => editor.value?.destroy()); // 离开消息工作区时释放编辑器、插件与事件资源。
</script>

<template>
  <EditorContent :editor="editor" class="lan-chat-rich-editor" />
</template>

<style scoped>
.lan-chat-rich-editor {
  width: 100%; /* 编辑内容独占上方整行，底部操作条另行排版。 */
  min-width: 0; /* 代码和长链接不撑开聊天面板。 */
}
.lan-chat-rich-editor :deep(.lan-rich-input) {
  min-height: 52px; /* 对应截图空输入框上方的编辑留白。 */
  max-height: 300px; /* 多行输入在 300 像素后内部滚动，避免覆盖聊天记录。 */
  overflow-y: auto; /* 列表和代码块随内容增长，超出上限可继续编辑。 */
  outline: none; /* 焦点通过父级边框统一反馈。 */
  padding: 8px 4px 24px; /* 正文左右贴齐工具，底部为格式栏保留呼吸空间。 */
  font-size: 14px; /* 与聊天正文接近，避免工具栏比正文突出。 */
  line-height: 1.65; /* 多行正文和列表具有稳定行距。 */
  white-space: pre-wrap; /* 用户输入的空格与换行在编辑时可见。 */
  overflow-wrap: anywhere; /* 长单词和链接在面板内换行。 */
}
.lan-chat-rich-editor :deep(p) {
  margin: 0; /* 段落间距由实际换行控制，空行不会被额外放大。 */
}
.lan-chat-rich-editor :deep(p.is-editor-empty:first-child::before) {
  content: attr(data-placeholder); /* 使用插件提供的当前会话占位文本。 */
  float: left; /* 占位文字不影响输入光标布局。 */
  height: 0; /* 占位不增加编辑区高度。 */
  color: var(--text-muted); /* 提示弱于实际正文。 */
  pointer-events: none; /* 点击提示仍聚焦编辑器。 */
}
.lan-chat-rich-editor :deep(ul), .lan-chat-rich-editor :deep(ol) {
  margin: 0; /* 保持列表紧凑，与截图的正文行高一致。 */
  padding-left: 28px; /* 为项目符号与两位序号留出空间。 */
}
.lan-chat-rich-editor :deep(li::marker) {
  color: var(--brand-primary); /* 列表符号使用截图的蓝色。 */
}
.lan-chat-rich-editor :deep(blockquote) {
  margin: 4px 0; /* 引用与上下文保留 4 像素间隔。 */
  padding-left: 12px; /* 引用正文与竖线间距为 12 像素。 */
  border-left: 3px solid var(--border-color); /* 引用块采用主题分隔线。 */
}
.lan-chat-rich-editor :deep(a) {
  color: var(--brand-primary); /* 链接保持可识别的蓝色。 */
  text-decoration: underline; /* 不仅依赖颜色表达链接语义。 */
}
.lan-chat-rich-editor :deep(.lark-codeblock) {
  margin: 6px 0 12px; /* 代码卡片与正文、工具栏保留清晰间隔。 */
}
.lan-chat-rich-editor :deep(.codeblock-collapse-btn),
.lan-chat-rich-editor :deep(.codeblock-tool-divider) {
  display: none; /* 聊天卡片按截图直接显示语言和工具，省略文档专用折叠标题与分隔线。 */
}
.lan-chat-rich-editor :deep(.codeblock-toolbar-right) {
  width: 100%; /* 语言位于最左侧，换行和复制位于最右侧。 */
}
.lan-chat-rich-editor :deep(.codeblock-lang-anchor) {
  margin-right: auto; /* 吃掉中间空白，让右侧工具对齐卡片边缘。 */
}
.lan-chat-rich-editor :deep(.codeblock-lang-dropdown) {
  left: 0; /* 语言入口已移到左侧，菜单向右展开，避免越过聊天面板左边界。 */
  right: auto; /* 清除文档版右对齐定位。 */
}
.lan-chat-rich-editor :deep(.lark-codeblock-body) {
  min-height: 64px; /* 空代码块保留首行行号和输入空间，对齐截图中的浅灰卡片。 */
}
</style>
