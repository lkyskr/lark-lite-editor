<script setup lang="ts">
import { isImeKey } from '@/utils/ui/keyboard'; // 识别输入法正在处理的按键，避免误触发编辑命令。
import OverflowTooltip from '@/components/common/OverflowTooltip.vue'; // 引入超长标题溢出深色小浮窗。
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
import type { DocItem } from '@/types/document'; // 引入节点类型

defineOptions({ name: 'SidebarTreeNode' }); // 显式声明组件名以支持自身无限层级递归调用

const props = defineProps<{ // 定义递归树节点 Props
  node: DocItem; // 当前渲染的文件夹或文档节点
  depth: number; // 当前嵌套深度（根目录为 0）
  childrenMap: Map<string, DocItem[]>; // 全量父子邻接表
  activeDocId: string; // 当前打开的文档 ID
  collapsedIds: Set<string>; // 已折叠文件夹 ID 集合
  draggingId: string | null; // 当前正在拖拽的节点 ID
  dragOverTargetId: string | null; // 当前拖拽悬停的目标节点 ID
  dragOverPosition: 'before' | 'inside' | 'after' | null; // 当前拖拽落点位置（M06：前插/移入/后插）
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
  (e: 'drag-over-node', payload: { id: string; position: 'before' | 'inside' | 'after' }): void; // 拖拽悬停节点及落点（M06）
  (e: 'drop-on-node', payload: { node: DocItem; position: 'before' | 'inside' | 'after' }): void; // 拖拽释放到目标落点（M06）
  /** 向侧栏转发目录菜单事件 e，payload 包含触发事件及节点，无返回值。 */
  (e: 'node-contextmenu', payload: {
    event: MouseEvent | KeyboardEvent; // 右键或标题上的 Shift+F10。
    node: DocItem; // 当前操作的文件夹或文档。
  }): void;
}>(); // Emits 结束

const renameInputRef = ref<HTMLInputElement | null>(null); // 持有内联重命名输入框引用

const isExpanded = computed(() => !props.collapsedIds.has(props.node.id)); // 是否展开
const isActive = computed(() => !props.node.isFolder && props.node.id === props.activeDocId); // 是否当前激活文档
const isDragOverInside = computed(() => props.node.isFolder && props.dragOverTargetId === props.node.id && props.dragOverPosition === 'inside'); // 是否悬停移入文件夹
const isDragOverBefore = computed(() => props.dragOverTargetId === props.node.id && props.dragOverPosition === 'before'); // 是否悬停前插指示线（M06）
const isDragOverAfter = computed(() => props.dragOverTargetId === props.node.id && props.dragOverPosition === 'after'); // 是否悬停后插指示线（M06）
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
 * 根据指针在当前行内的纵向比例计算拖拽落点（M06：文件夹支持上/中/下三区，文档支持上/下两区）
 */
function resolveDropPosition(event: DragEvent): 'before' | 'inside' | 'after' { // 定义落点判定函数
  const el = event.currentTarget as HTMLElement | null; // 当前行 DOM
  if (!el) return props.node.isFolder ? 'inside' : 'after'; // 兜底落点
  const rect = el.getBoundingClientRect(); // 读取行高与纵坐标
  const ratio = rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0.5; // 计算相对行内高度比例
  if (props.node.isFolder) { // 文件夹上 25% 前插、中间 50% 移入、下 25% 后插
    if (ratio < 0.25) return 'before'; // 上边界前插
    if (ratio > 0.75) return 'after'; // 下边界后插
    return 'inside'; // 中间移入文件夹
  } // 文件夹分支结束
  return ratio < 0.5 ? 'before' : 'after'; // 普通文档上半前插、下半后插
} // 落点判定结束

/**
 * 拖拽经过任意文档或文件夹时更新前插/移入/后插指示状态（M06）
 */
function handleDragOver(event: DragEvent): void { // 定义拖拽悬停函数
  if (!props.draggingId || props.draggingId === props.node.id) return; // 跳过自身或无拖拽源
  event.preventDefault(); // 允许释放
  event.stopPropagation(); // 阻止冒泡到根释放区
  emit('drag-over-node', { id: props.node.id, position: resolveDropPosition(event) }); // 通知上层更新落点高亮
} // 拖拽悬停结束

/**
 * 在目标节点落点松手释放，触发同级排序或跨目录插入（M06）
 */
function handleDrop(event: DragEvent): void { // 定义拖拽释放函数
  if (!props.draggingId || props.draggingId === props.node.id) return; // 忽略无效释放
  event.preventDefault(); // 阻止默认行为
  event.stopPropagation(); // 阻止冒泡
  emit('drop-on-node', { node: props.node, position: resolveDropPosition(event) }); // 触发精确落点重排
} // 释放结束
</script>

<template>
  <div class="tree-node-branch">
    <div
      :class="[
        'sidebar-tree-row',
        {
          'is-active': isActive,
          'is-drag-over': isDragOverInside,
          'is-drop-before': isDragOverBefore,
          'is-drop-after': isDragOverAfter,
          'is-dragging': draggingId === node.id,
        },
      ]"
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
        <!-- 原生按钮支持 Tab、Enter 和空格，点击冒泡到行并复用原有打开或折叠逻辑。 -->
        <button
          v-else
          type="button"
          :class="['tree-row-title', { 'is-folder': node.isFolder }]"
          :aria-expanded="node.isFolder ? isExpanded : undefined"
          :aria-current="isActive ? 'page' : undefined"
          aria-keyshortcuts="Shift+F10"
          @keydown.shift.f10.exact="emit('node-contextmenu', { event: $event, node })"
        >
          <!-- 仅在标题溢出省略时在整行右侧弹出深色带尖角小浮窗。 -->
          <OverflowTooltip
            :text="node.title || (node.isFolder ? '新建文件夹' : '无标题文档')"
            placement="right"
            anchor-selector=".sidebar-tree-row"
          />
        </button>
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
        :drag-over-position="dragOverPosition"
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
        @drag-over-node="emit('drag-over-node', $event)"
        @drop-on-node="emit('drop-on-node', $event)"
        @node-contextmenu="emit('node-contextmenu', $event)"
      />
    </div>
  </div>
</template>
