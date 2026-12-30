<script setup lang="ts">
import { ref } from 'vue'; // 引入 Vue 响应式 API
import {
  ListTree, // 大纲目录树图标
  Navigation, // 跳转标题图标
  Copy, // 复制标题图标
  ArrowUpToLine, // 回到顶部图标
  ArrowDownToLine, // 滚到底部图标
} from 'lucide-vue-next'; // 引入 Lucide Vue 3 图标库
import ContextMenu, { type ContextMenuEntry } from '../../common/ContextMenu.vue'; // 引入通用右键菜单组件
import type { OutlineHeading } from '../../../types/document'; // 引入大纲标题项类型

defineProps<{ // 声明大纲面板属性
  headings: OutlineHeading[]; // H1~H3 标题数组
  isOpen: boolean; // 面板是否展开
}>(); // Props 结束

const emit = defineEmits<{ // 声明跳转事件
  (e: 'jump', pos: number): void; // 点击大纲条目跳转事件
}>(); // Emits 结束

const contextMenu = ref<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null); // 维护大纲右键菜单状态

/**
 * 平滑滚动正文画布到顶部或底部
 */
function scrollDocumentEdge(edge: 'top' | 'bottom'): void { // 定义滚动首尾函数
  const scroller = document.querySelector('.lark-editor-scroll-area') as HTMLElement | null; // 查找正文滚动容器
  if (!scroller) return; // 未找到退出
  scroller.scrollTo({ // 执行平滑滚动
    top: edge === 'top' ? 0 : scroller.scrollHeight, // 目标滚动距离
    behavior: 'smooth', // 平滑动画
  }); // 滚动结束
} // 滚动函数结束

/**
 * 右键点击具体大纲标题时弹出快捷菜单
 */
function handleHeadingContextMenu(event: MouseEvent, item: OutlineHeading): void { // 定义标题项右键处理
  event.preventDefault(); // 阻止浏览器默认菜单
  event.stopPropagation(); // 阻止冒泡到面板空白区
  contextMenu.value = { // 组装菜单状态
    x: event.clientX, // X 坐标
    y: event.clientY, // Y 坐标
    items: [ // 菜单项数组
      { id: 'jump-heading', label: '跳转到该标题', icon: Navigation, onClick: () => emit('jump', item.pos) }, // 跳转
      { id: 'copy-heading-text', label: '复制标题文本', icon: Copy, onClick: () => { void navigator.clipboard?.writeText(item.text); } }, // 复制
      { type: 'divider', id: 'div-o1' }, // 分割线
      { id: 'scroll-top', label: '回到文档顶部', icon: ArrowUpToLine, onClick: () => scrollDocumentEdge('top') }, // 顶部
      { id: 'scroll-bottom', label: '滚动到文档底部', icon: ArrowDownToLine, onClick: () => scrollDocumentEdge('bottom') }, // 底部
    ], // 数组结束
  }; // 状态更新结束
} // 标题右键结束

/**
 * 右键点击大纲空白处弹出顶部/底部快捷跳转菜单
 */
function handlePanelContextMenu(event: MouseEvent): void { // 定义空白区右键处理
  event.preventDefault(); // 阻止默认菜单
  contextMenu.value = { // 组装空白区菜单
    x: event.clientX, // X 坐标
    y: event.clientY, // Y 坐标
    items: [ // 菜单项数组
      { id: 'panel-scroll-top', label: '回到文档顶部', icon: ArrowUpToLine, onClick: () => scrollDocumentEdge('top') }, // 顶部
      { id: 'panel-scroll-bottom', label: '滚动到文档底部', icon: ArrowDownToLine, onClick: () => scrollDocumentEdge('bottom') }, // 底部
    ], // 数组结束
  }; // 状态更新结束
} // 空白区右键结束
</script>

<template>
  <aside v-if="isOpen" class="lark-outline-panel" @contextmenu="handlePanelContextMenu">
    <div class="outline-header">
      <ListTree :size="14" />
      <span>文档大纲</span>
    </div>
    <div v-if="headings.length === 0" class="outline-empty">
      输入 <code># </code> 或使用 <code>/</code> 添加标题后，目录将自动生成于此。
    </div>
    <nav v-else class="outline-list">
      <button
        v-for="item in headings"
        :key="item.id"
        type="button"
        :class="['outline-item', `level-${item.level}`]"
        :title="item.text"
        @click="emit('jump', item.pos)"
        @contextmenu="handleHeadingContextMenu($event, item)"
      >
        {{ item.text || '（空标题）' }}
      </button>
    </nav>

    <ContextMenu
      v-if="contextMenu"
      :x="contextMenu.x"
      :y="contextMenu.y"
      :items="contextMenu.items"
      @close="contextMenu = null"
    />
  </aside>
</template>
