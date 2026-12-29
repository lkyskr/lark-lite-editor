<script setup lang="ts">
import { isImeKey } from '../utils/keyboard'; // 识别输入法正在处理的按键，避免误触发编辑命令。
import { computed, nextTick, ref, watch } from 'vue'; // 引入 Vue 组合式 API
import {
  FilePlus2, // 新建文档图标
  FolderPlus, // 新建文件夹图标
  Folder, // 折叠态文件夹图标
  FolderOpen, // 展开态文件夹图标
  ChevronRight, // 向右折叠箭头
  ChevronDown, // 向下展开箭头
  Pin, // 置顶图钉图标
  Pencil, // 重命名铅笔图标
  Trash2, // 删除垃圾桶图标
} from 'lucide-vue-next'; // 引入 Lucide Vue 3 图标库
import type { DocItem } from '../types/document'; // 引入节点类型

defineOptions({ name: 'SidebarTreeNode' }); // 显式声明组件名以支持自身无限层级递归调用

const props = defineProps<{ // 定义递归树节点 Props
  node: DocItem; // 当前渲染的文件夹或文档节点
  depth: number; // 当前嵌套深度（根目录为 0）
  childrenMap: Map<string, DocItem[]>; // 全量父子邻接表
  activeDocId: string; // 当前打开的文档 ID
  collapsedIds: Set<string>; // 已折叠文件夹 ID 集合
  draggingId: string | null; // 当前正在拖拽的节点 ID
  dragOverTargetId: string | null; // 当前拖拽悬停的目标目录 ID
  editingId: string | null; // 当前处于内联重命名状态的节点 ID
  editingTitle: string; // 内联重命名输入框文本
}>(); // Props 结束

const emit = defineEmits<{ // 定义向上冒泡的树交互事件
  (e: 'select-doc', id: string): void; // 打开文档
  (e: 'toggle-folder', id: string): void; // 展开/折叠文件夹
  (e: 'create-doc', parentId: string): void; // 在文件夹内新建子文档
  (e: 'create-folder', parentId: string): void; // 在文件夹内新建子文件夹
  (e: 'start-rename', node: DocItem): void; // 启动内联重命名
  (e: 'update-editing-title', val: string): void; // 同步重命名输入内容
  (e: 'commit-rename'): void; // 提交重命名
  (e: 'cancel-rename'): void; // 取消重命名
  (e: 'toggle-pin', id: string): void; // 切换置顶
  (e: 'delete-node', id: string): void; // 删除节点或级联删除文件夹
  (e: 'drag-start', id: string): void; // 开始拖拽
  (e: 'drag-end'): void; // 结束拖拽
  (e: 'drag-over-folder', id: string): void; // 拖拽悬停文件夹
  (e: 'drop-into-folder', id: string): void; // 拖拽释放到文件夹
  (e: 'node-contextmenu', payload: { event: MouseEvent; node: DocItem }): void; // 右键菜单
}>(); // Emits 结束

const renameInputRef = ref<HTMLInputElement | null>(null); // 持有内联重命名输入框引用

const isExpanded = computed(() => !props.collapsedIds.has(props.node.id)); // 是否展开
const isActive = computed(() => !props.node.isFolder && props.node.id === props.activeDocId); // 是否当前激活文档
const isDragOver = computed(() => props.node.isFolder && props.dragOverTargetId === props.node.id); // 是否为拖拽悬停目标
const isEditing = computed(() => props.editingId === props.node.id); // 是否正在重命名
const childNodes = computed(() => (props.node.isFolder ? (props.childrenMap.get(props.node.id) ?? []) : [])); // 获取直接子节点列表

watch(isEditing, async (val) => { // 进入重命名状态时自动聚焦并全选文字
  if (val) { // 开启编辑态
    await nextTick(); // 等待输入框挂载
    renameInputRef.value?.focus(); // 聚焦
    renameInputRef.value?.select(); // 全选便于直接改名
  } // 判断结束
}); // watch 结束

/**
 * 处理行点击：文件夹展开/折叠，文档切换打开
 */
function handleRowClick(): void { // 定义行点击函数
  if (isEditing.value) return; // 重命名期间不触发
  if (props.node.isFolder) { // 文件夹切换折叠
    emit('toggle-folder', props.node.id); // 触发折叠事件
  } else { // 文档切换编辑
    emit('select-doc', props.node.id); // 触发打开文档事件
  } // 判断结束
} // 行点击结束

/**
 * 开始拖拽节点
 */
function handleDragStart(event: DragEvent): void { // 定义拖拽开始函数
  event.stopPropagation(); // 阻止冒泡
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'; // 设置移动指针
  emit('drag-start', props.node.id); // 通知上层记录拖拽源
} // 拖拽开始结束

/**
 * 拖拽经过文件夹允许放置
 */
function handleDragOver(event: DragEvent): void { // 定义拖拽悬停函数
  if (!props.node.isFolder || !props.draggingId || props.draggingId === props.node.id) return; // 仅允许放入其他文件夹
  event.preventDefault(); // 允许释放
  event.stopPropagation(); // 阻止冒泡到根释放区
  emit('drag-over-folder', props.node.id); // 通知高亮当前文件夹
} // 拖拽悬停结束

/**
 * 在目标文件夹内松手释放
 */
function handleDrop(event: DragEvent): void { // 定义拖拽释放函数
  if (!props.node.isFolder) return; // 非文件夹忽略
  event.preventDefault(); // 阻止默认行为
  event.stopPropagation(); // 阻止冒泡
  emit('drop-into-folder', props.node.id); // 触发移动
} // 释放结束
</script>

<template>
  <div class="tree-node-branch">
    <div
      :class="['sidebar-tree-row', { 'is-active': isActive, 'is-drag-over': isDragOver, 'is-dragging': draggingId === node.id }]"
      :style="{ paddingLeft: `${10 + depth * 16}px` }"
      :draggable="!isEditing"
      @dragstart="handleDragStart"
      @dragend="emit('drag-end')"
      @dragover="handleDragOver"
      @drop="handleDrop"
      @contextmenu="emit('node-contextmenu', { event: $event, node })"
      @click="handleRowClick"
    >
      <template v-if="node.isFolder">
        <span class="tree-chevron">
          <ChevronDown v-if="isExpanded" :size="13" />
          <ChevronRight v-else :size="13" />
        </span>
        <span class="tree-folder-icon">
          <FolderOpen v-if="isExpanded" :size="15" />
          <Folder v-else :size="15" />
        </span>
      </template>
      <template v-else>
        <span class="tree-chevron-placeholder" />
        <span class="doc-item-emoji">{{ node.icon || '📄' }}</span>
      </template>

      <div class="tree-row-content">
        <!-- 选词期间回车与 Esc 交由输入法处理，普通按键仍提交或取消重命名。 -->
        <input
          v-if="isEditing"
          ref="renameInputRef"
          type="text"
          class="tree-rename-input"
          :value="editingTitle"
          @click.stop
          @input="emit('update-editing-title', ($event.target as HTMLInputElement).value)"
          @blur="emit('commit-rename')"
          @keydown.enter="!isImeKey($event) && emit('commit-rename')"
          @keydown.esc="!isImeKey($event) && emit('cancel-rename')"
        />
        <span v-else :class="['tree-row-title', { 'is-folder': node.isFolder }]">
          {{ node.title || (node.isFolder ? '新建文件夹' : '无标题文档') }}
        </span>
      </div>

      <div v-if="!isEditing" class="doc-item-actions" @click.stop>
        <template v-if="node.isFolder">
          <button type="button" class="doc-action-icon" title="在此文件夹内新建文档" @click="emit('create-doc', node.id)">
            <FilePlus2 :size="13" />
          </button>
          <button type="button" class="doc-action-icon" title="在此文件夹内新建子文件夹" @click="emit('create-folder', node.id)">
            <FolderPlus :size="13" />
          </button>
          <button type="button" class="doc-action-icon" title="重命名文件夹" @click="emit('start-rename', node)">
            <Pencil :size="12" />
          </button>
        </template>
        <template v-else>
          <button
            type="button"
            :class="['doc-action-icon', { 'is-pinned': node.pinned }]"
            :title="node.pinned ? '取消置顶' : '置顶文档'"
            @click="emit('toggle-pin', node.id)"
          >
            <Pin :size="12" />
          </button>
        </template>
        <button
          type="button"
          class="doc-action-icon is-danger"
          :title="node.isFolder ? '删除文件夹及全部子项' : '删除文档'"
          @click="emit('delete-node', node.id)"
        >
          <Trash2 :size="12" />
        </button>
      </div>
    </div>

    <div v-if="node.isFolder && isExpanded" class="tree-children-group">
      <div v-if="childNodes.length === 0" class="tree-empty-folder" :style="{ paddingLeft: `${28 + (depth + 1) * 16}px` }">
        空文件夹
      </div>
      <SidebarTreeNode
        v-for="child in childNodes"
        v-else
        :key="child.id"
        :node="child"
        :depth="depth + 1"
        :children-map="childrenMap"
        :active-doc-id="activeDocId"
        :collapsed-ids="collapsedIds"
        :dragging-id="draggingId"
        :drag-over-target-id="dragOverTargetId"
        :editing-id="editingId"
        :editing-title="editingTitle"
        @select-doc="emit('select-doc', $event)"
        @toggle-folder="emit('toggle-folder', $event)"
        @create-doc="emit('create-doc', $event)"
        @create-folder="emit('create-folder', $event)"
        @start-rename="emit('start-rename', $event)"
        @update-editing-title="emit('update-editing-title', $event)"
        @commit-rename="emit('commit-rename')"
        @cancel-rename="emit('cancel-rename')"
        @toggle-pin="emit('toggle-pin', $event)"
        @delete-node="emit('delete-node', $event)"
        @drag-start="emit('drag-start', $event)"
        @drag-end="emit('drag-end')"
        @drag-over-folder="emit('drag-over-folder', $event)"
        @drop-into-folder="emit('drop-into-folder', $event)"
        @node-contextmenu="emit('node-contextmenu', $event)"
      />
    </div>
  </div>
</template>
