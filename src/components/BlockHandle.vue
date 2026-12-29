<script setup lang="ts">
import { showPrompt } from '../utils/dialog'; // 引入统一样式的异步弹窗，等待用户选择后继续原有操作。
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'; // 引入 Vue 组合式 API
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
const openMenu = ref<'none' | 'insert' | 'manage'>('none'); // 控制当前展开的是插入面板还是块管理菜单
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
 * 将当前顶层块向上或向下移动一位
 */
function handleMoveBlock(direction: 'up' | 'down'): void { // 定义上下移块函数
  if (!activeBlock.value) return; // 判空退出
  const doc = props.editor.state.doc; // 文档树
  const targetIndex = activeBlock.value.index; // 当前下标
  const swapIndex = direction === 'up' ? targetIndex - 1 : targetIndex + 1; // 相邻目标下标
  if (swapIndex < 0 || swapIndex >= doc.childCount) { // 越界保护
    openMenu.value = 'none'; // 关闭菜单
    return; // 退出
  } // 保护结束

  const currentNode = doc.child(targetIndex); // 当前节点
  const swapNode = doc.child(swapIndex); // 相邻节点
  const tr = props.editor.state.tr; // 创建事务

  if (direction === 'up') { // 上移
    const prevPos = activeBlock.value.pos - swapNode.nodeSize; // 前一块起始位
    tr.delete(activeBlock.value.pos, activeBlock.value.pos + currentNode.nodeSize); // 删原位
    tr.insert(prevPos, currentNode); // 插前位
  } else { // 下移
    const afterSwapPos = activeBlock.value.pos + currentNode.nodeSize + swapNode.nodeSize; // 下一块结束位
    tr.insert(afterSwapPos, currentNode); // 插后位
    tr.delete(activeBlock.value.pos, activeBlock.value.pos + currentNode.nodeSize); // 删原位
  } // 方向判断结束

  props.editor.view.dispatch(tr.scrollIntoView()); // 提交事务
  openMenu.value = 'none'; // 关闭菜单
} // 移块函数结束

/**
 * 复制当前顶层块到正下方
 */
function handleDuplicateBlock(): void { // 定义复制块函数
  if (!activeBlock.value) return; // 判空退出
  const doc = props.editor.state.doc; // 文档树
  const currentNode = doc.child(activeBlock.value.index); // 当前节点
  const insertPos = activeBlock.value.pos + currentNode.nodeSize; // 插入位置
  props.editor.view.dispatch(props.editor.state.tr.insert(insertPos, currentNode.copy(currentNode.content))); // 插入深拷贝
  openMenu.value = 'none'; // 关闭菜单
} // 复制块结束

/**
 * 将当前块转换为飞书高亮块
 */
function handleTurnIntoCallout(): void { // 定义转高亮块函数
  if (!activeBlock.value) return; // 判空退出
  const doc = props.editor.state.doc; // 文档树
  const currentNode = doc.child(activeBlock.value.index); // 当前节点
  const plainText = currentNode.textContent; // 原纯文本
  props.editor // 链式替换
    .chain() // 开启事务
    .focus() // 聚焦
    .deleteRange({ from: activeBlock.value.pos, to: activeBlock.value.pos + currentNode.nodeSize }) // 删旧块
    .insertContentAt(activeBlock.value.pos, { // 插高亮块
      type: 'callout', // 类型
      attrs: { theme: 'blue', emoji: '💡' }, // 默认蓝色
      content: [{ type: 'paragraph', content: plainText ? [{ type: 'text', text: plainText }] : [] }], // 保留文案
    }) // 插入结束
    .run(); // 执行
  openMenu.value = 'none'; // 关闭菜单
} // 转高亮块结束

/**
 * 删除当前顶层块
 */
function handleDeleteBlock(): void { // 定义删除块函数
  if (!activeBlock.value) return; // 判空退出
  const doc = props.editor.state.doc; // 文档树
  if (doc.childCount <= 1) { // 仅剩一块时清空内容
    props.editor.chain().focus().clearContent().run(); // 清空
  } else { // 精准删除当前块
    props.editor.view.dispatch(props.editor.state.tr.delete(activeBlock.value.pos, activeBlock.value.pos + activeBlock.value.nodeSize)); // 提交删除
  } // 判断结束
  openMenu.value = 'none'; // 关闭菜单
} // 删除块结束
</script>

<template>
  <input
    ref="imageInputRef"
    type="file"
    accept="image/*"
    style="display: none"
    @change="handlePickLocalImage"
  />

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

    <button
      type="button"
      :class="['block-grip-btn', { 'is-active': openMenu === 'manage' }]"
      title="移动、复制或删除此块"
      @mousedown.prevent
      @click="openMenu = openMenu === 'manage' ? 'none' : 'manage'"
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

    <div v-if="openMenu === 'manage'" class="block-action-menu" @mousedown.prevent>
      <button type="button" class="block-action-item" @click="handleMoveBlock('up')">
        <ArrowUp :size="14" />
        <span>上移一块</span>
      </button>
      <button type="button" class="block-action-item" @click="handleMoveBlock('down')">
        <ArrowDown :size="14" />
        <span>下移一块</span>
      </button>
      <button type="button" class="block-action-item" @click="handleDuplicateBlock">
        <Copy :size="14" />
        <span>复制此块</span>
      </button>
      <button type="button" class="block-action-item" @click="handleTurnIntoCallout">
        <Lightbulb :size="14" />
        <span>转为高亮块</span>
      </button>
      <div class="block-action-divider" />
      <button type="button" class="block-action-item is-danger" @click="handleDeleteBlock">
        <Trash2 :size="14" />
        <span>删除此块</span>
      </button>
    </div>
  </div>
</template>
