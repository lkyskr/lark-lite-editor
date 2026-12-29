<script setup lang="ts">
import { computed, ref, watch } from 'vue'; // 引入 Vue 响应式与监听 API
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
import { searchDocumentsApi, type SearchHitItem } from '../utils/api'; // 引入全文搜索接口（M04）

const COLLAPSED_FOLDERS_KEY = 'lark_lite_collapsed_folders_v1'; // 本地记忆折叠文件夹状态的键名

const props = defineProps<{ // 声明侧边栏接收的属性
  documents: DocItem[]; // 全量文件夹与文档节点数组
  activeDocId: string; // 当前激活文档 ID
  isOpen: boolean; // 侧边栏是否展开
  isTrashActive: boolean; // 当前是否正处于回收站页面
}>(); // Props 结束

const emit = defineEmits<{ // 声明向 App 派发的目录树管理事件
  (e: 'select-doc', id: string): void; // 选中文档
  (e: 'select-search-hit', payload: { id: string; keyword: string }): void; // 点击全文搜索结果并定位命中文本（M04）
  (e: 'create-doc', parentId: string | null): void; // 新建文档
  (e: 'create-folder', parentId: string | null): void; // 新建文件夹
  (e: 'rename-node', payload: { id: string; title: string }): void; // 重命名节点
  (e: 'duplicate-doc', doc: DocItem): void; // 创建文档副本
  (e: 'export-doc', doc: DocItem): void; // 导出单篇 Markdown
  (e: 'move-node', payload: { id: string; targetParentId: string | null }): void; // 拖拽移动节点
  (e: 'delete-doc', id: string): void; // 删除文档或级联删除文件夹
  (e: 'toggle-pin', id: string): void; // 切换置顶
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
const remoteSearchHits = ref<SearchHitItem[] | null>(null); // 后端全文搜索命中列表（M04）
const isSearching = ref(false); // 全文搜索请求中状态
let searchTimer: number | null = null; // 全文搜索防抖计时器
let searchSeq = 0; // 防旧搜索响应覆盖新关键词的递增序号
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

watch( // 监听搜索关键词变化并防抖调用后端全文检索（M04）
  searchQuery, // 监听关键词
  (raw) => { // 变化回调
    if (searchTimer !== null) { // 清除旧定时器
      window.clearTimeout(searchTimer); // 取消旧防抖
      searchTimer = null; // 置空
    } // 清理结束
    const trimmed = raw.trim(); // 去除首尾空白
    if (!trimmed) { // 空关键词恢复目录树视图
      searchSeq += 1; // 作废在途旧搜索
      remoteSearchHits.value = null; // 清空搜索结果
      isSearching.value = false; // 关闭加载态
      return; // 退出
    } // 空词判断结束
    const currentSeq = ++searchSeq; // 分配本次请求序号
    isSearching.value = true; // 开启搜索态
    searchTimer = window.setTimeout(async () => { // 180ms 防抖发起请求
      try { // 请求后端全文检索
        const hits = await searchDocumentsApi(trimmed); // 获取命中结果
        if (currentSeq !== searchSeq) return; // 忽略过期旧响应
        remoteSearchHits.value = hits; // 更新结果列表
      } catch (err) { // 异常处理
        console.error('全文搜索失败:', err); // 打印日志
        if (currentSeq === searchSeq) remoteSearchHits.value = []; // 兜底空结果
      } finally { // 结束搜索态
        if (currentSeq === searchSeq) isSearching.value = false; // 关闭加载态
      } // finally 结束
    }, 180); // 180ms 延迟
  }, // 回调结束
); // watch 结束

/**
 * 展开指定节点的全部祖先文件夹（用于搜索结果点击定位目录 M04/M07）
 */
function expandAncestors(nodeId: string): void { // 定义展开祖先链函数
  const target = nodeMap.value.get(nodeId); // 查找节点
  if (!target) return; // 不存在退出
  let cursor = target.parentId; // 从父目录开始上行
  while (cursor) { // 沿祖先链展开
    ensureFolderExpanded(cursor); // 展开祖先目录
    cursor = nodeMap.value.get(cursor)?.parentId ?? null; // 上移一层
  } // 循环结束
} // 展开祖先链结束

/**
 * 点击全文搜索结果项：文件夹则展开并清词，文档则展开祖先目录并跳转定位命中词（M04）
 */
function handleSearchHitClick(hit: SearchHitItem): void { // 定义点击搜索结果函数
  if (hit.isFolder) { // 文件夹展开并退出搜索态
    expandAncestors(hit.id); // 展开其祖先
    ensureFolderExpanded(hit.id); // 展开自身
    searchQuery.value = ''; // 退出搜索态展示目录
    return; // 结束
  } // 文件夹分支结束
  expandAncestors(hit.id); // 展开文档所在目录链
  emit('select-search-hit', { id: hit.id, keyword: searchQuery.value.trim() }); // 派发打开与正文定位事件
} // 搜索点击结束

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
        placeholder="搜索标题或正文内容..."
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
      <template v-if="remoteSearchHits !== null || isSearching">
        <div v-if="isSearching && !remoteSearchHits" class="sidebar-empty">正在检索标题与正文...</div>
        <div v-else-if="!remoteSearchHits || remoteSearchHits.length === 0" class="sidebar-empty">没有找到匹配的文件夹或文档</div>
        <div
          v-for="hit in remoteSearchHits"
          v-else
          :key="hit.id"
          :class="['sidebar-doc-item', { 'is-active': !hit.isFolder && hit.id === activeDocId }]"
          @click="handleSearchHitClick(hit)"
        >
          <span class="doc-item-emoji">
            <Folder v-if="hit.isFolder" :size="15" class="tree-folder-icon" />
            <template v-else>{{ hit.icon || '📄' }}</template>
          </span>
          <div class="doc-item-meta">
            <div class="doc-item-title">{{ hit.title || '未命名' }}</div>
            <div v-if="hit.snippet" class="doc-item-snippet">{{ hit.snippet }}</div>
            <div class="doc-item-time">{{ getParentPathLabel({ id: hit.id, title: hit.title, icon: hit.icon, content: '', pinned: false, isFolder: hit.isFolder, parentId: hit.parentId, createdAt: 0, updatedAt: hit.updatedAt }) }}</div>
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
      @close="contextMenu = null"
    />
  </aside>
</template>
