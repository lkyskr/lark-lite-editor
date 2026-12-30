<script setup lang="ts">
import { BubbleMenu, type Editor } from '@tiptap/vue-3'; // 引入 TipTap Vue 3 悬浮菜单与编辑器类型
import type { Editor as CoreEditor } from '@tiptap/core'; // 引入 TipTap 内核编辑器类型供回调签名匹配
import {
  Rows3, // 插入行图标
  Columns3, // 插入列图标
  Trash2, // 删除图标
  TableCellsMerge, // 合并单元格图标
  TableCellsSplit, // 拆分单元格图标
  PanelTop, // 切换表头底色图标
} from 'lucide-vue-next'; // 引入 Lucide Vue 3 图标库

defineProps<{ // 声明接收编辑器实例
  editor: Editor; // 当前 TipTap 编辑器实例
}>(); // Props 结束

/**
 * 仅当光标折叠于表格单元格内部且未划选文字时展示表格悬浮工具栏
 */
function shouldShowTableToolbar({ editor, state }: { editor: CoreEditor; state: CoreEditor['state'] }): boolean { // 定义显示判断函数
  const { from, to } = state.selection; // 获取选区起止位置
  return editor.isActive('table') && from === to; // 光标位于表格内时显示
} // 显示判断结束
</script>

<template>
  <BubbleMenu
    :editor="editor"
    plugin-key="larkTableToolbar"
    :tippy-options="{ duration: 120, placement: 'top-start', offset: [0, 12] }"
    :should-show="shouldShowTableToolbar"
    class="lark-table-toolbar"
  >
    <button
      type="button"
      class="table-tool-btn"
      title="在下方插入一行"
      @click="editor.chain().focus().addRowAfter().run()"
    >
      <Rows3 :size="14" />
      <span>+行</span>
    </button>
    <button
      type="button"
      class="table-tool-btn"
      title="在右侧插入一列"
      @click="editor.chain().focus().addColumnAfter().run()"
    >
      <Columns3 :size="14" />
      <span>+列</span>
    </button>

    <span class="bubble-divider" />

    <button
      type="button"
      class="table-tool-btn"
      title="切换表头行底色"
      @click="editor.chain().focus().toggleHeaderRow().run()"
    >
      <PanelTop :size="14" />
      <span>表头</span>
    </button>
    <button
      type="button"
      class="table-tool-btn"
      :disabled="!editor.can().mergeCells()"
      title="合并选中单元格"
      @click="editor.chain().focus().mergeCells().run()"
    >
      <TableCellsMerge :size="14" />
    </button>
    <button
      type="button"
      class="table-tool-btn"
      :disabled="!editor.can().splitCell()"
      title="拆分单元格"
      @click="editor.chain().focus().splitCell().run()"
    >
      <TableCellsSplit :size="14" />
    </button>

    <span class="bubble-divider" />

    <button
      type="button"
      class="table-tool-btn"
      title="删除当前行"
      @click="editor.chain().focus().deleteRow().run()"
    >
      <span>删行</span>
    </button>
    <button
      type="button"
      class="table-tool-btn"
      title="删除当前列"
      @click="editor.chain().focus().deleteColumn().run()"
    >
      <span>删列</span>
    </button>
    <button
      type="button"
      class="table-tool-btn is-danger"
      title="删除整个表格"
      @click="editor.chain().focus().deleteTable().run()"
    >
      <Trash2 :size="14" />
    </button>
  </BubbleMenu>
</template>
