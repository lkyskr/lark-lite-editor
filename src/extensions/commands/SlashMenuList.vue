<script setup lang="ts">
import { ref, watch } from 'vue'; // 引入 Vue 响应式 API
import {
  Heading1, // 一级标题图标
  Heading2, // 二级标题图标
  Heading3, // 三级标题图标
  Pilcrow, // 正文图标
  List, // 无序列表图标
  ListOrdered, // 有序列表图标
  CheckSquare, // 待办列表图标
  Code2, // 代码块图标
  Quote, // 引用块图标
  Lightbulb, // 高亮块图标
  Table, // 表格图标
  Minus, // 分割线图标
  Link2, // 文档引用链接图标（M09）
} from 'lucide-vue-next'; // 引入 Lucide Vue 3 图标
import type { SlashCommandItem } from '../../types/document'; // 引入斜杠命令项接口

const props = defineProps<{ // 声明接收 Suggestion 传入的筛选命令列表与回调
  items: SlashCommandItem[]; // 当前匹配的命令列表
  command: (item: SlashCommandItem) => void; // 选中某项的执行回调
}>(); // Props 结束

const selectedIndex = ref(0); // 维护当前键盘高亮选中的命令下标

watch( // 当筛选结果变化时重置高亮至首项
  () => props.items, // 监听命令数组变化
  () => { selectedIndex.value = 0; }, // 重置下标
); // watch 结束

/**
 * 执行指定下标对应的斜杠插入命令
 */
function selectItem(index: number): void { // 定义触发选中项函数
  const target = props.items[index]; // 取出目标命令
  if (target) props.command(target); // 执行插入动作
} // 函数结束

/**
 * 处理键盘上下键导航与回车确认（暴露给 Suggestion 的 onKeyDown 调用）
 */
function onKeyDown({ event }: { event: KeyboardEvent }): boolean { // 定义键盘拦截函数
  if (props.items.length === 0) return false; // 无结果时不拦截
  if (event.key === 'ArrowUp') { // 上方向键
    selectedIndex.value = (selectedIndex.value + props.items.length - 1) % props.items.length; // 循环上移
    return true; // 消费事件
  } // 上键结束
  if (event.key === 'ArrowDown') { // 下方向键
    selectedIndex.value = (selectedIndex.value + 1) % props.items.length; // 循环下移
    return true; // 消费事件
  } // 下键结束
  if (event.key === 'Enter') { // 回车执行
    selectItem(selectedIndex.value); // 触发当前高亮命令
    return true; // 阻止默认换行
  } // 回车结束
  return false; // 其他按键放行
} // 键盘拦截结束

defineExpose({ onKeyDown }); // 将键盘处理函数暴露给 VueRenderer 实例引用
</script>

<template>
  <div class="slash-menu-card">
    <template v-if="items.length === 0">
      <div class="slash-menu-empty">未找到匹配的块类型</div>
    </template>
    <template v-else>
      <div class="slash-menu-header">插入块 · 输入关键词筛选</div>
      <div class="slash-menu-list">
        <button
          v-for="(item, index) in items"
          :key="item.id"
          type="button"
          :class="['slash-menu-item', { 'is-selected': index === selectedIndex }]"
          @mouseenter="selectedIndex = index"
          @click="selectItem(index)"
        >
          <span class="slash-menu-icon">
            <Heading1 v-if="item.iconName === 'h1'" :size="16" :stroke-width="1.9" />
            <Heading2 v-else-if="item.iconName === 'h2'" :size="16" :stroke-width="1.9" />
            <Heading3 v-else-if="item.iconName === 'h3'" :size="16" :stroke-width="1.9" />
            <List v-else-if="item.iconName === 'bullet'" :size="16" :stroke-width="1.9" />
            <ListOrdered v-else-if="item.iconName === 'ordered'" :size="16" :stroke-width="1.9" />
            <CheckSquare v-else-if="item.iconName === 'task'" :size="16" :stroke-width="1.9" />
            <Code2 v-else-if="item.iconName === 'code'" :size="16" :stroke-width="1.9" />
            <Quote v-else-if="item.iconName === 'quote'" :size="16" :stroke-width="1.9" />
            <Lightbulb v-else-if="item.iconName === 'callout'" :size="16" :stroke-width="1.9" />
            <Table v-else-if="item.iconName === 'table'" :size="16" :stroke-width="1.9" />
            <Minus v-else-if="item.iconName === 'divider'" :size="16" :stroke-width="1.9" />
            <Link2 v-else-if="item.iconName === 'link'" :size="16" :stroke-width="1.9" />
            <Pilcrow v-else :size="16" :stroke-width="1.9" />
          </span>
          <span class="slash-menu-text">
            <span class="slash-menu-title">{{ item.title }}</span>
            <span class="slash-menu-desc">{{ item.description }}</span>
          </span>
        </button>
      </div>
    </template>
  </div>
</template>
