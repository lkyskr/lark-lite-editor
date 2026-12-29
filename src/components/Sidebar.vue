<script setup lang="ts">
import { computed, ref } from 'vue'; // 引入 Vue 响应式 API
import {
  FilePlus2, // 新建文档图标
  FolderPlus, // 新建文件夹图标
  Folder, // 文件夹图标
  FolderOpen, // 展开文件夹图标
  Search, // 搜索图标
  Pin, // 置顶图标
  Pencil, // 重命名图标
  Trash2, // 删除图标
  FileText, // 品牌文档图标
  Copy, // 复制文档图标
  Download, // 导出 Markdown 图标
  CornerLeftUp, // 移回根目录图标
  ChevronsDownUp, // 全部折叠图标
  ChevronsUpDown, // 全部展开图标
} from 'lucide-vue-next'; // 引入 Lucide Vue 3 图标库
import SidebarTreeNode from './SidebarTreeNode.vue'; // 引入递归树节点组件
import ContextMenu, { type ContextMenuEntry } from './ContextMenu.vue'; // 引入通用右键菜单组件
import type { DocItem } from '../types/document'; // 引入节点类型

const COLLAPSED_FOLDERS_KEY = 'lark_lite_collapsed_folders_v1'; // 本地记忆折叠文件夹状态的键名

const props = defineProps<{ // 声明侧边栏接收的属性
  documents: DocItem[]; // 全量文件夹与文档节点数组
  activeDocId: string; // 当前激活文档 ID
  isOpen: boolean; // 侧边栏是否展开
}>(); // Props 结束

const emit = defineEmits<{ // 声明向 App 派发的目录树管理事件
  (e: 'select-doc', id: string): void; // 选中文档
  (e: 'create-doc', parentId: string | null): void; // 新建文档
  (e: 'create-folder', parentId: string | null): void; // 新建文件夹
  (e: 'rename-node', payload: { id: string; title: string }): void; // 重命名节点
  (e: 'duplicate-doc', doc: DocItem): void; // 创建文档副本
  (e: 'export-doc', doc: DocItem): void; // 导出单篇 Markdown
  (e: 'move-node', payload: { id: string; targetParentId: string | null }): void; // 拖拽移动节点
  (e: 'delete-doc', id: string): void; // 删除文档或级联删除文件夹
  (e: 'toggle-pin', id: string): void; // 切换置顶
}>(); // Emits 结束

/**
 * 读取已折叠文件夹集合，刷新页面后保持目录树展开状态
 */
function loadCollapsedFolderIds(): Set<string> { // 定义读取折叠集合函数
  try { // 捕获解析异常
    const raw = localStorage.getItem(COLLAPSED_FOLDERS_KEY); // 读取本地 JSON
    if (!raw) return new Set(); // 无记录返回空集合
    const arr = JSON.parse(raw) as string[]; // 反序列化数组
    return Array.isArray(arr) ? new Set(arr) : new Set(); // 转为 Set
  } catch { // 异常兜底
    return new Set(); // 返回空集合
  } // 异常结束
} // 读取函数结束

/**
 * 持久化折叠文件夹集合到 localStorage
 */
function saveCollapsedFolderIds(ids: Set<string>): void { // 定义保存折叠集合函数
  localStorage.setItem(COLLAPSED_FOLDERS_KEY, JSON.stringify(Array.from(ids))); // 序列化写入
} // 保存函数结束

/**
 * 对同级节点排序：置顶优先 -> 文件夹优先 -> 最近更新优先
 */
function sortSiblingNodes(nodes: DocItem[]): DocItem[] { // 定义同级排序函数
  return [...nodes].sort((a, b) => { // 拷贝后排序
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1; // 置顶优先
    if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1; // 文件夹优先
    return b.updatedAt - a.updatedAt; // 最近更新优先
  }); // 排序结束
} // 排序函数结束

const searchQuery = ref(''); // 搜索关键词
const collapsedIds = ref<Set<string>>(loadCollapsedFolderIds()); // 折叠文件夹 ID 集合
const draggingId = ref<string | null>(null); // 当前拖拽源 ID
const dragOverTargetId = ref<string | null>(null); // 当前拖拽悬停目标 ID
const editingId = ref<string | null>(null); // 当前内联重命名节点 ID
const editingTitle = ref(''); // 内联重命名文本
const contextMenu = ref<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null); // 右键菜单状态

const nodeMap = computed(() => { // 构建 ID -> 节点映射表
  const map = new Map<string, DocItem>(); // 初始化 Map
  for (const item of props.documents) map.set(item.id, item); // 填充节点
  return map; // 返回映射表
}); // nodeMap 结束

const childrenMap = computed(() => { // 按 parentId 构建树形邻接表
  const map = new Map<string, DocItem[]>(); // 初始化邻接表
  for (const item of props.documents) { // 遍历节点
    const parentKey = item.parentId && nodeMap.value.has(item.parentId) ? item.parentId : '__ROOT__'; // 孤儿节点归入根目录
    const bucket = map.get(parentKey) ?? []; // 取出同级分组
    bucket.push(item); // 加入分组
    map.set(parentKey, bucket); // 回写分组
  } // 遍历结束
  map.forEach((list, key) => map.set(key, sortSiblingNodes(list))); // 同级排序
  return map; // 返回邻接表
}); // childrenMap 结束

const rootNodes = computed(() => childrenMap.value.get('__ROOT__') ?? []); // 根目录顶层节点列表
const docCount = computed(() => props.documents.filter((d) => !d.isFolder).length); // 普通文档总数

const searchResults = computed(() => { // 搜索关键词存在时返回扁平匹配结果
  const kw = searchQuery.value.trim().toLowerCase(); // 标准化搜索词
  if (!kw) return null; // 无搜索词返回 null 使用树形视图
  return sortSiblingNodes(props.documents.filter((item) => item.title.toLowerCase().includes(kw))); // 过滤排序
}); // searchResults 结束

/**
 * 切换指定文件夹的展开/折叠状态
 */
function toggleFolderExpand(folderId: string): void { // 定义切换折叠函数
  const next = new Set(collapsedIds.value); // 拷贝集合触发 Vue 响应式更新
  if (next.has(folderId)) next.delete(folderId); // 展开
  else next.add(folderId); // 折叠
  collapsedIds.value = next; // 更新状态
  saveCollapsedFolderIds(next); // 持久化
} // 切换结束

/**
 * 强制展开指定文件夹
 */
function ensureFolderExpanded(folderId: string): void { // 定义确保展开函数
  if (!collapsedIds.value.has(folderId)) return; // 本已展开
  const next = new Set(collapsedIds.value); // 拷贝集合
  next.delete(folderId); // 移除折叠标记
  collapsedIds.value = next; // 更新状态
  saveCollapsedFolderIds(next); // 持久化
} // 确保展开结束

/**
 * 一键展开或折叠所有文件夹
 */
function handleExpandCollapseAll(collapseAll: boolean): void { // 定义全局展开折叠函数
  const next = collapseAll // 折叠全部则收集所有文件夹 ID
    ? new Set(props.documents.filter((d) => d.isFolder).map((d) => d.id)) // 全文件夹集合
    : new Set<string>(); // 空集合即全展开
  collapsedIds.value = next; // 更新状态
  saveCollapsedFolderIds(next); // 持久化
} // 全局展开折叠结束

/**
 * 启动某个文件夹或文档的内联重命名
 */
function startInlineRename(node: DocItem): void { // 定义开始重命名函数
  editingId.value = node.id; // 设置编辑 ID
  editingTitle.value = node.title; // 填充原名
} // 开始重命名结束

/**
 * 提交内联重命名修改
 */
function commitInlineRename(): void { // 定义提交重命名函数
  if (!editingId.value) return; // 无编辑目标退出
  const trimmed = editingTitle.value.trim(); // 去除首尾空白
  const origin = nodeMap.value.get(editingId.value); // 读取原节点
  if (trimmed && origin && trimmed !== origin.title) { // 有变更时提交
    emit('rename-node', { id: editingId.value, title: trimmed }); // 通知上层保存
  } // 判断结束
  editingId.value = null; // 退出编辑态
} // 提交重命名结束

/**
 * 计算节点所属的父级文件夹路径文本
 */
function getParentPathLabel(node: DocItem): string { // 定义路径计算函数
  const parts: string[] = []; // 收集祖先目录名
  let cursor = node.parentId; // 从父节点开始回溯
  while (cursor) { // 沿祖先链向上
    const parent = nodeMap.value.get(cursor); // 查找父节点
    if (!parent) break; // 防断链
    parts.unshift(parent.title); // 插入路径头部
    cursor = parent.parentId; // 继续上行
  } // 回溯结束
  return parts.length > 0 ? parts.join(' / ') : '根目录'; // 拼接路径
} // 路径计算结束

/**
 * 在目标目录放下拖拽中的节点
 */
function handleDropIntoTarget(targetParentId: string | null): void { // 定义拖拽释放处理函数
  if (draggingId.value && draggingId.value !== targetParentId) { // 防止拖到自己身上
    const draggedNode = nodeMap.value.get(draggingId.value); // 读取拖拽源
    if (draggedNode && draggedNode.parentId !== targetParentId) { // 父目录变更时提交移动
      emit('move-node', { id: draggingId.value, targetParentId }); // 通知移动
      if (targetParentId) ensureFolderExpanded(targetParentId); // 自动展开目标文件夹
    } // 变更判断结束
  } // 合法性判断结束
  draggingId.value = null; // 清理拖拽源
  dragOverTargetId.value = null; // 清理目标高亮
} // 拖拽释放结束

/**
 * 在文件夹内快捷新建子文档（同时自动展开文件夹）
 */
function handleCreateDocInFolder(folderId: string): void { // 定义新建子文档函数
  ensureFolderExpanded(folderId); // 展开目标文件夹
  emit('create-doc', folderId); // 派发新建事件
} // 函数结束

/**
 * 在文件夹内快捷新建子文件夹（同时自动展开文件夹）
 */
function handleCreateFolderInFolder(folderId: string): void { // 定义新建子文件夹函数
  ensureFolderExpanded(folderId); // 展开目标文件夹
  emit('create-folder', folderId); // 派发新建事件
} // 函数结束

/**
 * 在文件夹或文档上右键弹出专属上下文菜单
 */
function handleNodeContextMenu({ event, node }: { event: MouseEvent; node: DocItem }): void { // 定义节点右键处理函数
  event.preventDefault(); // 阻止浏览器默认菜单
  event.stopPropagation(); // 阻止冒泡到空白区

  if (node.isFolder) { // 文件夹右键菜单
    const isExpanded = !collapsedIds.value.has(node.id); // 当前展开态
    const items: ContextMenuEntry[] = [ // 组装菜单项
      { id: 'new-doc-inside', label: '在此新建文档', icon: FilePlus2, onClick: () => handleCreateDocInFolder(node.id) }, // 新建子文档
      { id: 'new-folder-inside', label: '在此新建子文件夹', icon: FolderPlus, onClick: () => handleCreateFolderInFolder(node.id) }, // 新建子目录
      { type: 'divider', id: 'div-f1' }, // 分割线
      { id: 'toggle-expand', label: isExpanded ? '折叠文件夹' : '展开文件夹', icon: isExpanded ? Folder : FolderOpen, onClick: () => toggleFolderExpand(node.id) }, // 展开/折叠
      { id: 'rename-folder', label: '重命名', icon: Pencil, onClick: () => startInlineRename(node) }, // 重命名
    ]; // 初始项结束
    if (node.parentId) { // 子目录提供移回根目录
      items.push({ id: 'move-folder-root', label: '移回根目录', icon: CornerLeftUp, onClick: () => emit('move-node', { id: node.id, targetParentId: null }) }); // 移回根目录
    } // 子目录判断结束
    items.push( // 危险删除项
      { type: 'divider', id: 'div-f2' }, // 分割线
      { id: 'delete-folder', label: '删除文件夹', icon: Trash2, danger: true, onClick: () => emit('delete-doc', node.id) }, // 级联删除
    ); // 追加结束
    contextMenu.value = { x: event.clientX, y: event.clientY, items }; // 弹出菜单
    return; // 结束文件夹分支
  } // 文件夹判断结束

  const items: ContextMenuEntry[] = [ // 普通文档右键菜单
    { id: 'open-doc', label: '打开文档', icon: FileText, onClick: () => emit('select-doc', node.id) }, // 打开
    { id: 'rename-doc', label: '重命名', icon: Pencil, onClick: () => startInlineRename(node) }, // 重命名
    { id: 'duplicate-doc', label: '创建副本', icon: Copy, onClick: () => emit('duplicate-doc', node) }, // 创建副本
    { id: 'pin-doc', label: node.pinned ? '取消置顶' : '置顶文档', icon: Pin, onClick: () => emit('toggle-pin', node.id) }, // 置顶切换
    { id: 'export-doc', label: '导出为 Markdown', icon: Download, onClick: () => emit('export-doc', node) }, // 导出 MD
  ]; // 文档项结束
  if (node.parentId) { // 在文件夹内时提供移回根目录
    items.push({ id: 'move-doc-root', label: '移回根目录', icon: CornerLeftUp, onClick: () => emit('move-node', { id: node.id, targetParentId: null }) }); // 移回根目录
  } // 判断结束
  items.push( // 删除项
    { type: 'divider', id: 'div-d1' }, // 分割线
    { id: 'delete-doc', label: '删除文档', icon: Trash2, danger: true, onClick: () => emit('delete-doc', node.id) }, // 删除文档
  ); // 追加结束
  contextMenu.value = { x: event.clientX, y: event.clientY, items }; // 弹出菜单
} // 节点右键结束

/**
 * 在侧边栏空白区右键弹出根目录新建与全局展开/折叠菜单
 */
function handleBlankAreaContextMenu(event: MouseEvent): void { // 定义空白区右键处理
  event.preventDefault(); // 阻止默认菜单
  contextMenu.value = { // 组装空白区菜单
    x: event.clientX, // X 坐标
    y: event.clientY, // Y 坐标
    items: [ // 菜单项数组
      { id: 'root-new-doc', label: '新建文档', icon: FilePlus2, onClick: () => emit('create-doc', null) }, // 新建根文档
      { id: 'root-new-folder', label: '新建文件夹', icon: FolderPlus, onClick: () => emit('create-folder', null) }, // 新建根文件夹
      { type: 'divider', id: 'div-b1' }, // 分割线
      { id: 'expand-all', label: '全部展开文件夹', icon: ChevronsUpDown, onClick: () => handleExpandCollapseAll(false) }, // 全展开
      { id: 'collapse-all', label: '全部折叠文件夹', icon: ChevronsDownUp, onClick: () => handleExpandCollapseAll(true) }, // 全折叠
    ], // 数组结束
  }; // 状态更新结束
} // 空白区右键结束

/**
 * 点击搜索结果项：文档直接打开，文件夹展开并退回目录树
 */
function handleSearchItemClick(node: DocItem): void { // 定义搜索命中点击函数
  if (node.isFolder) { // 命中文件夹
    ensureFolderExpanded(node.id); // 展开该文件夹
    searchQuery.value = ''; // 清空搜索词
  } else { // 命中文档
    emit('select-doc', node.id); // 打开文档
  } // 判断结束
} // 函数结束
</script>

<template>
  <aside v-if="isOpen" class="lark-sidebar">
    <div class="sidebar-brand">
      <div class="brand-title">
        <span class="brand-logo"><FileText :size="16" /></span>
        <span>LarkLite 云文档</span>
      </div>
      <div class="sidebar-brand-actions">
        <button type="button" class="sidebar-new-btn" title="新建文件夹" @click="emit('create-folder', null)">
          <FolderPlus :size="16" />
        </button>
        <button type="button" class="sidebar-new-btn" title="新建文档" @click="emit('create-doc', null)">
          <FilePlus2 :size="16" />
        </button>
      </div>
    </div>

    <div class="sidebar-search-box">
      <Search :size="14" class="search-icon" />
      <input
        v-model="searchQuery"
        type="text"
        class="sidebar-search-input"
        placeholder="搜索文件夹或文档..."
      />
    </div>

    <div
      :class="['sidebar-section-label', { 'is-root-drop-active': dragOverTargetId === '__ROOT__' }]"
      @dragover.prevent="draggingId && (dragOverTargetId = '__ROOT__')"
      @drop.prevent="handleDropIntoTarget(null)"
    >
      <span>{{ draggingId ? '拖放到此处移回根目录' : `知识库目录 (${docCount} 篇文档)` }}</span>
    </div>

    <div
      class="sidebar-doc-list"
      @contextmenu="handleBlankAreaContextMenu"
      @dragover.prevent="draggingId && (dragOverTargetId = '__ROOT__')"
      @drop.prevent="handleDropIntoTarget(null)"
    >
      <template v-if="searchResults">
        <div v-if="searchResults.length === 0" class="sidebar-empty">没有找到匹配的文件夹或文档</div>
        <div
          v-for="node in searchResults"
          v-else
          :key="node.id"
          :class="['sidebar-doc-item', { 'is-active': !node.isFolder && node.id === activeDocId }]"
          @click="handleSearchItemClick(node)"
          @contextmenu="handleNodeContextMenu({ event: $event, node })"
        >
          <span class="doc-item-emoji">
            <Folder v-if="node.isFolder" :size="15" class="tree-folder-icon" />
            <template v-else>{{ node.icon || '📄' }}</template>
          </span>
          <div class="doc-item-meta">
            <div class="doc-item-title">{{ node.title || '未命名' }}</div>
            <div class="doc-item-time">{{ getParentPathLabel(node) }}</div>
          </div>
        </div>
      </template>

      <template v-else>
        <SidebarTreeNode
          v-for="node in rootNodes"
          :key="node.id"
          :node="node"
          :depth="0"
          :children-map="childrenMap"
          :active-doc-id="activeDocId"
          :collapsed-ids="collapsedIds"
          :dragging-id="draggingId"
          :drag-over-target-id="dragOverTargetId"
          :editing-id="editingId"
          :editing-title="editingTitle"
          @select-doc="emit('select-doc', $event)"
          @toggle-folder="toggleFolderExpand"
          @create-doc="handleCreateDocInFolder"
          @create-folder="handleCreateFolderInFolder"
          @start-rename="startInlineRename"
          @update-editing-title="editingTitle = $event"
          @commit-rename="commitInlineRename"
          @cancel-rename="editingId = null"
          @toggle-pin="emit('toggle-pin', $event)"
          @delete-node="emit('delete-doc', $event)"
          @drag-start="draggingId = $event"
          @drag-end="draggingId = null; dragOverTargetId = null"
          @drag-over-folder="dragOverTargetId = $event"
          @drop-into-folder="handleDropIntoTarget"
          @node-contextmenu="handleNodeContextMenu"
        />
      </template>
    </div>

    <div class="sidebar-footer">
      <span>SQLite 本地库 · data/lark_lite.db</span>
    </div>

    <ContextMenu
      v-if="contextMenu"
      :x="contextMenu.x"
      :y="contextMenu.y"
      :items="contextMenu.items"
      @close="contextMenu = null"
    />
  </aside>
</template>
