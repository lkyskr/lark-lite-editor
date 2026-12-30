<script setup lang="ts">
import { isImeKey } from '@/utils/ui/keyboard'; // 识别输入法正在处理的按键，避免误触发编辑命令。
import { showAlert } from '@/utils/ui/dialog'; // 引入统一样式的异步弹窗，等待用户选择后继续原有操作。
import { onBeforeUnmount, ref, watch } from 'vue'; // 引入 Vue 组合式 API
import { useEditor, EditorContent, type Editor } from '@tiptap/vue-3'; // 引入 TipTap Vue 3 钩子与编辑容器
import type { Editor as CoreEditor } from '@tiptap/core'; // 引入内核编辑器类型供辅助函数复用
import StarterKit from '@tiptap/starter-kit'; // 引入基础富文本套件
import { Clipboard } from '@/extensions/Clipboard'; // 过滤外部粘贴格式并隔离文字粘贴的撤销步骤。
import Placeholder from '@tiptap/extension-placeholder'; // 引入占位提示扩展
import Underline from '@tiptap/extension-underline'; // 引入下划线扩展
import TextStyle from '@tiptap/extension-text-style'; // 引入文字样式基础扩展
import Color from '@tiptap/extension-color'; // 引入字体颜色扩展
import Highlight from '@tiptap/extension-highlight'; // 引入背景高亮扩展
import Link from '@tiptap/extension-link'; // 引入超链接扩展
import TaskList from '@tiptap/extension-task-list'; // 引入待办任务列表扩展
import TaskItem from '@tiptap/extension-task-item'; // 引入待办复选框扩展
import { SortableTableView } from '@/extensions/blocks/SortableTableView'; // 在可调列宽视图上提供边缘排序和追加。
import Table from '@tiptap/extension-table'; // 引入表格核心扩展
import TableRow from '@tiptap/extension-table-row'; // 引入表格行扩展
import TableCell from '@tiptap/extension-table-cell'; // 引入普通单元格扩展
import TableHeader from '@tiptap/extension-table-header'; // 引入表头单元格扩展
import { CalloutExtension } from '@/extensions/blocks/Callout'; // 引入飞书高亮块扩展
import { ImageNodeExtension } from '@/extensions/images/ImageNode'; // 引入本地图片扩展
import { LarkCodeBlockExtension } from '@/extensions/code/LarkCodeBlock'; // 引入多语言高亮代码块扩展
import { HeadingFold } from '@/extensions/blocks/HeadingFold'; // 仅在编辑视图提供章节折叠。
import { SlashCommandExtension } from '@/extensions/commands/SlashCommand'; // 引入斜杠命令扩展
import FloatingBubbleMenu from './FloatingBubbleMenu.vue'; // 引入划词悬浮格式工具栏
import TableToolbar from './TableToolbar.vue'; // 引入表格悬浮工具栏
import BlockHandle from './BlockHandle.vue'; // 引入左侧常驻块句柄与飞书插入面板
import ContextMenu, { type ContextMenuEntry } from '@/components/common/ContextMenu.vue'; // 引入通用右键菜单组件
import {
  Copy, // 复制图标
  Scissors, // 剪切图标
  ClipboardPaste, // 粘贴图标
  Pilcrow, // 正文图标
  Heading1, // 一级标题图标
  Heading2, // 二级标题图标
  CheckSquare, // 待办列表图标
  Lightbulb, // 高亮块图标
  Code2, // 代码块图标
  Table as TableIcon, // 表格图标
  Minus, // 分割线图标
  RemoveFormatting, // 清除格式图标
  Rows3, // 插入行图标
  Columns3, // 插入列图标
  PanelTop, // 切换表头图标
  TableCellsMerge, // 合并单元格图标
  TableCellsSplit, // 拆分单元格图标
  Trash2, // 删除图标
  CheckCheck, // 全选图标
  Link2, // 引用文档或标题图标（M09）
} from 'lucide-vue-next'; // 引入 Lucide Vue 3 图标库
import { useImageUploads } from '@/features/documents/editor/useImageUploads'; // 两个图片入口共享当前文档的上传队列。
import { parseDocRefHref, type ParsedDocRef } from '@/features/documents/docRef'; // 引入内部文档引用解析工具（M09）
import type { DocItem, OutlineHeading } from '@/types/document'; // 引入文档与大纲类型
import { countNonWhitespaceChars, extractHeadingsFast, isSameOutline } from '@/features/documents/editor/outlineMetrics'; // 引入 Q09 长文档大纲剪枝与零分配字数统计工具。

const props = defineProps<{ // 定义核心编辑器画布 Props
  doc: DocItem; // 当前激活文档
}>(); // Props 结束

const emit = defineEmits<{ // 定义向 App 派发的编辑器事件
  (e: 'change-title', title: string): void; // 标题变更
  (e: 'change-icon', icon: string): void; // 图标变更
  (e: 'change-content', html: string): void; // 正文 HTML 变更
  (e: 'outline-change', headings: OutlineHeading[]): void; // 大纲变更
  (e: 'word-count-change', count: number): void; // 字数变更
  (e: 'editor-ready', editor: Editor | null): void; // 实例就绪
  (e: 'open-doc-ref', target: ParsedDocRef): void; // 点击内部文档或标题引用链接跳转（M09）
  (e: 'request-insert-doc-ref'): void; // 右键菜单请求弹出文档引用选择器（M09）
}>(); // Emits 结束

const DOC_EMOJI_OPTIONS = ['📘', '📝', '🚀', '💡', '📌', '📊', '🧠', '🎯', '🛠️', '🌿', '🔥', '📚']; // 文档顶部 Emoji 图标池

const emojiPickerOpen = ref(false); // 控制顶部文档图标选择浮层开关
const editorContainerRef = ref<HTMLDivElement | null>(null); // 持有编辑正文容器 DOM 引用
const editorContextMenu = ref<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null); // 正文右键菜单状态
const isSyncingDoc = ref(false); // 切换文档灌入内容期间的静默锁
const METRICS_REFRESH_DEBOUNCE_MS = 160; // 长文档高频输入时合并大纲与字数刷新的防抖间隔（毫秒）。
let metricsRefreshTimer: number | null = null; // 延迟刷新大纲与字数的定时器句柄。
let lastEmittedOutline: OutlineHeading[] = []; // 缓存上次派发的大纲快照，内容未变时跳过重绘。
let lastEmittedWordCount = -1; // 缓存上次派发的字数，未变化时不重复触发更新。

/**
 * 取消尚未触发的大纲与字数防抖定时器，无返回值。
 */
function clearMetricsRefreshTimer(): void {
  if (metricsRefreshTimer !== null) { // 存在待执行定时器时清理。
    window.clearTimeout(metricsRefreshTimer); // 清除定时器避免卸载或切换后回写旧文档。
    metricsRefreshTimer = null; // 重置句柄。
  }
}

/**
 * 从 ProseMirror 文档树提取全部 H1~H3 标题生成大纲（启用子树剪枝跳过段落、表格与代码块内部）。
 */
function extractHeadings(instance: CoreEditor): OutlineHeading[] { // 定义标题提取函数
  return extractHeadingsFast(instance.state.doc); // 使用剪枝版大纲提取器降低长文档遍历开销。
} // 提取函数结束

/**
 * 统计文档正文非空白字符数（零额外字符串分配）。
 */
function countCharacters(instance: CoreEditor): number { // 定义字数统计函数
  return countNonWhitespaceChars(instance.state.doc.textContent); // 线性扫描非空白字符。
} // 统计函数结束

/**
 * 立即同步大纲与字数统计到父组件，force 为真时跳过快照去重（用于切换文档）。
 */
function emitMetricsNow(instance: CoreEditor, force = false): void {
  const nextHeadings = extractHeadings(instance); // 提取最新大纲。
  if (force || !isSameOutline(lastEmittedOutline, nextHeadings)) { // 仅在大纲实际变更或强制刷新时派发。
    lastEmittedOutline = nextHeadings; // 更新缓存快照。
    emit('outline-change', nextHeadings); // 通知更新右侧大纲面板。
  }
  const nextWordCount = countCharacters(instance); // 计算最新字数。
  if (force || nextWordCount !== lastEmittedWordCount) { // 仅在字数变化或强制刷新时派发。
    lastEmittedWordCount = nextWordCount; // 更新缓存字数。
    emit('word-count-change', nextWordCount); // 通知更新字数显示。
  }
}

/**
 * 高频输入期间防抖合并大纲与字数刷新，降低长文档主线程阻塞。
 */
function scheduleMetricsRefresh(instance: CoreEditor): void {
  clearMetricsRefreshTimer(); // 重置上一次未执行的定时器。
  metricsRefreshTimer = window.setTimeout(() => { // 160ms 后批量刷新一次。
    metricsRefreshTimer = null; // 清理已触发句柄。
    if (!instance.isDestroyed) { // 确保编辑器尚未卸载。
      emitMetricsNow(instance); // 同步最新大纲与字数。
    }
  }, METRICS_REFRESH_DEBOUNCE_MS);
}

// 无参读取当前文档 ID，返回字符串供队列监听，切换文档时取消旧任务。
const { uploads, start, run, cancel } = useImageUploads(() => props.doc.id); // uploads 展示任务，start 新建，run 重试，cancel 取消。

const editor = useEditor({ // 初始化 TipTap Vue 3 编辑器实例
  extensions: [ // 注册全套类飞书扩展
    StarterKit.configure({ // 基础套件
      heading: { levels: [1, 2, 3] }, // 支持 H1~H3
      codeBlock: false, // 关闭默认代码块，改用多语言高亮代码块
    }), // StarterKit 结束
    Placeholder.configure({ // 占位提示（禁止在表格单元格内显示）
      includeChildren: false, // 仅限顶层块显示
      placeholder: ({ node }) => { // 按节点类型提示
        if (node.type.name === 'heading') return '请输入标题...'; // 标题提示
        return '输入“/”快速插入内容'; // 飞书同款空行提示
      }, // 函数结束
    }), // Placeholder 结束
    Underline, // 下划线
    TextStyle, // 文字样式
    Color, // 字体颜色
    Highlight.configure({ multicolor: true }), // 多色背景高亮
    Link.configure({ // 超链接（允许内部 lark-doc:// 协议并由点击事件统一分派 M09）
      openOnClick: false, // 禁止默认跳转，交由 handleDOMEvents.click 区分内外链
      autolink: true, // 自动识别外部 URL
      validate: (href) => /^(https?:|mailto:|tel:|lark-doc:\/\/)/i.test(href), // 允许内部文档引用协议
    }), // 超链接配置结束
    TaskList, // 待办清单容器
    TaskItem.configure({ nested: true }), // 嵌套待办项
    Table.configure({ resizable: true, View: SortableTableView }), // 保留列宽调整并启用自定义表格视图。
    TableRow, // 表格行
    TableHeader, // 表头单元格
    TableCell, // 普通单元格
    CalloutExtension, // 飞书五色高亮块
    ImageNodeExtension, // 本地图片节点
    LarkCodeBlockExtension, // 多语言高亮代码块
    HeadingFold, // 依据标题级别隐藏其正文，保留导出内容。
    SlashCommandExtension, // 斜杠命令 / 菜单
    Clipboard, // 文字粘贴保留语义格式，图片文件仍由上传入口处理。
  ], // 扩展数组结束
  content: props.doc.content, // 加载初始文档 HTML
  editorProps: { // 配置底层 ProseMirror 属性
    handleDOMEvents: { // 在斜杠菜单和正文快捷键之前识别组合输入，并拦截内部文档引用链接点击（M09）
      // _view 为当前编辑器视图，event 为原生键盘事件。返回真时跳过后续编辑命令，保留输入法默认行为。
      keydown: (_view, event) => isImeKey(event), // 仅接管组合输入按键，不调用 preventDefault。
      click: (_view, event) => { // 拦截链接点击，区分内部文档引用与外部链接
        const anchor = (event.target as HTMLElement | null)?.closest('a[href]') as HTMLAnchorElement | null; // 查找点击的链接元素
        if (!anchor) return false; // 非链接放行
        const href = anchor.getAttribute('href') || ''; // 读取链接地址
        const docRef = parseDocRefHref(href); // 尝试解析内部文档引用
        if (docRef) { // 命中内部引用链接
          event.preventDefault(); // 阻止浏览器导航
          emit('open-doc-ref', docRef); // 派发给 App.vue 跳转或提示已删除
          return true; // 消费点击事件
        } // 内部引用结束
        if (/^(https?:|mailto:|tel:)/i.test(href)) { // 外部常规链接在新标签打开
          event.preventDefault(); // 阻止当前页跳转
          window.open(href, '_blank', 'noopener,noreferrer'); // 新窗口安全打开
          return true; // 消费事件
        } // 外部链接结束
        return false; // 其他放行
      }, // 点击拦截结束
    },
    attributes: { class: 'lark-prosemirror-content' }, // 绑定排版样式类
    handlePaste: (view, event) => { // 支持 Ctrl+V 直接粘贴剪贴板图片并自动落盘到 data/uploads/
      const items = event.clipboardData?.items; // 读取剪贴板数据项
      if (!items) return false; // 空内容放行
      for (const item of Array.from(items)) { // 遍历数据项
        if (item.type.startsWith('image/')) { // 匹配到图片
          const file = item.getAsFile(); // 提取图片文件
          if (!file) continue; // 无效跳过
          event.preventDefault(); // 拦截默认粘贴
          // 上传剪贴板文件，回调接收落盘路径 savedUrl 并修改当前选区，无返回值，异常由队列处理。
          start(file, (savedUrl) => { // 仅在来源文档仍有效时执行。
            const node = view.state.schema.nodes.customImage?.create({ src: savedUrl, alt: '粘贴的图片' }); // 用路径和替代文本构造图片节点。
            if (node) view.dispatch(view.state.tr.replaceSelectionWith(node)); // 保持原有选区替换行为。
          });
          return true; // 已消费粘贴事件
        } // 图片判断结束
      } // 遍历结束
      return false; // 非图片放行
    }, // handlePaste 结束
  }, // editorProps 结束
  onUpdate: ({ editor: current }) => { // 正文变更同步上层防抖保存与大纲/字数
    if (isSyncingDoc.value) return; // 切换文档期间静默
    emit('change-content', current.getHTML()); // 同步 HTML
    scheduleMetricsRefresh(current); // 防抖合并大纲与字数刷新，避免长文档逐字全树扫描。
  }, // onUpdate 结束
}); // useEditor 初始化结束

watch( // 编辑器实例就绪时通知父组件并初始化大纲与字数
  editor, // 监听编辑器 Ref
  (instance) => { // 实例变化回调
    emit('editor-ready', instance ?? null); // 回传实例
    if (instance) { // 存在实例时同步大纲与字数
      emitMetricsNow(instance, true); // 首次就绪立即刷新大纲与字数。
    } // 判空结束
  }, // 回调结束
  { immediate: true }, // 立即触发一次
); // watch 结束

watch( // 切换左侧文档或外部同步（草稿恢复/冲突重载）时静默加载目标文档正文
  () => [props.doc.id, props.doc.content] as const, // 同时监听文档 ID 与外部正文变化
  ([nextId, nextContent], [prevId]) => { // 变化回调
    const instance = editor.value; // 取出编辑器实例
    if (!instance) return; // 未就绪退出
    const targetHtml = nextContent || '<p></p>'; // 兜底空段落
    if (nextId === prevId && instance.getHTML() === targetHtml) return; // 同文档打字回流内容一致时跳过避免光标跳动
    clearMetricsRefreshTimer(); // 切换文档前清理旧文档待触发的大纲刷新。
    isSyncingDoc.value = true; // 开启静默同步锁
    instance.chain().setMeta('addToHistory', false).setContent(targetHtml, false).run(); // 异步加载与外部同步不属于用户输入，禁止撤销到加载前的占位正文。
    emitMetricsNow(instance, true); // 切换后立即刷新目标文档大纲与字数。
    isSyncingDoc.value = false; // 释放锁
  }, // 回调结束
); // watch 结束

onBeforeUnmount(() => { // 卸载时销毁 TipTap 实例释放内存
  clearMetricsRefreshTimer(); // 释放未执行的大纲刷新定时器。
  editor.value?.destroy(); // 销毁编辑器
}); // 生命周期结束

/**
 * 选中顶部新文档图标并关闭浮层
 */
function handleSelectDocEmoji(emoji: string): void { // 定义图标选择函数
  emit('change-icon', emoji); // 通知更新图标
  emojiPickerOpen.value = false; // 关闭浮层
} // 函数结束

/**
 * 处理标题的 event 回车事件，选词时不干预，否则取消默认行为并聚焦正文开头，无返回值。
 */
function handleTitleEnter(event: KeyboardEvent): void { // 接收原始键盘事件以识别组合输入。
  if (isImeKey(event)) return; // 候选词确认时保持标题焦点。
  event.preventDefault(); // 仅普通回车阻止默认行为。
  editor.value?.commands.focus('start'); // 聚焦正文开头
} // 函数结束

/**
 * 点击文档末尾下方空白区域时聚焦末尾空行；若最后一块不是空段落则在末尾新增一行并聚焦。
 */
function focusOrAppendTrailingParagraph(): void { // 定义末尾空白点击续写处理函数
  const instance = editor.value; // 获取当前 TipTap 编辑器实例
  if (!instance) return; // 实例未就绪时直接返回
  const { doc } = instance.state; // 读取当前文档节点树
  const lastChild = doc.lastChild; // 获取文档最后一个顶层块节点
  if (lastChild && lastChild.type.name === 'paragraph' && lastChild.content.size === 0) { // 若最后一块已是空段落则直接聚焦避免重复空行
    instance.chain().focus('end').run(); // 将光标聚焦至末尾空段落
    return; // 处理完毕退出
  } // 空段落判断结束
  const endPos = doc.content.size; // 读取文档末尾插入位置
  instance.chain().insertContentAt(endPos, { type: 'paragraph' }).focus(endPos + 1).run(); // 在文档末尾新增空段落并将光标定位到新行内
} // 末尾续写函数结束

/**
 * 处理画布外层空白区点击，仅当点击位于正文底部以下时触发末尾新增行。
 */
function handleCanvasBlankClick(event: MouseEvent): void { // 定义滚动画布空白区点击处理函数
  if (event.button !== 0) return; // 仅响应鼠标左键点击
  const target = event.target as HTMLElement | null; // 读取实际点击目标元素
  if (!target) return; // 无目标时退出
  const isBlankContainer = // 判断点击是否直接落在空白容器而非正文节点或控件上
    target.classList.contains('lark-editor-scroll-area') || // 滚动区空白
    target.classList.contains('lark-editor-paper') || // 纸张区空白
    target.classList.contains('lark-editor-body'); // 正文外层容器空白
  if (!isBlankContainer) return; // 非空白容器点击直接放行
  const proseMirrorEl = editorContainerRef.value?.querySelector('.lark-prosemirror-content'); // 查询正文根元素边界
  if (!proseMirrorEl) return; // 正文尚未挂载时退出
  const rect = proseMirrorEl.getBoundingClientRect(); // 测量正文当前底边位置
  if (event.clientY > rect.bottom) { // 仅当点击落在正文最后一块的下方时触发
    focusOrAppendTrailingParagraph(); // 聚焦末尾空行或新增一行
  } // 纵坐标判断结束
} // 画布空白点击处理结束

/**
 * 正文编辑区智能右键菜单（自动区分表格单元格内与普通正文块）
 */
function handleEditorContextMenu(event: MouseEvent): void { // 定义正文右键处理函数
  const instance = editor.value; // 读取编辑器实例
  if (!instance) return; // 未就绪退出
  event.preventDefault(); // 阻止浏览器默认菜单

  const { from, to } = instance.state.selection; // 读取选区起止位置
  const hasSelection = from !== to; // 是否有划选文字
  const selectedText = hasSelection ? instance.state.doc.textBetween(from, to, '\n') : ''; // 选中文本
  const inTable = instance.isActive('table'); // 是否位于表格单元格内

  const items: ContextMenuEntry[] = []; // 初始化菜单项数组

  if (inTable) { // 表格内优先展示飞书表格专属快捷操作
    items.push(
      { id: 'tbl-add-row-before', label: '在上方插入行', icon: Rows3, onClick: () => instance.chain().focus().addRowBefore().run() }, // 上方插行
      { id: 'tbl-add-row-after', label: '在下方插入行', icon: Rows3, onClick: () => instance.chain().focus().addRowAfter().run() }, // 下方插行
      { id: 'tbl-add-col-before', label: '在左侧插入列', icon: Columns3, onClick: () => instance.chain().focus().addColumnBefore().run() }, // 左侧插列
      { id: 'tbl-add-col-after', label: '在右侧插入列', icon: Columns3, onClick: () => instance.chain().focus().addColumnAfter().run() }, // 右侧插列
      { type: 'divider', id: 'div-t1' }, // 分割线
      { id: 'tbl-header', label: '切换表头行底色', icon: PanelTop, onClick: () => instance.chain().focus().toggleHeaderRow().run() }, // 表头切换
      { id: 'tbl-merge', label: '合并选中单元格', icon: TableCellsMerge, disabled: !instance.can().mergeCells(), onClick: () => instance.chain().focus().mergeCells().run() }, // 合并
      { id: 'tbl-split', label: '拆分单元格', icon: TableCellsSplit, disabled: !instance.can().splitCell(), onClick: () => instance.chain().focus().splitCell().run() }, // 拆分
      { type: 'divider', id: 'div-t2' }, // 分割线
      { id: 'tbl-del-row', label: '删除当前行', icon: Trash2, danger: true, onClick: () => instance.chain().focus().deleteRow().run() }, // 删行
      { id: 'tbl-del-col', label: '删除当前列', icon: Trash2, danger: true, onClick: () => instance.chain().focus().deleteColumn().run() }, // 删列
      { id: 'tbl-del-all', label: '删除整个表格', icon: Trash2, danger: true, onClick: () => instance.chain().focus().deleteTable().run() }, // 删表
      { type: 'divider', id: 'div-t3' }, // 分割线
    ); // 表格操作结束
  } // 表格分支结束

  items.push( // 通用剪贴板操作
    { id: 'ed-copy', label: '复制', shortcut: 'Ctrl+C', icon: Copy, disabled: !hasSelection, onClick: () => { void navigator.clipboard?.writeText(selectedText); } }, // 复制
    {
      id: 'ed-cut', // 剪切
      label: '剪切', // 文案
      shortcut: 'Ctrl+X', // 快捷键
      icon: Scissors, // 图标
      disabled: !hasSelection, // 无选区禁用
      onClick: () => { void navigator.clipboard?.writeText(selectedText); instance.chain().focus().deleteSelection().run(); }, // 复制并删除选区
    },
    {
      id: 'ed-paste', // 粘贴纯文本
      label: '粘贴纯文本', // 文案
      shortcut: 'Ctrl+V', // 快捷键
      icon: ClipboardPaste, // 图标
      onClick: async () => { // 读取剪贴板
        try { // 捕获权限异常
          const clipText = await navigator.clipboard.readText(); // 读取纯文本
          if (clipText) instance.chain().focus().insertContent(clipText).run(); // 插入正文
        } catch { // 降级提示
          await showAlert('浏览器限制了脚本读取剪贴板，请直接使用 Ctrl+V 粘贴。'); // 提示用户
        } // 捕获结束
      }, // 粘贴结束
    },
  ); // 剪贴板结束

  if (!inTable) { // 非表格区提供常用块转换与快捷插入
    items.push(
      { type: 'divider', id: 'div-e1' }, // 分割线
      { id: 'turn-p', label: '转为正文段落', icon: Pilcrow, onClick: () => instance.chain().focus().setParagraph().run() }, // 正文
      { id: 'turn-h1', label: '转为一级标题', icon: Heading1, onClick: () => instance.chain().focus().setHeading({ level: 1 }).run() }, // H1
      { id: 'turn-h2', label: '转为二级标题', icon: Heading2, onClick: () => instance.chain().focus().setHeading({ level: 2 }).run() }, // H2
      { id: 'turn-task', label: '待办清单', icon: CheckSquare, onClick: () => instance.chain().focus().toggleTaskList().run() }, // 待办
      { id: 'insert-callout', label: '插入高亮块', icon: Lightbulb, onClick: () => instance.chain().focus().insertCallout({ theme: 'blue', emoji: '💡' }).run() }, // 高亮块
      { id: 'insert-code', label: '插入代码块', icon: Code2, onClick: () => instance.chain().focus().toggleCodeBlock().run() }, // 代码块
      { id: 'insert-table', label: '插入表格 (3×4)', icon: TableIcon, onClick: () => instance.chain().focus().insertTable({ rows: 3, cols: 4, withHeaderRow: false }).run() }, // 表格
      { id: 'insert-doc-ref', label: '引用文档或标题', icon: Link2, onClick: () => emit('request-insert-doc-ref') }, // M09 内部引用
      { id: 'insert-hr', label: '插入分割线', icon: Minus, onClick: () => instance.chain().focus().setHorizontalRule().run() }, // 分割线
    ); // 块操作结束
  } // 非表格判断结束

  items.push({ type: 'divider', id: 'div-e2' }); // 分割线
  if (hasSelection) { // 划选文字时显示清除格式
    items.push({ id: 'clear-format', label: '清除文字格式', icon: RemoveFormatting, onClick: () => instance.chain().focus().unsetAllMarks().run() }); // 清除格式
  } // 选区判断结束
  items.push({ id: 'select-all', label: '全选正文', shortcut: 'Ctrl+A', icon: CheckCheck, onClick: () => instance.chain().focus().selectAll().run() }); // 全选

  editorContextMenu.value = { x: event.clientX, y: event.clientY, items }; // 弹出菜单
} // 编辑区右键结束
</script>

<template>
  <main class="lark-editor-scroll-area" @click="handleCanvasBlankClick">
    <!-- 任务区固定在滚动容器顶部，长文档编辑时仍可取消。 -->
    <div v-if="uploads.size" role="status" style="position: sticky; top: 0; z-index: 5; background: Canvas; color: CanvasText; text-align: center">
      <!-- task 为单张图片任务，index 用作无内部状态的展示行序号。 -->
      <div v-for="(task, index) in uploads" :key="index">
        <!-- 显示文件名并区分进行中与失败状态。 -->
        {{ task.file.name }} · {{ task.error || '正在上传图片…' }}
        <!-- 失败时允许重读原文件。 -->
        <button v-if="task.error" type="button" @click="run(task)">重试</button>
        <!-- 取消后丢弃异步返回结果。 -->
        <button type="button" @click="cancel(task)">取消</button>
      </div>
    </div>
    <article class="lark-editor-paper">
      <header class="lark-doc-header">
        <div class="doc-emoji-picker-anchor">
          <button
            type="button"
            class="doc-header-emoji-btn"
            title="更换文档图标"
            @click="emojiPickerOpen = !emojiPickerOpen"
          >
            {{ doc.icon || '📄' }}
          </button>
          <div v-if="emojiPickerOpen" class="doc-emoji-popover">
            <button
              v-for="emoji in DOC_EMOJI_OPTIONS"
              :key="emoji"
              type="button"
              class="emoji-option-btn"
              @click="handleSelectDocEmoji(emoji)"
            >
              {{ emoji }}
            </button>
          </div>
        </div>

        <!-- 回车交给标题处理函数判断，避免提前阻止选词。 -->
        <input
          type="text"
          class="lark-doc-title-input"
          placeholder="请输入文档标题..."
          :value="doc.title"
          @input="emit('change-title', ($event.target as HTMLInputElement).value)"
          @keydown.enter="handleTitleEnter"
        />

        <div class="lark-doc-subtitle">
          <span>SQLite 自动保存</span>
          <span>·</span>
          <span>按 <code>/</code> 或点击左侧 <code>+</code> 插入内容</span>
        </div>
      </header>

      <div ref="editorContainerRef" class="lark-editor-body" @contextmenu="handleEditorContextMenu">
        <div class="lark-block-handle-slot">
          <!-- 将当前文档的上传入口传给块菜单。 -->
          <BlockHandle :upload="start" v-if="editor" :editor="editor" :container-el="editorContainerRef" />
        </div>
        <div class="lark-bubble-menu-slot">
          <FloatingBubbleMenu v-if="editor" :editor="editor" />
        </div>
        <div class="lark-table-toolbar-slot">
          <TableToolbar v-if="editor" :editor="editor" />
        </div>
        <EditorContent v-if="editor" :editor="editor" />
        <!-- 文档末尾下方的空白点击热区，便于最后一块为图片/表格/代码块时点击新增一行。 -->
        <div
          v-if="editor"
          class="lark-editor-trailing-space"
          aria-hidden="true"
          @click="focusOrAppendTrailingParagraph"
        />

        <ContextMenu
          v-if="editorContextMenu"
          :x="editorContextMenu.x"
          :y="editorContextMenu.y"
          :items="editorContextMenu.items"
          @close="editorContextMenu = null"
        />
      </div>
    </article>
  </main>
</template>
