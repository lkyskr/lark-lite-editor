<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'; // 等待祖先目录展开并渲染后再滚动。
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
  Home, // 云文档主页图标
} from 'lucide-vue-next'; // 引入 Lucide Vue 3 图标库
import SidebarTreeNode from './SidebarTreeNode.vue'; // 引入递归树节点组件
import ContextMenu, { type ContextMenuEntry } from '@/components/common/ContextMenu.vue'; // 引入通用右键菜单组件
import type { DocItem } from '@/types/document'; // 引入节点类型

const COLLAPSED_FOLDERS_KEY = 'lark_lite_collapsed_folders_v1'; // 本地记忆折叠文件夹状态的键名

const props = defineProps<{ // 声明侧边栏接收的属性
  documents: DocItem[]; // 全量文件夹与文档节点数组
  activeDocId: string; // 当前激活文档 ID
  isOpen: boolean; // 侧边栏是否展开
  isHomeActive: boolean; // 当前是否处于云文档主页视图
  isTrashActive: boolean; // 当前是否正处于回收站页面
}>(); // Props 结束

const emit = defineEmits<{ // 声明向 App 派发的目录树管理事件
  (e: 'select-doc', id: string): void; // 选中文档
  (e: 'select-folder', id: string): void; // 用户点击文件夹，通知工作区固定导入的默认位置。
  (e: 'open-global-search'): void; // 点击左上角搜索框唤出全局搜索文档弹窗
  (e: 'create-doc', parentId: string | null): void; // 新建文档
  (e: 'create-folder', parentId: string | null): void; // 新建文件夹
  (e: 'rename-node', payload: { id: string; title: string }): void; // 重命名节点
  (e: 'duplicate-doc', doc: DocItem): void; // 创建文档副本
  (e: 'export-doc', doc: DocItem): void; // 导出单篇 Markdown
  (e: 'move-node', payload: { id: string; targetParentId: string | null }): void; // 拖拽移动节点
  (e: 'reorder-node', payload: { id: string; targetParentId: string | null; anchorId: string | null; position: 'before' | 'after' | 'inside' }): void; // 同级手动排序或精确落点插入（M06）
  (e: 'delete-doc', id: string): void; // 删除文档或级联删除文件夹
  (e: 'toggle-pin', id: string): void; // 切换置顶
  (e: 'open-home'): void; // 切换到云文档主页视图
  (e: 'open-trash'): void; // 切换到回收站页面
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
 * 对同级节点排序（原地排序新建的分组数组，避免二次拷贝）：置顶优先 -> 手动顺序优先（M06）-> 文件夹优先 -> 最近更新优先
 */
function sortSiblingNodes(nodes: DocItem[]): DocItem[] { // 定义同级排序函数
  return nodes.sort((a, b) => { // 原地排序当前分组数组，减少大目录内存分配。
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1; // 置顶优先
    const aHasOrder = typeof a.sortOrder === 'number'; // 节点 A 是否有手动排序权重
    const bHasOrder = typeof b.sortOrder === 'number'; // 节点 B 是否有手动排序权重
    if (aHasOrder !== bHasOrder) return aHasOrder ? -1 : 1; // 已手动排序节点优先
    if (aHasOrder && bHasOrder && a.sortOrder !== b.sortOrder) return (a.sortOrder as number) - (b.sortOrder as number); // 按手动序号升序
    if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1; // 文件夹优先
    return b.updatedAt - a.updatedAt; // 最近更新优先
  }); // 排序结束
} // 排序函数结束

const collapsedIds = ref<Set<string>>(loadCollapsedFolderIds()); // 折叠文件夹 ID 集合
const draggingId = ref<string | null>(null); // 当前拖拽源 ID
const dragOverTargetId = ref<string | null>(null); // 当前拖拽悬停目标 ID
const dragOverPosition = ref<'before' | 'inside' | 'after' | null>(null); // 当前拖拽落点位置（M06）
const editingId = ref<string | null>(null); // 当前内联重命名节点 ID
const editingTitle = ref(''); // 内联重命名文本
/** 目录上下文菜单定位与键盘返回目标，关闭后释放。 */
interface SidebarMenu {
  x: number; // 菜单锚点距视口左侧的像素数。
  y: number; // 菜单锚点距视口顶部的像素数。
  items: ContextMenuEntry[]; // 传给公共菜单的当前操作项。
  returnFocus?: HTMLElement; // 仅键盘打开时提供原目录标题。
}

const contextMenu = ref<SidebarMenu | null>(null); // 菜单关闭时为空，不保留旧标题引用。

const nodeMap = computed(() => { // 构建 ID -> 节点映射表
  const map = new Map<string, DocItem>(); // 初始化 Map
  for (const item of props.documents) map.set(item.id, item); // 填充节点
  return map; // 返回映射表
}); // nodeMap 结束

const childrenMap = computed(() => { // 按 parentId 构建树形邻接表
  const map = new Map<string, DocItem[]>(); // 初始化邻接表
  for (const item of props.documents) { // 遍历节点
    if (item.deletedAt || (item.pinned && !item.isFolder)) { // 置顶文档只在专属区域展示，文件夹保留目录层级。
      continue; // 不修改文档持久化的父目录关系。
    }
    const parentKey = item.parentId && nodeMap.value.has(item.parentId) ? item.parentId : '__ROOT__'; // 孤儿节点归入根目录
    const bucket = map.get(parentKey) ?? []; // 取出同级分组
    bucket.push(item); // 加入分组
    map.set(parentKey, bucket); // 回写分组
  } // 遍历结束
  map.forEach((list, key) => map.set(key, sortSiblingNodes(list))); // 同级排序
  return map; // 返回邻接表
}); // childrenMap 结束

const rootNodes = computed(() => childrenMap.value.get('__ROOT__') ?? []); // 根目录顶层节点列表
/** 无参数派生回调，收集所有有效置顶文档，复用现有排序和持久化标记。 */
const pinnedNodes = computed(() => sortSiblingNodes(props.documents.filter((item) => item.pinned && !item.isFolder && !item.deletedAt))); // 跨文件夹集中展示，不复制文档。
const docCount = computed(() => props.documents.filter((d) => !d.isFolder).length); // 普通文档总数

/**
 * 展开指定节点的全部祖先文件夹（单次合并修改集合与持久化，避免深层目录逐层重复写 localStorage）
 */
function expandAncestors(nodeId: string): void { // 定义展开祖先链函数
  const target = nodeMap.value.get(nodeId); // 查找节点
  if (!target) return; // 不存在退出
  let cursor = target.parentId; // 从父目录开始上行
  let changed = false; // 标记是否存在实际处于折叠态的祖先目录。
  let nextSet: Set<string> | null = null; // 仅在确需修改时才惰性拷贝集合。
  while (cursor) { // 沿祖先链批量收集待展开目录。
    if (collapsedIds.value.has(cursor)) { // 仅处理当前已折叠的祖先。
      if (!nextSet) { // 首次发现需展开项时拷贝一次集合。
        nextSet = new Set(collapsedIds.value); // 创建新集合供单次响应式赋值。
      }
      nextSet.delete(cursor); // 标记该祖先展开。
      changed = true; // 记录存在状态变化。
    }
    cursor = nodeMap.value.get(cursor)?.parentId ?? null; // 上移一层
  } // 循环结束
  if (changed && nextSet) { // 仅在确实展开了目录时执行一次状态更新与持久化。
    collapsedIds.value = nextSet; // 单次触发 Vue 更新。
    saveCollapsedFolderIds(nextSet); // 单次持久化折叠状态。
  }
} // 展开祖先链结束

const treeList = ref<HTMLElement | null>(null); // 保存当前侧栏的滚动容器，关闭侧栏后由 Vue 清空。

/** 处理目录标题的上下键事件 event，无返回值，仅移动焦点，不打开文档或影响重命名输入。 */
function handleTreeNavigation(event: KeyboardEvent): void {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') { // 其他按键沿用原生按钮和输入框行为。
    return; // 避免普通按键触发目录查询。
  }
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) { // 保留组合快捷键和输入法选词。
    return; // 不干预系统操作。
  }
  const target = event.target; // 获取实际接收键盘事件的节点。
  if (!(target instanceof HTMLButtonElement) || !target.classList.contains('tree-row-title')) { // 仅在目录标题间导航。
    return; // 跳过重命名框和行内操作按钮。
  }
  const container = treeList.value; // 当前侧栏挂载的目录容器。
  if (!container) { // 侧栏关闭后没有可导航节点。
    return; // 避免访问已卸载的容器。
  }
  const titleList = Array.from(container.querySelectorAll<HTMLButtonElement>('.tree-row-title')); // 按渲染顺序收集已展开的标题。
  const currentIndex = titleList.indexOf(target); // 当前标题在可见目录中的位置，从零开始。
  const offset = event.key === 'ArrowDown' ? 1 : -1; // 下键前进一项，上键退回一项。
  event.preventDefault(); // 避免页面滚动和焦点移动同时发生。
  titleList[currentIndex + offset]?.focus(); // 由浏览器滚动至目标，首尾边界保持原焦点。
}
/** 无参定位当前文档，返回祖先展开和滚动完成的 Promise。侧栏不可见时跳过，不改变编辑器焦点。 */
async function locateActiveDoc(): Promise<void> {
  const id = props.activeDocId; // 记住本次定位目标，渲染后检查是否已切换。
  if (!props.isOpen || !id) return; // 关闭侧栏或进入回收站时无需定位。
  expandAncestors(id); // 复用既有展开与折叠状态持久化逻辑。
  await nextTick(); // 等待递归子节点挂载。
  if (id !== props.activeDocId) return; // 快速切换后忽略旧定位。
  const row = treeList.value?.querySelector<HTMLElement>('.sidebar-tree-row.is-active'); // 仅匹配当前目录内的激活行。
  row?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); // 纵横方向只滚动必要距离，已可见时保持原位置。
}
defineExpose({ locateActiveDoc }); // 供重复搜索同一文档时显式定位，此时激活 ID 不会变化。

watch( // 初次恢复、切换文档或重新打开侧栏时定位当前行。
  // 无参读取可定位的文档 ID，侧栏关闭或目录尚未加载时返回空串，不修改状态。
  () => props.isOpen && nodeMap.value.has(props.activeDocId) ? props.activeDocId : '', // 只监听标识变化，正文保存时不抢滚动位置。
  locateActiveDoc, // 使用与重复搜索相同的定位流程。
  { immediate: true }, // 首次挂载时文档可能已经恢复，立即处理一次。
); // watch 结束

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

/** folderId 为用户点击的文件夹；展开折叠与导入位置选择共用同一次明确操作。 */
function handleSelectFolder(folderId: string): void {
  toggleFolderExpand(folderId); // 保留原有目录点击行为。
  emit('select-folder', folderId); // 只通知用户操作，不把自动展开祖先误当成选择。
}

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
 * 在根目录释放区放下拖拽中的节点（移回根目录顶部）
 */
function handleDropIntoTarget(targetParentId: string | null): void { // 定义拖拽释放处理函数
  if (draggingId.value && draggingId.value !== targetParentId) { // 防止拖到自己身上
    emit('reorder-node', { id: draggingId.value, targetParentId, anchorId: null, position: 'inside' }); // 通过统一重排接口落盘
    if (targetParentId) ensureFolderExpanded(targetParentId); // 自动展开目标文件夹
  } // 合法性判断结束
  draggingId.value = null; // 清理拖拽源
  dragOverTargetId.value = null; // 清理目标高亮
  dragOverPosition.value = null; // 清理落点方向
} // 拖拽释放结束

/**
 * 在指定节点的 before/inside/after 落点释放拖拽中的节点（M06 同级手动排序与跨目录插入）
 */
function handleDropOnNode(payload: { node: DocItem; position: 'before' | 'inside' | 'after' }): void { // 定义精确落点释放函数
  if (draggingId.value && draggingId.value !== payload.node.id) { // 防止拖到自己身上
    if (payload.position === 'inside' && payload.node.isFolder) { // 移入文件夹内部
      emit('reorder-node', { id: draggingId.value, targetParentId: payload.node.id, anchorId: null, position: 'inside' }); // 移入目标文件夹
      ensureFolderExpanded(payload.node.id); // 自动展开目标文件夹
    } else { // 插入目标节点之前或之后（继承目标节点的父目录）
      emit('reorder-node', {
        id: draggingId.value, // 拖拽源 ID
        targetParentId: payload.node.parentId, // 同级父目录
        anchorId: payload.node.id, // 参考锚点 ID
        position: payload.position, // 前插或后插
      }); // 派发重排事件
    } // 落点分支结束
  } // 合法性判断结束
  draggingId.value = null; // 清理拖拽源
  dragOverTargetId.value = null; // 清理目标高亮
  dragOverPosition.value = null; // 清理落点方向
} // 精确落点释放结束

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

/** 根据触发事件 event 和目标节点 node 打开菜单并阻止浏览器默认操作，无返回值。 */
function handleNodeContextMenu({ event, node }: {
  event: MouseEvent | KeyboardEvent; // 当前节点收到的鼠标或键盘事件。
  node: DocItem; // 决定菜单操作集合的目标节点。
}): void {
  event.preventDefault(); // 阻止浏览器默认菜单
  event.stopPropagation(); // 阻止冒泡到空白区

  const returnFocus = event instanceof KeyboardEvent && event.target instanceof HTMLElement
    ? event.target // 键盘打开时记录触发标题，以便退出时恢复焦点。
    : undefined; // 鼠标路径沿用原有行为，不主动转移焦点。
  const bounds = returnFocus?.getBoundingClientRect(); // 获取键盘触发标题的视口位置，单位为像素。
  const x = event instanceof MouseEvent ? event.clientX : bounds?.left ?? 0; // 使用指针或标题左边缘。
  const y = event instanceof MouseEvent ? event.clientY : bounds?.bottom ?? 0; // 键盘菜单优先显示在标题下方。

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
    contextMenu.value = { x, y, items, returnFocus }; // 在当前锚点展示文件夹菜单并保留键盘来源。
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
  contextMenu.value = { x, y, items, returnFocus }; // 在当前锚点展示文档菜单并保留键盘来源。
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
</script>

<template>
  <aside v-if="isOpen" class="lark-sidebar">
    <div class="sidebar-brand">
      <div class="brand-title">
        <span class="brand-logo"><img src="/favicon.svg" alt="飞笺图标" width="20" height="20" style="display: block; border-radius: 5px;" /></span>
        <span>FlyNote飞笺</span>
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

    <button
      type="button"
      class="sidebar-search-box sidebar-search-trigger"
      title="全局搜索文档 (Ctrl+K / Ctrl+Shift+F)"
      @click="emit('open-global-search')"
    >
      <Search :size="14" class="search-icon" />
      <span class="sidebar-search-placeholder">搜索文档...</span>
      <span class="sidebar-search-kbd">Ctrl+K</span>
    </button>

    <!-- 飞书同款顶部「主页」导航入口 -->
    <button
      type="button"
      :class="['sidebar-home-nav', { 'is-active': isHomeActive }]"
      @click="emit('open-home')"
    >
      <Home :size="15" />
      <span>主页</span>
    </button>


    <!-- 将目录容器绑定到当前侧栏，避免定位到正文或搜索结果。 -->
    <div
      ref="treeList"
      class="sidebar-doc-list"
      @keydown="handleTreeNavigation"
      @contextmenu="handleBlankAreaContextMenu"
      @dragover.prevent="draggingId && (dragOverTargetId = '__ROOT__')"
      @drop.prevent="handleDropIntoTarget(null)"
    >
      <div class="sidebar-section-label">置顶文档</div>
      <SidebarTreeNode
        v-for="node in pinnedNodes"
          :key="node.id"
          :node="node"
          :depth="0"
          :children-map="childrenMap"
          :active-doc-id="activeDocId"
          :collapsed-ids="collapsedIds"
          :dragging-id="draggingId"
          :drag-over-target-id="dragOverTargetId"
          :drag-over-position="dragOverPosition"
          :editing-id="editingId"
          :editing-title="editingTitle"
          @select-doc="emit('select-doc', $event)"
          @toggle-folder="handleSelectFolder"
          @create-doc="handleCreateDocInFolder"
          @create-folder="handleCreateFolderInFolder"
          @start-rename="startInlineRename"
          @update-editing-title="editingTitle = $event"
          @commit-rename="commitInlineRename"
          @cancel-rename="editingId = null"
          @toggle-pin="emit('toggle-pin', $event)"
          @delete-node="emit('delete-doc', $event)"
          @drag-start="draggingId = $event"
          @drag-end="draggingId = null; dragOverTargetId = null; dragOverPosition = null"
          @drag-over-node="dragOverTargetId = $event.id; dragOverPosition = $event.position"
          @drop-on-node="handleDropOnNode"
        @node-contextmenu="handleNodeContextMenu"
      />
      <div v-if="!pinnedNodes.length" class="sidebar-pin-empty">右键文档可置顶</div>
    <div
      :class="['sidebar-section-label', { 'is-root-drop-active': dragOverTargetId === '__ROOT__' }]"
      @dragover.prevent="draggingId && (dragOverTargetId = '__ROOT__')"
      @drop.prevent="handleDropIntoTarget(null)"
    >
      <span>{{ draggingId ? '拖放到此处移回根目录' : `知识库目录 (${docCount} 篇文档)` }}</span>
    </div>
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
          :drag-over-position="dragOverPosition"
          :editing-id="editingId"
          :editing-title="editingTitle"
          @select-doc="emit('select-doc', $event)"
          @toggle-folder="handleSelectFolder"
          @create-doc="handleCreateDocInFolder"
          @create-folder="handleCreateFolderInFolder"
          @start-rename="startInlineRename"
          @update-editing-title="editingTitle = $event"
          @commit-rename="commitInlineRename"
          @cancel-rename="editingId = null"
          @toggle-pin="emit('toggle-pin', $event)"
          @delete-node="emit('delete-doc', $event)"
          @drag-start="draggingId = $event"
          @drag-end="draggingId = null; dragOverTargetId = null; dragOverPosition = null"
          @drag-over-node="dragOverTargetId = $event.id; dragOverPosition = $event.position"
          @drop-on-node="handleDropOnNode"
        @node-contextmenu="handleNodeContextMenu"
      />
    </div>

    <div class="sidebar-footer">
      <span class="sidebar-db-info" title="SQLite 本地库 · data/lark_lite.db">SQLite 本地库</span>
      <button
        type="button"
        :class="['sidebar-trash-btn', { 'is-active': isTrashActive }]"
        title="回收站"
        @click="emit('open-trash')"
      >
        <Trash2 :size="15" />
        <span>回收站</span>
      </button>
    </div>

    <ContextMenu
      v-if="contextMenu"
      :x="contextMenu.x"
      :y="contextMenu.y"
      :items="contextMenu.items"
      :return-focus="contextMenu.returnFocus"
      @close="contextMenu = null"
    />
  </aside>
</template>

<style scoped>
.sidebar-pin-empty {
  padding: 4px 18px 12px; /* 空状态与目录标签保持一致的缩进。 */
  color: var(--text-muted); /* 置顶说明使用次级颜色。 */
  font-size: 12px; /* 空状态不抢占文档标题层级。 */
}
.sidebar-home-nav { /* 飞书同款侧栏顶部「主页」导航按钮。 */
  display: flex; /* 横向排布图标与文字。 */
  align-items: center; /* 垂直居中。 */
  gap: 8px; /* 图标与文字间距。 */
  width: calc(100% - 20px); /* 左右各留 10px 边距与搜索框对齐。 */
  margin: 0 10px 8px 10px; /* 上下留白。 */
  padding: 7px 10px; /* 舒适点击热区。 */
  border: none; /* 无边框。 */
  border-radius: 6px; /* 统一圆角。 */
  background: transparent; /* 默认透明。 */
  color: var(--text-primary); /* 主文字色。 */
  font-size: 13px; /* 与侧栏条目字号一致。 */
  font-weight: 500; /* 适度加粗区分主入口。 */
  cursor: pointer; /* 指针反馈。 */
  text-align: left; /* 左对齐。 */
  transition: background-color 0.15s ease, color 0.15s ease; /* 平滑悬停切换。 */
}

.sidebar-home-nav:hover { /* 悬停浅灰底色。 */
  background: var(--bg-hover); /* 主题悬停色。 */
}

.sidebar-home-nav.is-active { /* 激活态飞书淡蓝底色与品牌蓝文字。 */
  background: var(--bg-active); /* 主题激活底色。 */
  color: var(--brand-primary); /* 品牌蓝高亮。 */
  font-weight: 600; /* 激活加粗。 */
}
</style>
