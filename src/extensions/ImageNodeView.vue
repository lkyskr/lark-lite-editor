<script setup lang="ts">
import { computed } from 'vue'; // 从当前节点属性派生显示样式，撤销后自动更新。
import { NodeViewWrapper, nodeViewProps } from '@tiptap/vue-3'; // 使用编辑器注入的节点和更新方法。

const props = defineProps(nodeViewProps); // node 包含图片属性，updateAttributes 通过原生事务持久化修改。

// 无参获取有效宽度，返回百分比 CSS 值或旧图默认的自然宽度，不修改节点。
const width = computed(() => { // 只接受有限的数值范围。
  const scale = Number(props.node.attrs['data-scale']); // 从保存的百分比字符串读取数值。
  return scale >= 10 && scale <= 100 ? scale + '%' : 'auto'; // 避免非法宽度或超出正文边界。
});

// 无参读取对齐属性，返回受限的水平对齐值，缺省靠左。
const align = computed(() => { // 将外部导入的未知对齐方式归为左对齐。
  const value = props.node.attrs['data-align']; // 存储值为 left、center 或 right。
  return value === 'right' || value === 'center' ? value : 'left'; // 限制样式输入范围。
});

/** 将表单事件 event 的值写入指定图片属性 field，触发原有保存和撤销流程，无返回值。 */
function change(field: string, event: Event): void {
  const input = event.target as HTMLInputElement | HTMLSelectElement; // 读取当前编辑的滑块、下拉框或文本框。
  props.updateAttributes({ [field]: input.value }); // 仅修改目标属性，保留图片地址和其他排版参数。
}
</script>

<template>
  <!-- 使用非正文容器隔离控件，不把输入框写入文档。 -->
  <NodeViewWrapper class="image-block" contenteditable="false" :style="{ textAlign: align }">
    <!-- 宽度按正文百分比计算，高度沿用原样式自动缩放，保留拖动手柄。 -->
    <img class="lark-doc-image" data-drag-handle :src="node.attrs.src" :alt="node.attrs.alt" :style="{ width }" />
    <!-- 普通文本插值避免把说明解析成 HTML。 -->
    <div v-if="node.attrs['data-caption']" class="image-caption">{{ node.attrs['data-caption'] }}</div>
    <!-- 排版面板使用原生展开控件，状态不参与正文保存。 -->
    <details class="image-options" @keydown.stop>
      <summary>图片排版</summary>
      <!-- 拖动结束时只提交一次宽度修改。 -->
      <label>宽度 {{ width === 'auto' ? '原图' : width }}
        <input type="range" min="10" max="100" step="1" :value="node.attrs['data-scale'] || 100" @change="change('data-scale', $event)" />
      </label>
      <!-- 清空百分比恢复旧图片的自然宽度。 -->
      <button type="button" @click="updateAttributes({ 'data-scale': null })">恢复原宽</button>
      <!-- 对齐方式同时作用于图片和说明。 -->
      <label>对齐
        <select :value="align" @change="change('data-align', $event)">
          <option value="left">左对齐</option>
          <option value="center">居中</option>
          <option value="right">右对齐</option>
        </select>
      </label>
      <!-- 可见说明与无障碍替代文本分别写入对应属性。 -->
      <label>图片说明<input type="text" :value="node.attrs['data-caption'] || ''" @change="change('data-caption', $event)" /></label>
      <!-- 允许清空装饰性图片的替代文本。 -->
      <label>替代文本<input type="text" :value="node.attrs.alt" @change="change('alt', $event)" /></label>
    </details>
  </NodeViewWrapper>
</template>

<style scoped>
.image-block .lark-doc-image { display: inline-block; } /* 由父级文本对齐控制水平位置。 */
.image-caption { font-size: 13px; overflow-wrap: anywhere; } /* 说明使用较小字号，长链接允许折行。 */
.image-options { font-size: 13px; text-align: left; } /* 控件保持左对齐且弱化字号。 */
.image-options summary { cursor: pointer; opacity: .76; } /* 提示点击展开，同时降低常驻入口的视觉权重。 */
.image-options label { display: inline-flex; gap: 6px; align-items: center; margin: 6px; } /* 标签与控件对齐，空间不足时整组换行。 */
.image-options :is(input, select, button) { color: inherit; background: var(--bg-surface); border: 1px solid var(--border-color); border-radius: 4px; padding: 4px; } /* 使用现有主题的前景、背景和边框并保留输入留白。 */
</style>
