<script setup lang="ts">
import { showPrompt } from '@/utils/ui/dialog'; // 引入统一样式的异步弹窗，等待用户选择后继续原有操作。
import { showMessage } from '@/utils/ui/message'; // 引入轻量消息提示胶囊。
import { normalizeSafeHttpUrl } from '@/features/documents/editor/linkUrl'; // 引入网页链接协议与裸域名校验工具（DOC-12）。
import { ref } from 'vue'; // 引入 Vue 响应式 API
import { BubbleMenu, type Editor } from '@tiptap/vue-3'; // 引入 TipTap Vue 3 划词悬浮菜单与编辑器类型
import { isNodeSelection, type Editor as CoreEditor } from '@tiptap/core'; // 引入节点选区判断与内核编辑器类型供回调签名匹配
import {
  Bold, // 加粗图标
  Italic, // 斜体图标
  Underline, // 下划线图标
  Strikethrough, // 删除线图标
  Code, // 行内代码图标
  Link2, // 链接图标
  Highlighter, // 背景高亮图标
  Palette, // 文字颜色图标
  RemoveFormatting, // 清除格式图标
} from 'lucide-vue-next'; // 引入 Lucide Vue 3 图标库

const props = defineProps<{ // 声明接收编辑器实例
  editor: Editor; // 当前 TipTap 编辑器实例
}>(); // Props 结束

const openPanel = ref<'none' | 'color' | 'highlight'>('none'); // 控制当前展开的颜色或高亮子色板

const TEXT_COLORS = [ // 飞书风格文字颜色色板
  { name: '默认', value: '' }, // 默认颜色
  { name: '飞书蓝', value: '#3370ff' }, // 品牌主蓝
  { name: '警示红', value: '#f54a45' }, // 红色
  { name: '活力橙', value: '#ff8800' }, // 橙色
  { name: '翡翠绿', value: '#00b42a' }, // 绿色
  { name: '优雅紫', value: '#722ed1' }, // 紫色
  { name: '次要灰', value: '#646a73' }, // 灰色
]; // 文字颜色结束

const HIGHLIGHT_COLORS = [ // 飞书风格底色高亮色板
  { name: '无底色', value: '' }, // 清除底色
  { name: '淡黄高亮', value: '#fff3b0' }, // 浅黄
  { name: '淡蓝高亮', value: '#d9e8ff' }, // 浅蓝
  { name: '淡绿高亮', value: '#d6f5e3' }, // 浅绿
  { name: '淡粉高亮', value: '#ffe0e0' }, // 浅粉
  { name: '淡紫高亮', value: '#ede0ff' }, // 浅紫
]; // 底色高亮结束

/**
 * 判断是否显示划词工具栏（仅在选中非空非代码文本时显示）
 */
function shouldShowMenu({ editor, state }: { editor: CoreEditor; state: CoreEditor['state'] }): boolean { // 定义显示条件函数
  const { from, to } = state.selection; // 获取选区起止位置
  if (from === to) return false; // 未选中文字时隐藏
  if (isNodeSelection(state.selection)) return false; // 选中图片、分割线等原子节点时不显示文本格式浮条
  if (editor.isActive('codeBlock') || editor.isActive('customImage')) return false; // 代码块或图片节点激活时不显示富文本浮条
  return true; // 其余文本选区显示
} // 显示条件结束

/**
 * 弹窗提示用户输入或移除当前选中文本的超链接，无参数。
 * @returns 输入完成或取消后结束的 Promise；确认后修改选区链接，留空移除链接，弹窗 DOM 异常向上传递。
 */
async function handleToggleLink(): Promise<void> { // 定义超链接设置函数
  const previousUrl = (props.editor.getAttributes('link').href as string) || ''; // 读取已有链接
  const url = await showPrompt('请输入链接地址（留空则移除链接）：', previousUrl); // 弹出输入框
  if (url === null) return; // 取消退出
  if (url.trim() === '') { // 输入为空则移除链接
    props.editor.chain().focus().extendMarkRange('link').unsetLink().run(); // 取消超链接
    return; // 结束
  } // 空值判断结束
  const result = normalizeSafeHttpUrl(url); // 校验协议白名单与裸域名（DOC-12）
  if (!result.ok) { // 非法协议或无效域名时拦截并提示
    showMessage(result.error, 'error'); // 展示具体拦截原因
    return; // 终止设置链接
  } // 校验结束
  props.editor.chain().focus().extendMarkRange('link').setLink({ href: result.url }).run(); // 应用安全链接
} // 链接处理结束

/**
 * 应用或重置文字颜色
 */
function applyTextColor(value: string): void { // 定义文字颜色应用函数
  if (!value) { // 点击默认色
    props.editor.chain().focus().unsetColor().run(); // 清除字体颜色
  } else { // 设置目标颜色
    props.editor.chain().focus().setColor(value).run(); // 应用颜色
  } // 判断结束
  openPanel.value = 'none'; // 自动收起色板
} // 颜色应用结束

/**
 * 应用或移除背景高亮颜色
 */
function applyHighlightColor(value: string): void { // 定义高亮颜色应用函数
  if (!value) { // 点击无底色
    props.editor.chain().focus().unsetHighlight().run(); // 移除高亮
  } else { // 设置目标高亮底色
    props.editor.chain().focus().setHighlight({ color: value }).run(); // 应用高亮
  } // 判断结束
  openPanel.value = 'none'; // 收起色板
} // 高亮应用结束

/**
 * 清除当前选区的全部行内格式
 */
function clearAllMarks(): void { // 定义清除格式函数
  props.editor.chain().focus().unsetAllMarks().run(); // 移除所有行内标记
  openPanel.value = 'none'; // 收起面板
} // 清除格式结束
</script>

<template>
  <BubbleMenu
    :editor="editor"
    plugin-key="larkFloatingBubble"
    :tippy-options="{ duration: 120, placement: 'top' }"
    :should-show="shouldShowMenu"
    class="lark-bubble-menu"
  >
    <div class="bubble-btn-row">
      <button
        type="button"
        :class="['bubble-btn', { 'is-active': editor.isActive('bold') }]"
        title="加粗 (Ctrl+B)"
        @click="editor.chain().focus().toggleBold().run()"
      >
        <Bold :size="15" />
      </button>
      <button
        type="button"
        :class="['bubble-btn', { 'is-active': editor.isActive('italic') }]"
        title="斜体 (Ctrl+I)"
        @click="editor.chain().focus().toggleItalic().run()"
      >
        <Italic :size="15" />
      </button>
      <button
        type="button"
        :class="['bubble-btn', { 'is-active': editor.isActive('underline') }]"
        title="下划线 (Ctrl+U)"
        @click="editor.chain().focus().toggleUnderline().run()"
      >
        <Underline :size="15" />
      </button>
      <button
        type="button"
        :class="['bubble-btn', { 'is-active': editor.isActive('strike') }]"
        title="删除线"
        @click="editor.chain().focus().toggleStrike().run()"
      >
        <Strikethrough :size="15" />
      </button>
      <button
        type="button"
        :class="['bubble-btn', { 'is-active': editor.isActive('code') }]"
        title="行内代码"
        @click="editor.chain().focus().toggleCode().run()"
      >
        <Code :size="15" />
      </button>

      <span class="bubble-divider" />

      <button
        type="button"
        :class="['bubble-btn', { 'is-active': openPanel === 'color' }]"
        title="文字颜色"
        @click="openPanel = openPanel === 'color' ? 'none' : 'color'"
      >
        <Palette :size="15" />
      </button>
      <button
        type="button"
        :class="['bubble-btn', { 'is-active': openPanel === 'highlight' || editor.isActive('highlight') }]"
        title="背景高亮"
        @click="openPanel = openPanel === 'highlight' ? 'none' : 'highlight'"
      >
        <Highlighter :size="15" />
      </button>
      <button
        type="button"
        :class="['bubble-btn', { 'is-active': editor.isActive('link') }]"
        title="插入链接"
        @click="handleToggleLink"
      >
        <Link2 :size="15" />
      </button>
      <button type="button" class="bubble-btn" title="清除格式" @click="clearAllMarks">
        <RemoveFormatting :size="15" />
      </button>
    </div>

    <div v-if="openPanel === 'color'" class="bubble-swatch-row">
      <button
        v-for="item in TEXT_COLORS"
        :key="item.name"
        type="button"
        class="color-swatch-btn"
        :title="item.name"
        :style="{ backgroundColor: item.value || 'transparent', borderColor: item.value || '#8f959e' }"
        @click="applyTextColor(item.value)"
      />
    </div>

    <div v-if="openPanel === 'highlight'" class="bubble-swatch-row">
      <button
        v-for="item in HIGHLIGHT_COLORS"
        :key="item.name"
        type="button"
        class="color-swatch-btn"
        :title="item.name"
        :style="{ backgroundColor: item.value || 'transparent', borderColor: '#cbd5e1' }"
        @click="applyHighlightColor(item.value)"
      />
    </div>
  </BubbleMenu>
</template>
