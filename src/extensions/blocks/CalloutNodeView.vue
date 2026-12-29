<script setup lang="ts">
import { computed } from 'vue'; // 引入 Vue 计算属性 API
import { NodeViewContent, NodeViewWrapper, nodeViewProps } from '@tiptap/vue-3'; // 引入 TipTap Vue 3 节点视图容器与默认 Props
import type { CalloutTheme } from '../../types/document'; // 引入高亮块主题联合类型

const props = defineProps(nodeViewProps); // 声明接收 TipTap 注入的标准节点视图属性

const CALLOUT_THEMES: Array<{ key: CalloutTheme; label: string; dot: string }> = [ // 定义可选的五种飞书风格高亮块主题
  { key: 'blue', label: '信息蓝', dot: '#3370ff' }, // 蓝色主题配置
  { key: 'yellow', label: '提醒黄', dot: '#ffaa00' }, // 黄色主题配置
  { key: 'green', label: '成功绿', dot: '#00b42a' }, // 绿色主题配置
  { key: 'red', label: '警示红', dot: '#f54a45' }, // 红色主题配置
  { key: 'gray', label: '备注灰', dot: '#8f959e' }, // 灰色主题配置
]; // 主题数组结束

const CALLOUT_EMOJIS = ['💡', '📌', '⚠️', '✅', '🔥', '💬', '📢', '🎯']; // 定义可循环切换的图标池

const theme = computed<CalloutTheme>(() => (props.node.attrs.theme as CalloutTheme) || 'blue'); // 计算当前高亮块主题色
const emoji = computed<string>(() => (props.node.attrs.emoji as string) || '💡'); // 计算当前高亮块图标

/**
 * 点击左侧 Emoji 循环切换高亮块图标
 */
function handleCycleEmoji(): void { // 定义图标切换函数
  const currentIndex = CALLOUT_EMOJIS.indexOf(emoji.value); // 查找当前图标下标
  const nextEmoji = CALLOUT_EMOJIS[(currentIndex + 1) % CALLOUT_EMOJIS.length]; // 计算下一个图标
  props.updateAttributes({ emoji: nextEmoji }); // 更新 ProseMirror 节点属性
} // 图标切换函数结束

/**
 * 切换高亮块五色语义主题
 */
function handleSelectTheme(nextTheme: CalloutTheme): void { // 定义主题切换函数
  props.updateAttributes({ theme: nextTheme }); // 更新节点主题属性
} // 主题切换函数结束
</script>

<template>
  <NodeViewWrapper
    :class="['lark-callout', `lark-callout-${theme}`]"
    data-callout="true"
    :data-theme="theme"
    :data-emoji="emoji"
  >
    <button
      type="button"
      class="lark-callout-emoji"
      contenteditable="false"
      title="点击切换图标"
      @click="handleCycleEmoji"
    >
      {{ emoji }}
    </button>
    <div class="lark-callout-body">
      <NodeViewContent class="lark-callout-content" />
    </div>
    <div class="lark-callout-theme-picker" contenteditable="false">
      <button
        v-for="item in CALLOUT_THEMES"
        :key="item.key"
        type="button"
        :class="['callout-dot', { active: theme === item.key }]"
        :style="{ backgroundColor: item.dot }"
        :title="item.label"
        @click="handleSelectTheme(item.key)"
      />
    </div>
  </NodeViewWrapper>
</template>
