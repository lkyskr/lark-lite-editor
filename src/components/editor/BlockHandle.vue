<script setup lang="ts">
import { showPrompt } from '../../utils/ui/dialog'; // 引入统一样式的异步弹窗，等待用户选择后继续原有操作。
import { blockConversions } from '../../features/editor/blockConversions'; // 统一计算当前块兼容的转换目标。
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'; // 引入 Vue 组合式 API
import { closeHistory } from '@tiptap/pm/history'; // 将每次块操作与此前输入分成独立撤销步骤。
import type { Editor } from '@tiptap/vue-3'; // 引入 TipTap 编辑器类型
import {
  Plus, // 飞书风格加号插入图标
  GripVertical, // 飞书风格六点管理句柄图标
  Heading1, // 一级标题图标
  Heading2, // 二级标题图标
  Heading3, // 三级标题图标
  ListOrdered, // 有序列表图标
  List, // 无序列表图标
  CheckSquare, // 待办任务图标
  Braces, // 代码块花括号图标
  Quote, // 引用块图标
  Lightbulb, // 高亮块图标
  Minus, // 分割线图标
  Table, // 表格图标
  Link2, // 链接图标
  Image as ImageIcon, // 本地图片图标
  FileSpreadsheet, // 模板图标
  ChevronRight, // 右侧展开小箭头
  ArrowUp, // 上移块图标
  ArrowDown, // 下移块图标
  Copy, // 复制块图标
  Trash2, // 删除块图标
} from 'lucide-vue-next'; // 引入 Lucide Vue 3 图标库

interface ActiveBlockInfo { // 定义当前锚定的顶层块坐标与范围信息
  index: number; // 顶层节点下标
  pos: number; // 文档起始偏移量
  nodeSize: number; // 节点长度
  top: number; // 句柄相对容器顶部的像素纵坐标
  isEmpty: boolean; // 是否为空段落
} // 接口结束

const props = defineProps<{ // 声明接收编辑器实例与外层正文容器引用
  /** 将 file 图片加入当前文档队列，成功后调用 insert 插入 url 对应图片，两者均无返回值，失败由队列处理。 */
  upload: (file: File, insert: (url: string) => void) => void;
  editor: Editor; // 当前 TipTap 编辑器实例
  containerEl: HTMLDivElement | null; // 编辑器外层定位容器 DOM
}>(); // Props 结束

const WEEKLY_REPORT_TEMPLATE = [ // 预设“工作周报”一键插入模板 HTML
  '<h2>📅 工作周报</h2>', // 周报标题
  '<div data-callout="true" data-theme="blue" data-emoji="🎯"><p><strong>本周核心目标：</strong>在此概述本周最重要的 1~2 项交付成果。</p></div>', // 目标高亮块
  '<h3>一、本周完成</h3>', // 小节一
  '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>已完成的关键事项 1</p></li><li data-type="taskItem" data-checked="true"><p>已完成的关键事项 2</p></li></ul>', // 已完成待办
  '<h3>二、下周计划</h3>', // 小节二
  '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>下周重点推进事项 1</p></li><li data-type="taskItem" data-checked="false"><p>下周重点推进事项 2</p></li></ul>', // 下周计划
  '<h3>三、风险与需要协助</h3>', // 小节三
  '<blockquote><p>暂无阻塞问题 / 在此列出需要协调的资源。</p></blockquote>', // 风险说明
].join(''); // 模板拼接结束

const MEETING_NOTES_TEMPLATE = [ // 预设“会议纪要”一键插入模板 HTML
  '<h2>📝 会议纪要</h2>', // 纪要标题
  '<table><tbody><tr><th><p>会议主题</p></th><td><p>填写会议名称</p></td><th><p>日期</p></th><td><p>2026-12-29</p></td></tr><tr><th><p>参会人</p></th><td colspan="3"><p>填写参会人员名单</p></td></tr></tbody></table>', // 基础信息表
  '<h3>📌 讨论要点与结论</h3>', // 结论小节
  '<ul><li><p>议题一结论：</p></li><li><p>议题二结论：</p></li></ul>', // 议题列表
  '<h3>✅ 行动项（Action Items）</h3>', // 行动项小节
  '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>待跟进任务（负责人 / 截止时间）</p></li></ul>', // 行动待办
].join(''); // 模板拼接结束

const activeBlock = ref<ActiveBlockInfo | null>(null); // 当前锚定的顶层块
const openMenu = ref<'none' | 'insert' | 'manage' | 'convert'>('none'); // 控制当前展开的是插入面板还是块管理菜单
const wrapperRef = ref<HTMLDivElement | null>(null); // 持有句柄根 DOM 引用
const imageInputRef = ref<HTMLInputElement | null>(null); // 持有隐藏图片选择框引用
const isPointerOnHandle = ref(false); // 标记鼠标是否停留在句柄区域防止切行抖动

/**
 * 按顶层块下标计算精确的句柄纵坐标与文档偏移
 */
function computeBlockInfoByIndex(index: number): ActiveBlockInfo | null { // 定义块信息计算函数
  const container = props.containerEl; // 获取外层容器 DOM
  if (!container) return null; // 容器未挂载退出
  const proseMirrorEl = container.querySelector('.ProseMirror') as HTMLElement | null; // 查找编辑根节点
  if (!proseMirrorEl) return null; // 未找到退出

  const doc = props.editor.state.doc; // 获取文档树
  if (index < 0 || index >= doc.childCount) return null; // 索引越界保护
  const topChildEl = proseMirrorEl.children[index] as HTMLElement | undefined; // 查找目标顶层 DOM
  if (!topChildEl) return null; // 不存在退出

  let offset = 0; // 累加前置兄弟节点长度
  for (let i = 0; i < index; i += 1) { // 遍历前置节点
    offset += doc.child(i).nodeSize; // 累加偏移量
  } // 循环结束

  const targetNode = doc.child(index); // 获取目标节点
  const containerRect = container.getBoundingClientRect(); // 读取容器矩形
  const blockRect = topChildEl.getBoundingClientRect(); // 读取目标块矩形
  const top = Math.max(0, blockRect.top - containerRect.top + 1); // 计算句柄对齐顶部位置
  const isEmpty = targetNode.type.name === 'paragraph' && targetNode.textContent.trim() === ''; // 判断空段落

  return { index, pos: offset, nodeSize: targetNode.nodeSize, top, isEmpty }; // 返回计算结果
} // 计算函数结束

/**
 * 自动跟随当前光标所在的顶层块常驻显示左侧 + 按钮
 */
function syncToSelectionBlock(): void { // 定义光标跟随同步函数
  if (openMenu.value !== 'none' || isPointerOnHandle.value) return; // 菜单展开或鼠标在句柄上时锁定
  const { $from } = props.editor.state.selection; // 读取当前选区起始解析位置
  const topIndex = $from.depth >= 1 ? $from.index(0) : 0; // 获取顶层块下标
  const info = computeBlockInfoByIndex(topIndex); // 计算坐标
  if (info) activeBlock.value = info; // 更新锚定块
} // 同步函数结束

/**
 * 鼠标在正文区移动时平滑切换悬停块，移入左侧句柄通道后锁定不消失
 */
function handleContainerMouseMove(event: MouseEvent): void { // 定义鼠标移动监听函数
  if (openMenu.value !== 'none' || isPointerOnHandle.value) return; // 锁定期间不切行
  const container = props.containerEl; // 获取外层容器
  if (!container) return; // 判空退出
  const proseMirrorEl = container.querySelector('.ProseMirror') as HTMLElement | null; // 查找正文根节点
  if (!proseMirrorEl) return; // 判空退出

  const pmRect = proseMirrorEl.getBoundingClientRect(); // 读取正文水平范围
  if (event.clientX < pmRect.left) return; // 鼠标已进入左侧按钮安全通道，严格锁定当前行

  const topChildren = Array.from(proseMirrorEl.children) as HTMLElement[]; // 获取全部顶层块
  const matchedIndex = topChildren.findIndex((child) => { // 匹配鼠标纵坐标命中行
    const rect = child.getBoundingClientRect(); // 读取块矩形
    return event.clientY >= rect.top - 4 && event.clientY <= rect.bottom + 4; // 4px 缓冲命中
  }); // 匹配结束

  if (matchedIndex === -1) return; // 未命中时保持当前行不消失
  const info = computeBlockInfoByIndex(matchedIndex); // 计算命中块信息
  if (info) activeBlock.value = info; // 更新句柄位置
} // 鼠标移动监听结束

/**
 * 点击外部区域自动关闭插入或管理面板
 */
function handleClickOutside(event: MouseEvent): void { // 定义外部点击关闭函数
  if (wrapperRef.value && !wrapperRef.value.contains(event.target as Node)) { // 点击外部
    openMenu.value = 'none'; // 关闭面板
  } // 判断结束
} // 外部点击结束

/**
 * 按下 Esc 快速关闭面板
 */
function handleKeyDown(event: KeyboardEvent): void { // 定义 Esc 监听函数
  if (event.key === 'Escape') openMenu.value = 'none'; // 关闭面板
} // Esc 监听结束

watch(openMenu, (mode) => { // 随面板开关动态管理全局点击与 Esc 监听
  if (mode !== 'none') { // 面板打开时注册
    document.addEventListener('mousedown', handleClickOutside); // 注册点击
    document.addEventListener('keydown', handleKeyDown); // 注册按键
  } else { // 关闭时解绑
    if (!dragArea) blockRange.value = null; // 菜单转为拖动时继续保留原范围。
    document.removeEventListener('mousedown', handleClickOutside); // 解绑点击
    document.removeEventListener('keydown', handleKeyDown); // 解绑按键
  } // 开关判断结束
}); // watch 结束

watch( // 容器 DOM 就绪时绑定鼠标移动监听
  () => props.containerEl, // 监听容器变化
  (nextEl, prevEl) => { // 切换绑定
    prevEl?.removeEventListener('mousemove', handleContainerMouseMove); // 解绑旧容器
    nextEl?.addEventListener('mousemove', handleContainerMouseMove); // 绑定新容器
    syncToSelectionBlock(); // 立即同步一次位置
  }, // 回调结束
  { immediate: true }, // 立即执行
); // watch 结束

onMounted(() => { // 绑定 TipTap 选区与更新事件
  syncToSelectionBlock(); // 初始化位置
  props.editor.on('selectionUpdate', syncToSelectionBlock); // 光标移动同步
  props.editor.on('update', syncToSelectionBlock); // 内容变更同步
  props.editor.on('focus', syncToSelectionBlock); // 聚焦同步
}); // onMounted 结束

onBeforeUnmount(() => { // 卸载时彻底清理所有事件
  endDrag(); // 拖动期间退出编辑器时同步清除临时监听。
  props.editor.off('selectionUpdate', syncToSelectionBlock); // 解绑选区
  props.editor.off('update', syncToSelectionBlock); // 解绑更新
  props.editor.off('focus', syncToSelectionBlock); // 解绑聚焦
  props.containerEl?.removeEventListener('mousemove', handleContainerMouseMove); // 解绑鼠标移动
  document.removeEventListener('mousedown', handleClickOutside); // 解绑外部点击
  document.removeEventListener('keydown', handleKeyDown); // 解绑按键
}); // onBeforeUnmount 结束

/**
 * 统一执行飞书插入面板动作（空行原地转换，非空行在正下方新建后再插入）
 */
function runInsertAction(executor: () => void): void { // 定义统一插入调度函数
  if (!activeBlock.value) return; // 无锚定块退出
  if (activeBlock.value.isEmpty) { // 空段落直接聚焦原地替换
    props.editor.chain().focus().setTextSelection(activeBlock.value.pos + 1).run(); // 聚焦当前行
  } else { // 非空块在正下方插入新段落再聚焦
    const insertPos = activeBlock.value.pos + activeBlock.value.nodeSize; // 计算末尾位置
    props.editor.chain().focus().insertContentAt(insertPos, { type: 'paragraph' }).setTextSelection(insertPos + 1).run(); // 插入并聚焦
  } // 空行判断结束
  executor(); // 执行具体块命令
  openMenu.value = 'none'; // 自动收起插入面板
} // 调度函数结束

/**
 * 选中本地图片后上传落盘到 data/uploads/ 并插入轻量路径
 */
function handlePickLocalImage(event: Event): void { // 定义选图处理函数
  const input = event.target as HTMLInputElement; // 强转输入元素
  const file = input.files?.[0]; // 获取首个图片文件
  if (!file) return; // 未选退出
  // 上传选中的文件，回调接收落盘路径 savedUrl，调度插入且无返回值，异常交由队列处理。
  props.upload(file, (savedUrl) => { // 复用编辑器的上传与取消逻辑。
    // 无参执行块插入命令，修改正文且无返回值。
    runInsertAction(() => { // 按现有块菜单规则插入。
      props.editor.chain().focus().insertImage({ src: savedUrl, alt: file.name }).run(); // src 使用落盘路径，alt 沿用原文件名。
    });
  });
  input.value = ''; // 清空值以便重复选图
} // 选图函数结束

/**
 * 弹窗输入地址并插入超链接，无参数。
 * @returns 输入完成或取消后结束的 Promise；确认后修改编辑器内容，取消时收起菜单，弹窗 DOM 异常向上传递。
 */
async function handleInsertLinkBlock(): Promise<void> { // 定义插入链接函数
  const url = await showPrompt('请输入链接地址（例如 https://feishu.cn）：', 'https://'); // 弹窗输入
  if (!url || !url.trim()) { // 取消或为空退出
    openMenu.value = 'none'; // 关闭菜单
    return; // 返回
  } // 判空结束
  const normalized = /^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`; // 补全协议
  runInsertAction(() => { // 插入链接文本
    props.editor.chain().focus().insertContent(`<a href="${normalized}">${normalized}</a> `).run(); // 执行插入
  }); // 调度结束
} // 插入链接结束

/**
 * 根据 extend 是否按住 Shift，取光标锚点与悬停块之间的完整范围。返回节点边界和高亮坐标，定位失败返回空值，不改正文。
 */
function getBlockRange(extend: boolean) {
  const target = activeBlock.value; // 鼠标指向的顶层块。
  if (!target) return null; // 无有效句柄时不执行操作。
  const { doc, selection } = props.editor.state; // doc 为当前不可变文档快照，selection 提供光标锚点。
  const anchor = extend ? Math.min(selection.$anchor.index(0), doc.childCount - 1) : target.index; // 将嵌套列表内光标映射到整个列表。
  const first = computeBlockInfoByIndex(Math.min(anchor, target.index)); // 正向和反向选择统一取最早块。
  const last = computeBlockInfoByIndex(Math.max(anchor, target.index)); // 最后一个块包含在选区内。
  if (!first || !last) return null; // 文档切换期间可能尚未生成对应 DOM。
  const bottom = props.editor.view.dom.children[last.index].getBoundingClientRect().height; // 末块可见高度，单位像素。
  return { // 保留快照以避免异步更新后使用过时的节点偏移。
    doc, // 仅用于本次操作的原始文档。
    first, // 首块的下标、起点与坐标。
    last, // 末块的下标和节点大小。
    end: last.pos + last.nodeSize, // 文档区间的排他终点。
    count: last.index - first.index + 1, // 菜单显示的顶层块数。
    height: last.top - first.top + bottom, // 覆盖中间空隙的高亮高度，单位像素。
  };
}

const blockRange = shallowRef<ReturnType<typeof getBlockRange>>(null); // 菜单打开期间固定操作范围，避免 Vue 代理不可变文档。

/** 处理六点按钮点击事件 event，按 Shift 状态锁定单块或多块并切换菜单，无返回值。 */
function toggleBlockMenu(event: MouseEvent): void {
  props.editor.view.focus(); // 原生拖动按钮会获得焦点，点击管理时交还编辑器以便直接撤销。
  blockRange.value = getBlockRange(event.shiftKey); // 先读取光标位置，再打开菜单。
  openMenu.value = blockRange.value && openMenu.value !== 'manage' ? 'manage' : 'none'; // 再次点击关闭。
}

/** 将选择范围移至原文档顶层边界 dest，范围内落点不生效。无返回值，成功时提交一个可撤销事务。 */
function moveBlocks(dest: number): void {
  const range = blockRange.value; // 获取手柄操作开始时的范围。
  if (!range || range.doc !== props.editor.state.doc) return; // 文档已变化时丢弃旧位置。
  const { doc, first, end } = range; // doc 为原文档，first 标记首块，end 为末块之后的偏移。
  if (dest >= first.pos && dest <= end) return; // 放回原处或选区内部不产生历史记录。
  const tr = closeHistory(props.editor.state.tr); // 以独立事务记录整体移动。
  const content = doc.slice(first.pos, end).content; // 直接截取完整节点，保留标记、属性与子列表。
  tr.delete(first.pos, end); // 移除原区间。
  tr.insert(tr.mapping.map(dest), content); // 将原始落点映射到删除后的文档。
  props.editor.view.dispatch(tr); // 一次提交，撤销时整体还原。
  props.editor.view.focus(); // 拖放后恢复编辑器快捷键。
}

const dropTop = ref<number | null>(null); // 有效落点相对正文容器的纵向像素位置，空值隐藏指示线。
let dragArea: HTMLElement | null = null; // 仅手柄拖动期间接管当前编辑器滚动区的落点事件。

/** 将客户区纵坐标 y 映射到顶层块之间，更新指示线，返回原文档偏移或无效标记 null。 */
function locateDrop(y: number): number | null {
  dropTop.value = null; // 先清除上次位置，避免无效区域残留指示线。
  const range = blockRange.value; // 拖动开始时冻结的选区与文档。
  const container = props.containerEl; // 指示线相对定位的正文容器。
  if (!range || !container || range.doc !== props.editor.state.doc) return null; // 拖动中切换文档或发生编辑则拒绝提交。
  const blocks = props.editor.view.dom.children; // 仅使用编辑器顶层节点，嵌套列表作为一个整体。
  let pos = 0; // 当前候选边界在原文档中的位置。
  let line = 0; // 当前候选边界相对视口的纵坐标，单位像素。
  for (let index = 0; index < range.doc.childCount; index += 1) { // index 表示正在检查的顶层块下标。
    const rect = blocks[index]?.getBoundingClientRect(); // 读取滚动后的实时位置。
    if (!rect || !rect.height) { // 隐藏节点没有独立落点。
      pos += range.doc.child(index).nodeSize; // 跳过隐藏内容但保留其文档长度。
      continue; // 在下一个可见块前尝试定位。
    }
    if (y < rect.top + rect.height / 2) { // 指针位于块上半部时插入该块之前。
      line = rect.top; // 显示该块上边界。
      break; // 已找到最近落点。
    }
    pos += range.doc.child(index).nodeSize; // 指针在下半部或更低，继续检查下一块。
    line = rect.bottom; // 最后一块之后也允许作为落点。
  }
  if (pos >= range.first.pos && pos <= range.end) return null; // 排除没有顺序变化的落点。
  dropTop.value = line - container.getBoundingClientRect().top; // 换算为正文容器内像素。
  return pos; // 移动时再映射到删除后的坐标。
}

/** 处理拖动经过事件 event，接管原生放置并在滚动区上下边缘滚动，无返回值。 */
function previewDrop(event: DragEvent): void {
  if (!dragArea) return; // 非本组件发起的拖动不处理。
  event.preventDefault(); // 允许浏览器在滚动区发送 drop。
  event.stopPropagation(); // 防止编辑器将手柄当作外部内容插入。
  const bounds = dragArea.getBoundingClientRect(); // 读取可视滚动区域。
  const y = event.clientY; // 当前鼠标相对视口顶部的像素距离。
  if (y < bounds.top + 48) dragArea.scrollTop -= 32; // 靠近上沿时逐次向上滚动。
  else if (y > bounds.bottom - 48) dragArea.scrollTop += 32; // 靠近下沿时逐次向下滚动。
  const pos = locateDrop(y); // 滚动后重新计算落点。
  if (event.dataTransfer) event.dataTransfer.dropEffect = pos === null ? 'none' : 'move'; // 通过系统指针提示是否可放置。
}

/** 无参清理本次拖动的临时监听、指示线和快照，不写入正文，无返回值。 */
function endDrag(): void {
  dragArea?.removeEventListener('dragover', previewDrop, true); // 释放临时滚动监听。
  dragArea?.removeEventListener('drop', commitDrop, true); // 恢复编辑器的正常放置行为。
  dragArea = null; // 解除对滚动容器的引用。
  dropTop.value = null; // 隐藏指示线。
  blockRange.value = null; // 释放文档快照。
}

/** 处理有效放置事件 event，仅最终落点提交一次移动，结束时清理拖动态，无返回值。 */
function commitDrop(event: DragEvent): void {
  event.preventDefault(); // 禁止浏览器额外插入内容。
  event.stopPropagation(); // 防止 Tiptap 再执行一次放置。
  const dest = locateDrop(event.clientY); // 以释放瞬间的真实坐标为准。
  if (dest !== null) moveBlocks(dest); // 复用多块撤销与移动事务。
  endDrag(); // 提交后立即清理。
}

/** 处理六点手柄的原生拖动事件 event，冻结块范围并临时监听滚动区，无返回值。 */
function startDrag(event: DragEvent): void {
  const area = props.containerEl?.closest<HTMLElement>('.lark-editor-scroll-area'); // 限制可放置区域为当前文档画布。
  const range = openMenu.value === 'manage' ? blockRange.value : getBlockRange(event.shiftKey); // 已选多块时沿用选择，也可直接 Shift 拖动。
  if (!area || !range || !event.dataTransfer) { // 缺少有效来源时不进入拖动态。
    event.preventDefault(); // 取消浏览器拖动。
    return; // 保留原文档。
  }
  dragArea = area; // 菜单关闭时仍保留本次拖动的范围。
  blockRange.value = range; // 锁定拖动起点。
  openMenu.value = 'none'; // 隐藏遮挡落点的菜单。
  event.dataTransfer.effectAllowed = 'move'; // 仅支持移动操作。
  area.addEventListener('dragover', previewDrop, true); // 在编辑器收到拖动前更新落点。
  area.addEventListener('drop', commitDrop, true); // 仅在本画布内放下才提交。
}

/** 执行 action 指定的上移、下移、复制或删除，关闭菜单并按需提交单次事务，无返回值。 */
function applyBlockAction(action: 'up' | 'down' | 'copy' | 'delete'): void {
  const range = blockRange.value; // 本次菜单对应的连续区间。
  openMenu.value = 'none'; // 包括越界操作在内都收起菜单。
  if (!range || range.doc !== props.editor.state.doc) return; // 防止向新文档写入旧选区。
  const { doc, first, last, end } = range; // doc 为文档快照，first 和 last 标识首尾节点，end 为排他终点。
  if (action === 'up') { // 与前一个相邻顶层块交换。
    if (first.index > 0) moveBlocks(first.pos - doc.child(first.index - 1).nodeSize); // 首块上方无落点。
  } else if (action === 'down') { // 与后一个相邻顶层块交换。
    if (last.index + 1 < doc.childCount) moveBlocks(end + doc.child(last.index + 1).nodeSize); // 末块下方无落点。
  } else { // 复制与删除使用同一对完整块边界。
    const tr = closeHistory(props.editor.state.tr); // 新建独立的撤销步骤。
    if (action === 'copy') tr.insert(end, doc.slice(first.pos, end).content); // 在末块后按原顺序复制完整节点。
    else tr.delete(first.pos, end); // 删除全部时由文档模式补齐必需的空段落。
    props.editor.view.dispatch(tr); // 一次提交完整变更。
  }
}

// 无参根据当前锁定的单块计算转换映射，多选时返回空值，不修改正文。
const conversions = computed(() => { // 仅在打开菜单且需要展示转换入口时计算。
  const range = blockRange.value; // 使用打开菜单时的文档与下标。
  return range?.count === 1 ? blockConversions(range.doc.child(range.first.index)) : null; // 禁止多选时误改首块。
});

/** 将选中块原位替换为 label 指定的兼容结构，关闭菜单并提交单个可撤销事务，无返回值。 */
function convertBlock(label: string): void {
  const range = blockRange.value; // 获取操作开始时锁定的范围。
  const nodes = conversions.value?.get(label); // 仅使用已核对兼容性的目标节点。
  openMenu.value = 'none'; // 无论是否可转换都退出菜单。
  if (!nodes || !range || range.doc !== props.editor.state.doc) return; // 防止菜单打开后文档变化导致误写。
  const tr = closeHistory(props.editor.state.tr); // 与此前编辑分开撤销。
  tr.replaceWith(range.first.pos, range.end, nodes); // 同一位置整体替换，不插入额外空段落。
  props.editor.view.dispatch(tr); // 触发现有保存、大纲和撤销机制。
}
</script>

<template>
  <input
    ref="imageInputRef"
    type="file"
    accept="image/*"
    style="display: none"
    @change="handlePickLocalImage"
  />

  <!-- 仅在有效块间落点展示蓝色指示线，不参与鼠标命中。 -->
  <div v-if="dropTop !== null" class="block-drop-line" aria-hidden="true" :style="{ top: dropTop + 'px' }" />
  <!-- 高亮覆盖层只用于显示选区，不修改正文 DOM，也不拦截编辑操作。 -->
  <div v-if="openMenu === 'manage' && blockRange && blockRange.count > 1"
    class="block-range-highlight" aria-hidden="true"
    :style="{ top: blockRange.first.top + 'px', height: blockRange.height + 'px' }" />
  <div
    v-if="activeBlock"
    ref="wrapperRef"
    class="block-handle-wrapper"
    :style="{ top: `${activeBlock.top}px` }"
    @mouseenter="isPointerOnHandle = true"
    @mouseleave="isPointerOnHandle = false"
  >
    <button
      type="button"
      :class="['block-plus-btn', { 'is-active': openMenu === 'insert' }]"
      title="点击快速插入内容"
      @mousedown.prevent
      @click="openMenu = openMenu === 'insert' ? 'none' : 'insert'"
    >
      <Plus :size="15" :stroke-width="2.2" />
    </button>

    <!-- 原生拖动从手柄开始，释放或按 Esc 都会触发清理。 -->
    <button
      type="button"
      :class="['block-grip-btn', { 'is-active': openMenu === 'manage' }]"
      title="拖动排序，点击管理，Shift + 点击从光标所在块连续选择"
      draggable="true"
      @dragstart="startDrag"
      @dragend="endDrag"
      @click="toggleBlockMenu"
    >
      <GripVertical :size="14" />
    </button>

    <div v-if="openMenu === 'insert'" class="lark-insert-popover" @mousedown.prevent>
      <div class="insert-section-title">基础</div>
      <div class="insert-basic-grid">
        <button type="button" class="insert-grid-btn" title="一级标题" @click="runInsertAction(() => editor.chain().focus().setHeading({ level: 1 }).run())">
          <Heading1 :size="18" />
        </button>
        <button type="button" class="insert-grid-btn" title="二级标题" @click="runInsertAction(() => editor.chain().focus().setHeading({ level: 2 }).run())">
          <Heading2 :size="18" />
        </button>
        <button type="button" class="insert-grid-btn" title="三级标题" @click="runInsertAction(() => editor.chain().focus().setHeading({ level: 3 }).run())">
          <Heading3 :size="18" />
        </button>
        <button type="button" class="insert-grid-btn" title="有序列表" @click="runInsertAction(() => editor.chain().focus().toggleOrderedList().run())">
          <ListOrdered :size="18" />
        </button>
        <button type="button" class="insert-grid-btn" title="无序列表" @click="runInsertAction(() => editor.chain().focus().toggleBulletList().run())">
          <List :size="18" />
        </button>
        <button type="button" class="insert-grid-btn" title="待办任务" @click="runInsertAction(() => editor.chain().focus().toggleTaskList().run())">
          <CheckSquare :size="18" />
        </button>
        <button type="button" class="insert-grid-btn" title="代码块" @click="runInsertAction(() => editor.chain().focus().toggleCodeBlock().run())">
          <Braces :size="18" />
        </button>
        <button type="button" class="insert-grid-btn" title="引用块" @click="runInsertAction(() => editor.chain().focus().toggleBlockquote().run())">
          <Quote :size="18" />
        </button>
        <button type="button" class="insert-grid-btn" title="高亮块" @click="runInsertAction(() => editor.chain().focus().insertCallout({ theme: 'blue', emoji: '💡' }).run())">
          <Lightbulb :size="18" />
        </button>
        <button type="button" class="insert-grid-btn" title="表格" @click="runInsertAction(() => editor.chain().focus().insertTable({ rows: 3, cols: 4, withHeaderRow: false }).run())">
          <Table :size="18" />
        </button>
        <button type="button" class="insert-grid-btn" title="分割线" @click="runInsertAction(() => editor.chain().focus().setHorizontalRule().run())">
          <Minus :size="18" />
        </button>
        <button type="button" class="insert-grid-btn" title="插入链接" @click="handleInsertLinkBlock">
          <Link2 :size="18" />
        </button>
      </div>

      <div class="insert-section-title">常用</div>
      <div class="insert-common-list">
        <button type="button" class="insert-list-item" @click="runInsertAction(() => editor.chain().focus().toggleTaskList().run())">
          <span class="insert-list-icon icon-purple"><CheckSquare :size="16" /></span>
          <span class="insert-list-label">任务</span>
        </button>
        <button type="button" class="insert-list-item" @click="imageInputRef?.click()">
          <span class="insert-list-icon icon-amber"><ImageIcon :size="16" /></span>
          <span class="insert-list-label">图片</span>
        </button>
        <button type="button" class="insert-list-item" @click="runInsertAction(() => editor.chain().focus().insertTable({ rows: 3, cols: 4, withHeaderRow: false }).run())">
          <span class="insert-list-icon icon-green"><Table :size="16" /></span>
          <span class="insert-list-label">表格</span>
          <ChevronRight :size="14" class="insert-list-arrow" />
        </button>
        <button type="button" class="insert-list-item" @click="runInsertAction(() => editor.chain().focus().insertCallout({ theme: 'yellow', emoji: '💡' }).run())">
          <span class="insert-list-icon icon-orange"><Lightbulb :size="16" /></span>
          <span class="insert-list-label">高亮块</span>
        </button>
        <button type="button" class="insert-list-item" @click="runInsertAction(() => editor.chain().focus().toggleCodeBlock().run())">
          <span class="insert-list-icon icon-blue"><Braces :size="16" /></span>
          <span class="insert-list-label">代码块</span>
        </button>
        <button type="button" class="insert-list-item" @click="runInsertAction(() => editor.chain().focus().insertContent(WEEKLY_REPORT_TEMPLATE).run())">
          <span class="insert-list-icon icon-pink"><FileSpreadsheet :size="16" /></span>
          <span class="insert-list-label">模板 · 工作周报</span>
          <ChevronRight :size="14" class="insert-list-arrow" />
        </button>
        <button type="button" class="insert-list-item" @click="runInsertAction(() => editor.chain().focus().insertContent(MEETING_NOTES_TEMPLATE).run())">
          <span class="insert-list-icon icon-cyan"><FileSpreadsheet :size="16" /></span>
          <span class="insert-list-label">模板 · 会议纪要</span>
          <ChevronRight :size="14" class="insert-list-arrow" />
        </button>
      </div>
    </div>

    <div v-if="openMenu === 'manage' && blockRange" class="block-action-menu" @mousedown.prevent>
      <!-- 多块时显示范围大小，避免误删或误移动。 -->
      <div v-if="blockRange.count > 1" class="insert-section-title">已选 {{ blockRange.count }} 个块</div>
      <!-- 四个命令均作用于上方提示的完整选区。 -->
      <button type="button" class="block-action-item" @click="applyBlockAction('up')">
        <ArrowUp :size="14" />
        <span>上移一块</span>
      </button>
      <button type="button" class="block-action-item" @click="applyBlockAction('down')">
        <ArrowDown :size="14" />
        <span>下移一块</span>
      </button>
      <button type="button" class="block-action-item" @click="applyBlockAction('copy')">
        <Copy :size="14" />
        <span>{{ blockRange.count > 1 ? '复制所选块' : '复制此块' }}</span>
      </button>
      <!-- 只有存在安全转换目标时展示二级菜单入口。 -->
      <button v-if="conversions?.size" type="button" class="block-action-item" @click="openMenu = 'convert'">
        <ChevronRight :size="14" />
        <span>转换为</span>
      </button>
      <div class="block-action-divider" />
      <button type="button" class="block-action-item is-danger" @click="applyBlockAction('delete')">
        <Trash2 :size="14" />
        <span>{{ blockRange.count > 1 ? '删除所选块' : '删除此块' }}</span>
      </button>
    </div>
    <!-- label 为可用的目标类型，点击后在原块位置执行替换。 -->
    <div v-if="openMenu === 'convert' && conversions" class="block-action-menu block-convert-menu" @mousedown.prevent>
      <!-- 返回原菜单不改变文档。 -->
      <button type="button" class="block-action-item" @click="openMenu = 'manage'">‹ 返回</button>
      <!-- 按兼容目标生成菜单项，使用名称作为稳定标识。 -->
      <button v-for="label in conversions.keys()" :key="label" type="button" class="block-action-item" @click="convertBlock(label)">
        {{ label }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.block-range-highlight { /* 标记起止顶层块，正文的 56px 左侧留白用于手柄。 */
  position: absolute; /* 相对正文容器定位。 */
  inset-inline: 56px 0; /* 与正文左右边缘对齐。 */
  background: rgb(51 112 255 / 14%); /* 浅蓝色透明背景保留文字对比度。 */
  pointer-events: none; /* 允许直接点击正文退出选择。 */
  border-radius: 4px; /* 区分连续选区和普通文字选择。 */
}
.block-grip-btn[draggable] { cursor: grab; } /* 提示六点按钮可以拖动。 */
.block-drop-line { /* 标记放下后内容的插入位置。 */
  position: absolute; /* 与正文块共享纵向坐标系。 */
  inset-inline: 56px 0; /* 仅覆盖正文宽度。 */
  height: 2px; /* 使用细线避免遮挡相邻正文。 */
  background: #3370ff; /* 与选区保持同色系。 */
  pointer-events: none; /* 保持拖动命中下方区域。 */
  z-index: 29; /* 显示在正文上方与手柄下方。 */
}
.block-convert-menu { /* 标题、列表和容器转换共用一个可滚动菜单。 */
  max-height: 45vh; /* 小窗口内限制菜单高度。 */
  overflow-y: auto; /* 允许访问底部选项。 */
}
</style>
