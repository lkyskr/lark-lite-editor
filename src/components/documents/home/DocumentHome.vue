<script setup lang="ts">
/** 飞书风格云文档主页：提供新建/上传/模板库快捷入口、最近访问/全部/置顶页签、筛选排序与列表/网格视图。 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'; // 管理主页局部交互、正文检索监听与下拉浮层关闭。
import {
  ArrowDown, // 降序指示箭头。
  ArrowUp, // 升序指示箭头。
  ChevronDown, // 卡片下拉箭头图标。
  CloudUpload, // 上传入口卡片图标。
  Copy, // 创建副本菜单图标。
  Download, // 导出 Markdown 菜单图标。
  FilePlus2, // 新建入口卡片图标。
  FileText, // 打开文档菜单图标。
  Filter, // 筛选按钮图标。
  Folder, // 位置列文件夹图标。
  FolderPlus, // 新建文件夹下拉项图标。
  LayoutGrid, // 网格视图切换图标。
  LayoutTemplate, // 模板库卡片图标。
  List, // 列表视图切换图标。
  Moon, // 暗黑主题图标。
  MoreHorizontal, // 行尾更多操作图标。
  Pin, // 置顶标识与操作图标。
  Settings, // 右上角设置/备份入口图标。
  SlidersHorizontal, // 排序与显示设置图标。
  Sun, // 浅色主题图标。
  Trash2, // 移入回收站图标。
  Upload, // 上传文件下拉项图标。
  FolderUp, // 上传文件夹下拉项图标。
} from 'lucide-vue-next'; // 复用项目 Lucide 图标库。
import ContextMenu, { type ContextMenuEntry } from '@/components/common/ContextMenu.vue'; // 复用通用上下文菜单组件。
import OverflowTooltip from '@/components/common/OverflowTooltip.vue'; // 引入超长标题溢出深色小浮窗。
import { getFolderOptions } from '@/features/documents/folderOptions'; // 复用完整目录筛选选项。
import { MEETING_NOTES_TEMPLATE, WEEKLY_REPORT_TEMPLATE } from '@/features/documents/templates'; // 引入内置模板正文片段。
import {
  buildHomeDocumentList, // 主页文档列表筛选排序算法。
  formatLarkHomeTime, // 飞书风格时间格式化函数。
  type HomeSortDirection, // 排序方向类型。
  type HomeSortField, // 排序字段类型。
  type HomeTabType, // 页签类型。
} from '@/features/documents/homeHelpers'; // 引入主页数据处理工具。
import { searchDocumentsApi } from '@/api/documentApi'; // 引入服务端全文搜索接口支持主页正文检索（DOC-02）。
import type { DocItem } from '@/types/document'; // 文档实体类型。

/** 云文档主页接收的工作区只读状态。 */
const props = defineProps<{
  documents: DocItem[]; // 全量未删除文档与文件夹列表。
  recentEntries: Array<{ doc: DocItem; visitedAt: number }>; // 最近访问记录。
  theme: 'light' | 'dark'; // 当前全局明暗主题。
  backupBusy: boolean; // 备份或恢复进行中状态。
}>();

/** 云文档主页向上派发的文档操作事件。 */
const emit = defineEmits<{
  (event: 'select-doc', id: string): void; // 打开指定文档进入编辑器。
  (event: 'create-doc', parentId: string | null): void; // 新建空白文档。
  (event: 'create-folder', parentId: string | null): void; // 新建文件夹。
  (event: 'import-files', fileList: File[]): void; // 上传本地 Markdown / TXT 文件。
  (event: 'import-folder', fileList: File[]): void; // 上传本地文件夹。
  (event: 'create-from-template', payload: { title: string; content: string }): void; // 从预置模板快速新建文档。
  (event: 'toggle-pin', id: string): void; // 切换文档置顶状态。
  (event: 'duplicate-doc', doc: DocItem): void; // 创建文档副本。
  (event: 'export-doc', doc: DocItem): void; // 导出单篇 Markdown。
  (event: 'delete-doc', id: string): void; // 移入回收站。
  (event: 'toggle-theme'): void; // 切换明暗主题。
  (event: 'open-backup'): void; // 打开备份与设置弹窗。
}>();

const activeTab = ref<HomeTabType>('recent'); // 当前选中的主页页签，默认「最近访问」。
const viewMode = ref<'list' | 'grid'>('list'); // 当前展示模式：列表或网格卡片。
const sortField = ref<HomeSortField>('visitedAt'); // 当前排序字段。
const sortDirection = ref<HomeSortDirection>('desc'); // 当前排序方向，默认降序。
const filterOpen = ref(false); // 是否展开筛选控制条。
const keyword = ref(''); // 筛选关键词。
const folderFilterId = ref(''); // 所属目录筛选值（空串全部，__ROOT__ 根目录）。
const matchedContentIdSet = ref<Set<string>>(new Set()); // 服务端全文索引命中的文档编号集合（DOC-02）。
const contentSearchLoading = ref(false); // 主页正文检索进行中标记。
const openActionMenu = ref<'create' | 'upload' | 'template' | null>(null); // 顶部新建/上传/模板库卡片下拉菜单开关。
const rowContextMenu = ref<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null); // 行尾更多操作浮层状态。
const fileInputRef = ref<HTMLInputElement | null>(null); // 隐藏单/多文件上传选择器。
const folderInputRef = ref<HTMLInputElement | null>(null); // 隐藏文件夹上传选择器。
const CONTENT_SEARCH_DEBOUNCE_MS = 220; // 主页正文搜索防抖延迟（单位：毫秒）。
const MAX_CONTENT_SEARCH_PAGES = 5; // 主页正文搜索最多自动拉取页数，防止极端关键词过量请求。
let contentSearchTimer: ReturnType<typeof setTimeout> | null = null; // 防抖定时器句柄。
let contentSearchAbortController: AbortController | null = null; // 当前在途正文搜索取消控制器。
let contentSearchSeq = 0; // 递增搜索序号用于隔离过期响应。

/** 全部目录筛选选项列表。 */
const folderOptions = computed(() => {
  return getFolderOptions(props.documents); // 复用标准目录路径列表。
});

/** 当前页签、筛选与排序下的文档列表。 */
const visibleRowList = computed(() => {
  return buildHomeDocumentList({ // 计算展示行数据。
    documentList: props.documents, // 全量节点。
    recentEntries: props.recentEntries, // 最近访问记录。
    activeTab: activeTab.value, // 当前页签。
    keyword: keyword.value, // 关键词。
    folderFilterId: folderFilterId.value, // 目录过滤。
    sortField: sortField.value, // 排序字段。
    sortDirection: sortDirection.value, // 排序方向。
    matchedContentIds: matchedContentIdSet.value, // 合并服务端全文检索命中的文档编号集合。
  });
});

/** 当前排序字段对应的中文显示标签（DOC-02）。 */
const sortFieldLabel = computed(() => {
  if (sortField.value === 'visitedAt') { // 按最近访问排序。
    return '最近访问'; // 返回中文标签。
  }
  if (sortField.value === 'updatedAt') { // 按最近更新排序。
    return '最近更新'; // 返回中文标签。
  }
  if (sortField.value === 'createdAt') { // 按创建时间排序。
    return '创建时间'; // 返回中文标签。
  }
  return '名称'; // 按文档名称排序。
});

/**
 * 取消主页在途的正文全文检索与待执行防抖定时器。
 */
function cancelPendingContentSearch(): void {
  if (contentSearchTimer !== null) { // 存在待触发防抖定时器时清理。
    clearTimeout(contentSearchTimer); // 清除定时器。
    contentSearchTimer = null; // 置空句柄。
  }
  if (contentSearchAbortController !== null) { // 存在在途请求时中止。
    contentSearchAbortController.abort(); // 中止过期 HTTP 请求。
    contentSearchAbortController = null; // 置空控制器。
  }
}

/**
 * 调用后端全文索引接口检索匹配正文的文档编号集合（DOC-02）。
 * @param trimmedQuery 已去除首尾空白的搜索关键词。
 * @param seq 本次查询对应的递增序号。
 */
async function fetchMatchedContentIds(trimmedQuery: string, seq: number): Promise<void> {
  const controller = new AbortController(); // 创建本次查询的取消控制器。
  contentSearchAbortController = controller; // 记录最新在途控制器。
  contentSearchLoading.value = true; // 标记正在检索正文。
  try { // 拉取服务端全文搜索命中列表。
    const hitIdSet = new Set<string>(); // 汇总命中文档编号。
    let offset = 0; // 当前分页偏移量。
    for (let page = 0; page < MAX_CONTENT_SEARCH_PAGES; page += 1) { // 按页拉取正文命中结果。
      const result = await searchDocumentsApi(trimmedQuery, 'all', offset, controller.signal); // 调用跨目录全文检索（已排除回收站）。
      if (seq !== contentSearchSeq) { // 若期间有更新查询则放弃旧结果。
        return; // 丢弃过期响应。
      }
      for (const hit of result.hits) { // 收集本页命中的文档编号。
        hitIdSet.add(hit.id); // 写入集合。
      }
      if (!result.hasMore || result.hits.length === 0) { // 无更多页时停止翻页。
        break; // 结束拉取循环。
      }
      offset += result.hits.length; // 推进分页偏移量。
    }
    if (seq === contentSearchSeq) { // 仅当仍为最新查询时更新状态。
      matchedContentIdSet.value = hitIdSet; // 更新正文命中集合驱动列表刷新。
    }
  } catch (err) { // 主动取消静默忽略，异常时保留标题/目录本地筛选结果。
    if (err instanceof Error && err.name === 'AbortError') { // 主动中止请求不视为故障。
      return; // 静默退出。
    }
  } finally { // 收尾清理加载态。
    if (seq === contentSearchSeq) { // 仅最新请求可重置加载标记。
      contentSearchLoading.value = false; // 结束检索加载态。
    }
  }
}

// 监听主页筛选关键词变化，防抖触发后端正文全文搜索（DOC-02）。
watch(keyword, (nextKeyword) => {
  cancelPendingContentSearch(); // 先取消上一次未完成的定时器与请求。
  contentSearchSeq += 1; // 递增查询序号。
  const currentSeq = contentSearchSeq; // 固定当前序号。
  const trimmed = nextKeyword.trim(); // 去除首尾空白。
  if (!trimmed) { // 关键词为空时立即清空正文命中集合。
    matchedContentIdSet.value = new Set(); // 重置命中集合。
    contentSearchLoading.value = false; // 关闭加载标记。
    return; // 无需发起网络请求。
  }
  contentSearchTimer = setTimeout(() => { // 防抖后发起全文搜索请求。
    contentSearchTimer = null; // 清理定时器引用。
    void fetchMatchedContentIds(trimmed, currentSeq); // 异步执行正文检索。
  }, CONTENT_SEARCH_DEBOUNCE_MS);
});

/** 是否处于激活筛选条件的状态。 */
const hasActiveFilter = computed(() => {
  return Boolean(keyword.value.trim() || folderFilterId.value); // 任一条件非空即为筛选中。
});

/** 切换主页页签，切换到「最近访问」时自动切回按访问时间降序。 */
function handleSelectTab(tab: HomeTabType): void {
  activeTab.value = tab; // 更新激活页签。
  if (tab === 'recent') { // 最近访问页签默认按访问时间倒序。
    sortField.value = 'visitedAt'; // 切换排序字段。
    sortDirection.value = 'desc'; // 设为降序。
  }
}

/** 切换排序字段或翻转当前字段的升降序。 */
function handleToggleSort(field: HomeSortField): void {
  if (sortField.value === field) { // 点击当前排序列则翻转方向。
    sortDirection.value = sortDirection.value === 'desc' ? 'asc' : 'desc'; // 翻转升降序。
  } else { // 切换新排序列时名称默认升序，时间类默认降序。
    sortField.value = field; // 设置新字段。
    sortDirection.value = field === 'title' ? 'asc' : 'desc'; // 名称默认 A→Z，时间默认最新优先。
  }
}

/** 工具栏循环切换排序字段：最近访问 → 最近更新 → 创建时间 → 名称（DOC-02）。 */
function handleCycleSortField(): void {
  const order: HomeSortField[] = ['visitedAt', 'updatedAt', 'createdAt', 'title']; // 定义循环排序字段列表。
  const nextIndex = (order.indexOf(sortField.value) + 1) % order.length; // 计算下一个排序字段下标。
  const nextField = order[nextIndex]; // 取出目标字段。
  sortField.value = nextField; // 更新排序字段。
  sortDirection.value = nextField === 'title' ? 'asc' : 'desc'; // 名称默认升序，时间默认降序。
}

/** 切换顶部快捷卡片下拉菜单（新建 / 上传 / 模板库）。 */
function handleToggleCardMenu(menu: 'create' | 'upload' | 'template'): void {
  openActionMenu.value = openActionMenu.value === menu ? null : menu; // 同项点击收起，异项切换。
}

/** 从预置模板快速新建文档，收起菜单后派发标题与正文。 */
function handleCreateTemplateDoc(templateKey: 'weekly' | 'meeting'): void {
  openActionMenu.value = null; // 收起模板下拉菜单。
  if (templateKey === 'weekly') { // 工作周报模板。
    emit('create-from-template', { title: '工作周报', content: WEEKLY_REPORT_TEMPLATE }); // 创建周报文档。
    return; // 结束处理。
  }
  emit('create-from-template', { title: '会议纪要', content: MEETING_NOTES_TEMPLATE }); // 创建会议纪要文档。
}

/** 触发本地文件选择上传。 */
function handleTriggerFileUpload(): void {
  openActionMenu.value = null; // 先收起下拉菜单。
  fileInputRef.value?.click(); // 唤起系统文件选择器。
}

/** 触发本地文件夹选择上传。 */
function handleTriggerFolderUpload(): void {
  openActionMenu.value = null; // 先收起下拉菜单。
  folderInputRef.value?.click(); // 唤起系统目录选择器。
}

/** 处理本地文件选择器变更，提交到全局导入队列。 */
function handleFileChange(event: Event): void {
  const input = event.target as HTMLInputElement; // 读取文件输入控件。
  if (input.files?.length) { // 存在选中文件时派发导入。
    emit('import-files', Array.from(input.files)); // 交由全局导入队列处理。
  }
  input.value = ''; // 清空值允许重复选择同一文件。
}

/** 处理本地文件夹选择器变更，提交到文件夹导入队列。 */
function handleFolderChange(event: Event): void {
  const input = event.target as HTMLInputElement; // 读取目录输入控件。
  if (input.files?.length) { // 存在选中目录文件时派发导入。
    emit('import-folder', Array.from(input.files)); // 交由目录导入队列处理。
  }
  input.value = ''; // 清空值允许重复选择同一目录。
}

/** 打开单篇文档行尾的上下文菜单，复用全部已有文档操作。 */
function handleOpenRowMenu(doc: DocItem, event: MouseEvent): void {
  event.stopPropagation(); // 阻止冒泡误触发打开文档。
  openActionMenu.value = null; // 收起顶部快捷卡片菜单。
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect(); // 对齐按钮右下角弹出。
  rowContextMenu.value = { // 组装行操作菜单项。
    x: rect.right, // 锚定按钮右侧。
    y: rect.bottom + 4, // 锚定按钮下方 4 像素。
    items: [
      { id: 'open', label: '打开文档', icon: FileText, onClick: () => emit('select-doc', doc.id) },
      { id: 'pin', label: doc.pinned ? '取消置顶' : '置顶文档', icon: Pin, onClick: () => emit('toggle-pin', doc.id) },
      { id: 'duplicate', label: '创建副本', icon: Copy, onClick: () => emit('duplicate-doc', doc) },
      { id: 'export', label: '导出 Markdown', icon: Download, onClick: () => emit('export-doc', doc) },
      { type: 'divider', id: 'div-row' },
      { id: 'delete', label: '移入回收站', icon: Trash2, danger: true, onClick: () => emit('delete-doc', doc.id) },
    ],
  };
}

/** 清空全部筛选条件。 */
function handleResetFilters(): void {
  keyword.value = ''; // 清空关键词。
  folderFilterId.value = ''; // 重置目录筛选。
}

/** 点击空白处关闭快捷卡片下拉菜单。 */
function handleWindowClick(): void {
  if (openActionMenu.value !== null) { // 仅在菜单展开时收起。
    openActionMenu.value = null; // 关闭浮层。
  }
}

/** 挂载时监听窗口点击以自动收起顶部卡片下拉菜单。 */
onMounted(() => {
  window.addEventListener('click', handleWindowClick); // 注册全局点击收起。
});

/** 卸载时清理全局点击监听及在途正文搜索请求。 */
onBeforeUnmount(() => {
  window.removeEventListener('click', handleWindowClick); // 解绑监听防止泄漏。
  cancelPendingContentSearch(); // 清理防抖定时器并中止在途全文检索。
});
</script>

<template>
  <section class="doc-home-page" aria-label="云文档主页">
    <!-- 隐藏本地文件与文件夹上传输入控件 -->
    <input
      ref="fileInputRef"
      type="file"
      accept=".md,.markdown,.txt"
      multiple
      hidden
      @change="handleFileChange"
    />
    <input
      ref="folderInputRef"
      type="file"
      webkitdirectory
      directory
      multiple
      hidden
      @change="handleFolderChange"
    />

    <!-- 顶部标题栏（参考飞书云文档主页） -->
    <header class="doc-home-header">
      <h1 class="doc-home-title">主页</h1>
      <div class="doc-home-header-actions">
        <button
          type="button"
          class="doc-home-icon-btn"
          :title="theme === 'dark' ? '切换浅色主题' : '切换暗黑主题'"
          :aria-label="theme === 'dark' ? '切换浅色主题' : '切换暗黑主题'"
          @click="emit('toggle-theme')"
        >
          <Sun v-if="theme === 'dark'" :size="17" />
          <Moon v-else :size="17" />
        </button>
        <button
          type="button"
          class="doc-home-icon-btn"
          title="本地备份与数据设置"
          aria-label="本地备份与数据设置"
          :disabled="backupBusy"
          @click="emit('open-backup')"
        >
          <Settings :size="17" />
        </button>
      </div>
    </header>

    <!-- 三个飞书同款快捷操作卡片：新建 / 上传 / 模板库 -->
    <div class="doc-home-quick-grid">
      <!-- 新建卡片 -->
      <div class="doc-home-card-wrap" @click.stop>
        <button
          type="button"
          class="doc-home-quick-card"
          :aria-expanded="openActionMenu === 'create'"
          @click="handleToggleCardMenu('create')"
        >
          <span class="doc-home-card-icon is-create">
            <FilePlus2 :size="20" />
          </span>
          <span class="doc-home-card-text">
            <strong>新建</strong>
            <small>新建文档开始写作</small>
          </span>
          <ChevronDown :size="15" class="doc-home-card-arrow" />
        </button>
        <div v-if="openActionMenu === 'create'" class="doc-home-dropdown" role="menu">
          <button
            type="button"
            class="doc-home-dropdown-item"
            role="menuitem"
            @click="openActionMenu = null; emit('create-doc', null)"
          >
            <FilePlus2 :size="15" />
            <span>新建空白文档</span>
          </button>
          <button
            type="button"
            class="doc-home-dropdown-item"
            role="menuitem"
            @click="openActionMenu = null; emit('create-folder', null)"
          >
            <FolderPlus :size="15" />
            <span>新建文件夹</span>
          </button>
        </div>
      </div>

      <!-- 上传卡片 -->
      <div class="doc-home-card-wrap" @click.stop>
        <button
          type="button"
          class="doc-home-quick-card"
          :aria-expanded="openActionMenu === 'upload'"
          @click="handleToggleCardMenu('upload')"
        >
          <span class="doc-home-card-icon is-upload">
            <CloudUpload :size="20" />
          </span>
          <span class="doc-home-card-text">
            <strong>上传</strong>
            <small>上传本地文件</small>
          </span>
          <ChevronDown :size="15" class="doc-home-card-arrow" />
        </button>
        <div v-if="openActionMenu === 'upload'" class="doc-home-dropdown" role="menu">
          <button
            type="button"
            class="doc-home-dropdown-item"
            role="menuitem"
            @click="handleTriggerFileUpload"
          >
            <Upload :size="15" />
            <span>上传 Markdown / TXT 文件</span>
          </button>
          <button
            type="button"
            class="doc-home-dropdown-item"
            role="menuitem"
            @click="handleTriggerFolderUpload"
          >
            <FolderUp :size="15" />
            <span>上传本地文件夹</span>
          </button>
        </div>
      </div>

      <!-- 模板库卡片 -->
      <div class="doc-home-card-wrap" @click.stop>
        <button
          type="button"
          class="doc-home-quick-card"
          :aria-expanded="openActionMenu === 'template'"
          :disabled="backupBusy"
          @click="handleToggleCardMenu('template')"
        >
          <span class="doc-home-card-icon is-template">
            <LayoutTemplate :size="20" />
          </span>
          <span class="doc-home-card-text">
            <strong>模板库</strong>
            <small>选择模板快速新建</small>
          </span>
          <ChevronDown :size="15" class="doc-home-card-arrow" />
        </button>
        <div v-if="openActionMenu === 'template'" class="doc-home-dropdown" role="menu">
          <button
            type="button"
            class="doc-home-dropdown-item"
            role="menuitem"
            @click="handleCreateTemplateDoc('weekly')"
          >
            <FileText :size="15" />
            <span>工作周报模板</span>
          </button>
          <button
            type="button"
            class="doc-home-dropdown-item"
            role="menuitem"
            @click="handleCreateTemplateDoc('meeting')"
          >
            <FileText :size="15" />
            <span>会议纪要模板</span>
          </button>
        </div>
      </div>
    </div>

    <!-- 页签导航与右侧筛选、排序、视图切换栏 -->
    <div class="doc-home-toolbar">
      <div class="doc-home-tabs" role="tablist" aria-label="文档分类页签">
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'recent'"
          :class="['doc-home-tab', { 'is-active': activeTab === 'recent' }]"
          @click="handleSelectTab('recent')"
        >
          最近访问
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'all'"
          :class="['doc-home-tab', { 'is-active': activeTab === 'all' }]"
          @click="handleSelectTab('all')"
        >
          全部文档
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'pinned'"
          :class="['doc-home-tab', { 'is-active': activeTab === 'pinned' }]"
          @click="handleSelectTab('pinned')"
        >
          置顶文档
        </button>
      </div>

      <div class="doc-home-tools">
        <button
          type="button"
          :class="['doc-home-tool-btn', { 'is-active': filterOpen || hasActiveFilter }]"
          @click="filterOpen = !filterOpen"
        >
          <Filter :size="14" />
          <span>筛选</span>
        </button>
        <button
          type="button"
          class="doc-home-tool-btn"
          title="切换排序方式（最近访问 / 最近更新 / 创建时间 / 名称）"
          @click="handleCycleSortField"
        >
          <SlidersHorizontal :size="14" />
          <span>{{ sortFieldLabel }}</span>
        </button>
        <div class="doc-home-view-switch" role="group" aria-label="视图切换">
          <button
            type="button"
            :class="['doc-home-switch-btn', { 'is-active': viewMode === 'list' }]"
            title="列表视图"
            aria-label="列表视图"
            @click="viewMode = 'list'"
          >
            <List :size="15" />
          </button>
          <button
            type="button"
            :class="['doc-home-switch-btn', { 'is-active': viewMode === 'grid' }]"
            title="网格视图"
            aria-label="网格视图"
            @click="viewMode = 'grid'"
          >
            <LayoutGrid :size="15" />
          </button>
        </div>
      </div>
    </div>

    <!-- 可展开筛选栏 -->
    <div v-if="filterOpen" class="doc-home-filter-bar">
      <input
        v-model="keyword"
        type="search"
        class="doc-home-filter-input"
        placeholder="按文档标题、正文或目录名称筛选…"
        aria-label="按文档标题、正文或目录名称筛选"
      />
      <span v-if="contentSearchLoading" class="doc-home-search-hint">正文检索中…</span>
      <select
        v-model="folderFilterId"
        class="doc-home-filter-select"
        aria-label="按所属目录筛选"
      >
        <option value="">全部位置</option>
        <option value="__ROOT__">我的文档库（根目录）</option>
        <option v-for="option in folderOptions" :key="option.value" :value="option.value">
          {{ option.label }}
        </option>
      </select>
      <button
        v-if="hasActiveFilter"
        type="button"
        class="doc-home-tool-btn"
        @click="handleResetFilters"
      >
        重置
      </button>
    </div>

    <!-- 主内容区：列表视图 / 网格视图 / 空状态 -->
    <div class="doc-home-body">
      <div v-if="!visibleRowList.length" class="doc-home-empty">
        <p>{{ hasActiveFilter ? '没有符合筛选条件的文档' : activeTab === 'pinned' ? '暂无置顶文档，可在文档菜单中置顶常用文档' : '文档库还没有文档，点击上方「新建」开始写作' }}</p>
      </div>

      <!-- 飞书同款清爽表格列表视图 -->
      <div v-else-if="viewMode === 'list'" class="doc-home-table" role="table" aria-label="文档列表">
        <div class="doc-home-table-head" role="row">
          <button
            type="button"
            class="doc-home-col-title doc-home-sort-head"
            role="columnheader"
            @click="handleToggleSort('title')"
          >
            <span>标题</span>
            <ArrowDown v-if="sortField === 'title' && sortDirection === 'desc'" :size="13" />
            <ArrowUp v-else-if="sortField === 'title' && sortDirection === 'asc'" :size="13" />
          </button>
          <div class="doc-home-col-location" role="columnheader">位置</div>
          <button
            type="button"
            class="doc-home-col-time doc-home-sort-head"
            role="columnheader"
            @click="handleToggleSort('createdAt')"
          >
            <span>创建时间</span>
            <ArrowDown v-if="sortField === 'createdAt' && sortDirection === 'desc'" :size="13" />
            <ArrowUp v-else-if="sortField === 'createdAt' && sortDirection === 'asc'" :size="13" />
          </button>
          <button
            type="button"
            class="doc-home-col-time doc-home-sort-head"
            role="columnheader"
            @click="handleToggleSort(sortField === 'updatedAt' ? 'updatedAt' : 'visitedAt')"
          >
            <span>{{ sortField === 'updatedAt' ? '最近更新' : '最近访问' }}</span>
            <ArrowDown v-if="(sortField === 'visitedAt' || sortField === 'updatedAt') && sortDirection === 'desc'" :size="13" />
            <ArrowUp v-else-if="(sortField === 'visitedAt' || sortField === 'updatedAt') && sortDirection === 'asc'" :size="13" />
          </button>
          <div class="doc-home-col-action" role="columnheader" />
        </div>

        <div
          v-for="row in visibleRowList"
          :key="row.doc.id"
          class="doc-home-table-row"
          role="row"
          tabindex="0"
          @click="emit('select-doc', row.doc.id)"
          @keydown.enter="emit('select-doc', row.doc.id)"
        >
          <div class="doc-home-col-title" role="cell">
            <span class="doc-home-doc-icon">{{ row.doc.icon || '📄' }}</span>
            <OverflowTooltip
              class="doc-home-doc-name"
              :text="row.doc.title || '无标题文档'"
              placement="top"
            />
            <span v-if="row.isTemplate" class="doc-home-badge">模板</span>
            <Pin v-if="row.doc.pinned" :size="13" class="doc-home-pin-icon" title="已置顶" />
          </div>
          <div class="doc-home-col-location" role="cell" :title="row.locationPath">
            <Folder :size="13" class="doc-home-loc-icon" />
            <span>{{ row.locationPath }}</span>
          </div>
          <div class="doc-home-col-time" role="cell">
            {{ formatLarkHomeTime(row.doc.createdAt) }}
          </div>
          <div class="doc-home-col-time" role="cell">
            {{ formatLarkHomeTime(sortField === 'updatedAt' ? row.doc.updatedAt : row.visitedAt) }}
          </div>
          <div class="doc-home-col-action" role="cell">
            <button
              type="button"
              class="doc-home-row-more"
              title="更多操作"
              aria-label="更多操作"
              @click="handleOpenRowMenu(row.doc, $event)"
            >
              <MoreHorizontal :size="16" />
            </button>
          </div>
        </div>
      </div>

      <!-- 网格卡片视图 -->
      <div v-else class="doc-home-card-grid">
        <article
          v-for="row in visibleRowList"
          :key="row.doc.id"
          class="doc-home-doc-card"
          tabindex="0"
          @click="emit('select-doc', row.doc.id)"
          @keydown.enter="emit('select-doc', row.doc.id)"
        >
          <div class="doc-home-doc-card-top">
            <span class="doc-home-doc-icon is-large">{{ row.doc.icon || '📄' }}</span>
            <button
              type="button"
              class="doc-home-row-more"
              title="更多操作"
              aria-label="更多操作"
              @click="handleOpenRowMenu(row.doc, $event)"
            >
              <MoreHorizontal :size="16" />
            </button>
          </div>
          <div class="doc-home-doc-card-title">
            <span>{{ row.doc.title || '无标题文档' }}</span>
            <Pin v-if="row.doc.pinned" :size="12" class="doc-home-pin-icon" />
          </div>
          <div class="doc-home-doc-card-meta">
            <span>{{ row.locationPath }}</span>
            <span>{{ formatLarkHomeTime(sortField === 'updatedAt' ? row.doc.updatedAt : row.visitedAt) }}</span>
          </div>
        </article>
      </div>
    </div>

    <!-- 行尾更多操作上下文菜单 -->
    <ContextMenu
      v-if="rowContextMenu"
      :x="rowContextMenu.x"
      :y="rowContextMenu.y"
      :items="rowContextMenu.items"
      @close="rowContextMenu = null"
    />
  </section>
</template>

<style scoped>
.doc-home-page { /* 主页全高纵向弹性布局。 */
  display: flex; /* 纵向分布顶栏、快捷卡片、页签栏与列表。 */
  flex-direction: column; /* 垂直排列。 */
  height: 100%; /* 占满主内容区高度。 */
  min-width: 0; /* 防止表格撑宽父容器。 */
  background: var(--bg-page); /* 跟随主题主画布底色。 */
  color: var(--text-primary); /* 主题主文字色。 */
  padding: 20px 32px 24px 32px; /* 飞书同款舒展留白。 */
  overflow: hidden; /* 内部列表区独立滚动。 */
}

.doc-home-header { /* 顶栏标题与右侧图标。 */
  display: flex; /* 左右两端对齐。 */
  align-items: center; /* 垂直居中。 */
  justify-content: space-between; /* 两端分布。 */
  margin-bottom: 18px; /* 与快捷卡片留白。 */
}

.doc-home-title { /* 大号主页标题。 */
  margin: 0; /* 清除默认外边距。 */
  font-size: 20px; /* 飞书主页标题字号。 */
  font-weight: 600; /* 半粗体。 */
  color: var(--text-primary); /* 主文字色。 */
}

.doc-home-header-actions { /* 右上角主题与设置按钮组。 */
  display: flex; /* 横向排布。 */
  align-items: center; /* 垂直居中。 */
  gap: 6px; /* 图标按钮间距。 */
}

.doc-home-icon-btn { /* 轻量圆形/圆角图标按钮。 */
  display: inline-flex; /* 居中图标。 */
  align-items: center; /* 垂直居中。 */
  justify-content: center; /* 水平居中。 */
  width: 32px; /* 按钮宽度。 */
  height: 32px; /* 按钮高度。 */
  border: none; /* 无边框。 */
  border-radius: 6px; /* 统一圆角。 */
  background: transparent; /* 透明底色。 */
  color: var(--text-secondary); /* 次要图标色。 */
  cursor: pointer; /* 指针反馈。 */
}

.doc-home-icon-btn:hover { /* 悬停浅灰底色。 */
  background: var(--bg-hover); /* 主题悬停色。 */
  color: var(--text-primary); /* 加深图标色。 */
}

.doc-home-quick-grid { /* 顶部三个快捷操作卡片横排。 */
  display: grid; /* 三列等宽布局。 */
  grid-template-columns: repeat(3, minmax(0, 260px)); /* 对齐飞书紧凑卡片宽度。 */
  gap: 14px; /* 卡片间距。 */
  margin-bottom: 24px; /* 与下方页签栏留出层次间距。 */
}

.doc-home-card-wrap { /* 卡片与下拉浮层定位容器。 */
  position: relative; /* 供下拉菜单绝对定位。 */
}

.doc-home-quick-card { /* 单个快捷入口卡片。 */
  width: 100%; /* 撑满网格列。 */
  display: flex; /* 横向排布图标、文案与下拉箭头。 */
  align-items: center; /* 垂直居中。 */
  gap: 12px; /* 内部元素间距。 */
  padding: 14px 16px; /* 舒适内边距。 */
  border: 1px solid var(--border-color); /* 细边框。 */
  border-radius: 10px; /* 飞书圆角卡片。 */
  background: var(--bg-surface); /* 主题卡片表面色。 */
  color: var(--text-primary); /* 主文字色。 */
  text-align: left; /* 左对齐文本。 */
  cursor: pointer; /* 可点击指针。 */
  transition: background-color 0.15s ease, border-color 0.15s ease; /* 平滑悬停反馈。 */
}

.doc-home-quick-card:hover { /* 悬停微亮高亮。 */
  background: var(--bg-hover); /* 主题悬停底色。 */
  border-color: var(--brand-primary); /* 品牌蓝轻边框反馈。 */
}

.doc-home-card-icon { /* 卡片左侧彩色图标徽章。 */
  display: inline-flex; /* 居中图标。 */
  align-items: center; /* 垂直居中。 */
  justify-content: center; /* 水平居中。 */
  width: 36px; /* 图标容器宽。 */
  height: 36px; /* 图标容器高。 */
  border-radius: 8px; /* 圆角底框。 */
  flex-shrink: 0; /* 不被挤压。 */
}

.doc-home-card-icon.is-create { /* 新建卡片蓝色图标。 */
  background: var(--bg-active); /* 品牌淡蓝底色。 */
  color: var(--brand-primary); /* 品牌蓝图标色。 */
}

.doc-home-card-icon.is-upload { /* 上传卡片橙色图标。 */
  background: var(--bg-code); /* 浅灰柔和底色。 */
  color: var(--warning-color); /* 强调橙色。 */
}

.doc-home-card-icon.is-template { /* 模板库卡片图标。 */
  background: var(--bg-code); /* 浅灰柔和底色。 */
  color: var(--success-color); /* 绿色系区分。 */
}

.doc-home-card-text { /* 标题与副标题纵向排布。 */
  display: flex; /* 纵向排列。 */
  flex-direction: column; /* 垂直方向。 */
  gap: 2px; /* 标题与副标题微距。 */
  flex: 1; /* 占满剩余宽度。 */
  min-width: 0; /* 允许文本收缩。 */
}

.doc-home-card-text strong { /* 卡片主标题。 */
  font-size: 14px; /* 清晰正文字号。 */
  font-weight: 600; /* 半粗体。 */
  color: var(--text-primary); /* 主文字色。 */
}

.doc-home-card-text small { /* 卡片副标题说明。 */
  font-size: 12px; /* 辅助字号。 */
  color: var(--text-secondary); /* 次要文字色。 */
  white-space: nowrap; /* 单行展示。 */
  overflow: hidden; /* 隐藏溢出。 */
  text-overflow: ellipsis; /* 省略号。 */
}

.doc-home-card-arrow { /* 卡片右侧下拉箭头。 */
  color: var(--text-muted); /* 弱化图标色。 */
  flex-shrink: 0; /* 不压缩。 */
}

.doc-home-dropdown { /* 快捷卡片下拉菜单。 */
  position: absolute; /* 相对卡片容器定位。 */
  top: calc(100% + 6px); /* 卡片下方留白 6 像素。 */
  left: 0; /* 左对齐。 */
  min-width: 210px; /* 保证菜单文字单行显示。 */
  padding: 6px; /* 菜单内边距。 */
  border: 1px solid var(--border-color); /* 主题边框。 */
  border-radius: 8px; /* 浮层圆角。 */
  background: var(--bg-surface); /* 主题浮层底色。 */
  box-shadow: var(--shadow-popup); /* 主题浮层阴影。 */
  z-index: 60; /* 浮于列表之上。 */
  display: flex; /* 纵向排列菜单项。 */
  flex-direction: column; /* 垂直方向。 */
  gap: 2px; /* 项间距。 */
}

.doc-home-dropdown-item { /* 下拉菜单单项按钮。 */
  display: flex; /* 横向排布图标与文字。 */
  align-items: center; /* 垂直居中。 */
  gap: 8px; /* 图标文字间距。 */
  width: 100%; /* 撑满菜单宽度。 */
  padding: 8px 10px; /* 舒适点击热区。 */
  border: none; /* 无边框。 */
  border-radius: 6px; /* 悬停圆角。 */
  background: transparent; /* 透明底色。 */
  color: var(--text-primary); /* 主文字色。 */
  font-size: 13px; /* 常规菜单字号。 */
  cursor: pointer; /* 指针反馈。 */
  text-align: left; /* 左对齐。 */
}

.doc-home-dropdown-item:hover { /* 悬停底色。 */
  background: var(--bg-hover); /* 主题悬停色。 */
}

.doc-home-toolbar { /* 页签栏与右侧工具栏容器。 */
  display: flex; /* 左右排布。 */
  align-items: center; /* 垂直居中。 */
  justify-content: space-between; /* 两端对齐。 */
  gap: 12px; /* 最小间距。 */
  border-bottom: 1px solid var(--border-color); /* 底部细分割线。 */
  margin-bottom: 8px; /* 与表格表头间距。 */
}

.doc-home-tabs { /* 左侧页签组。 */
  display: flex; /* 横向排布。 */
  align-items: center; /* 垂直居中。 */
  gap: 20px; /* 页签间距。 */
}

.doc-home-tab { /* 单个页签按钮。 */
  position: relative; /* 供底部蓝线指示条定位。 */
  padding: 8px 2px 10px 2px; /* 上下留白。 */
  border: none; /* 无边框。 */
  background: transparent; /* 透明底色。 */
  color: var(--text-secondary); /* 未激活次要文字色。 */
  font-size: 14px; /* 页签字号。 */
  font-weight: 500; /* 中等字重。 */
  cursor: pointer; /* 指针反馈。 */
}

.doc-home-tab:hover { /* 悬停加深文字。 */
  color: var(--text-primary); /* 主文字色。 */
}

.doc-home-tab.is-active { /* 激活页签品牌蓝文字。 */
  color: var(--brand-primary); /* 飞书蓝色高亮。 */
  font-weight: 600; /* 激活加粗。 */
}

.doc-home-tab.is-active::after { /* 激活页签底部指示条。 */
  content: ''; /* 伪元素线条。 */
  position: absolute; /* 贴合底部分割线。 */
  left: 0; /* 左侧对齐。 */
  right: 0; /* 右侧对齐。 */
  bottom: -1px; /* 压在分割线上。 */
  height: 2px; /* 线条高度。 */
  border-radius: 2px; /* 轻微圆角。 */
  background: var(--brand-primary); /* 品牌蓝色。 */
}

.doc-home-tools { /* 右侧筛选、排序与视图切换组。 */
  display: flex; /* 横向排布。 */
  align-items: center; /* 垂直居中。 */
  gap: 8px; /* 控件间距。 */
  padding-bottom: 6px; /* 与页签底部视觉齐平。 */
}

.doc-home-tool-btn { /* 筛选与排序按钮。 */
  display: inline-flex; /* 横向排布图标与文字。 */
  align-items: center; /* 垂直居中。 */
  gap: 5px; /* 图标与文字间距。 */
  height: 28px; /* 紧凑高度。 */
  padding: 0 9px; /* 左右留白。 */
  border: none; /* 无边框。 */
  border-radius: 6px; /* 圆角。 */
  background: transparent; /* 默认透明。 */
  color: var(--text-secondary); /* 次要文字色。 */
  font-size: 13px; /* 辅助工具字号。 */
  cursor: pointer; /* 指针反馈。 */
}

.doc-home-tool-btn:hover { /* 悬停底色。 */
  background: var(--bg-hover); /* 主题悬停色。 */
  color: var(--text-primary); /* 主文字色。 */
}

.doc-home-tool-btn.is-active { /* 筛选生效高亮态。 */
  background: var(--bg-active); /* 浅蓝激活底色。 */
  color: var(--brand-primary); /* 品牌主色。 */
}

.doc-home-view-switch { /* 列表/网格分段切换框。 */
  display: inline-flex; /* 横向并排。 */
  align-items: center; /* 垂直居中。 */
  padding: 2px; /* 内边距。 */
  border: 1px solid var(--border-color); /* 细边框。 */
  border-radius: 6px; /* 圆角。 */
  background: var(--bg-sidebar); /* 浅层分段底色。 */
}

.doc-home-switch-btn { /* 单个视图切换图标按钮。 */
  display: inline-flex; /* 居中图标。 */
  align-items: center; /* 垂直居中。 */
  justify-content: center; /* 水平居中。 */
  width: 26px; /* 固定宽度。 */
  height: 24px; /* 固定高度。 */
  border: none; /* 无边框。 */
  border-radius: 4px; /* 小圆角。 */
  background: transparent; /* 默认透明。 */
  color: var(--text-secondary); /* 次要图标色。 */
  cursor: pointer; /* 指针反馈。 */
}

.doc-home-switch-btn.is-active { /* 激活视图按钮。 */
  background: var(--bg-surface); /* 主题表面底色。 */
  color: var(--brand-primary); /* 品牌蓝色。 */
}

.doc-home-filter-bar { /* 展开后的轻量筛选条。 */
  display: flex; /* 横向排布输入框与下拉框。 */
  align-items: center; /* 垂直居中。 */
  gap: 10px; /* 控件间距。 */
  padding: 8px 0 12px 0; /* 上下留白。 */
}

.doc-home-filter-input,
.doc-home-filter-select { /* 筛选输入与选择控件样式。 */
  height: 32px; /* 统一控件高度。 */
  padding: 0 10px; /* 左右内边距。 */
  border: 1px solid var(--border-color); /* 主题边框。 */
  border-radius: 6px; /* 统一圆角。 */
  background: var(--bg-surface); /* 主题表面底色。 */
  color: var(--text-primary); /* 主文字色。 */
  font-size: 13px; /* 常规字号。 */
}

.doc-home-filter-input { /* 关键词输入框宽度。 */
  width: 240px; /* 适中搜索框宽度。 */
}

.doc-home-body { /* 主列表滚动容器。 */
  flex: 1; /* 占据剩余全部视口高度。 */
  overflow-y: auto; /* 内部纵向滚动。 */
  min-height: 0; /* 防止 Flex 子项撑开滚动容器。 */
}

.doc-home-empty { /* 空状态居中提示。 */
  display: flex; /* 居中排布。 */
  align-items: center; /* 垂直居中。 */
  justify-content: center; /* 水平居中。 */
  height: 220px; /* 视觉留白高度。 */
  color: var(--text-muted); /* 弱化提示文字色。 */
  font-size: 14px; /* 提示字号。 */
}

.doc-home-table { /* 飞书同款清爽文档表格。 */
  display: flex; /* 纵向排列行。 */
  flex-direction: column; /* 垂直方向。 */
}

.doc-home-table-head,
.doc-home-table-row { /* 表头与数据行共享列网格。 */
  display: grid; /* 5 列对齐。 */
  grid-template-columns: minmax(220px, 2.6fr) minmax(130px, 1.2fr) minmax(120px, 0.9fr) minmax(120px, 0.9fr) 44px; /* 对齐飞书列宽比例。 */
  align-items: center; /* 垂直居中。 */
  gap: 12px; /* 列间距。 */
  padding: 0 12px; /* 行左右留白。 */
}

.doc-home-table-head { /* 表格列头行。 */
  height: 36px; /* 紧凑表头高度。 */
  font-size: 12px; /* 列头辅助字号。 */
  color: var(--text-muted); /* 弱化表头色。 */
  border-bottom: 1px solid var(--border-color); /* 表头底线。 */
}

.doc-home-sort-head { /* 可点击排序的列头按钮。 */
  display: inline-flex; /* 横向排布文字与箭头。 */
  align-items: center; /* 垂直居中。 */
  gap: 4px; /* 间距。 */
  padding: 0; /* 无内边距。 */
  border: none; /* 无边框。 */
  background: transparent; /* 透明底色。 */
  color: var(--text-muted); /* 继承弱化色。 */
  font-size: 12px; /* 同表头字号。 */
  cursor: pointer; /* 可点击提示。 */
}

.doc-home-sort-head:hover { /* 悬停加深。 */
  color: var(--text-primary); /* 主文字色。 */
}

.doc-home-table-row { /* 单条文档数据行。 */
  height: 52px; /* 飞书同款舒展行高。 */
  border-bottom: 1px solid var(--border-color); /* 淡细行分隔线。 */
  border-radius: 6px; /* 悬停柔和圆角。 */
  cursor: pointer; /* 整行可点击打开。 */
  transition: background-color 0.12s ease; /* 悬停过渡。 */
}

.doc-home-table-row:hover { /* 悬停行高亮。 */
  background: var(--bg-hover); /* 主题悬停色。 */
}

.doc-home-col-title { /* 标题列布局。 */
  display: flex; /* 横向排布图标、标题与徽章。 */
  align-items: center; /* 垂直居中。 */
  gap: 10px; /* 元素间距。 */
  min-width: 0; /* 允许长标题省略。 */
}

.doc-home-doc-icon { /* 文档图标。 */
  font-size: 17px; /* 清晰图标大小。 */
  flex-shrink: 0; /* 固定宽度。 */
}

.doc-home-doc-icon.is-large { /* 网格卡片大号图标。 */
  font-size: 24px; /* 卡片视觉焦点。 */
}

.doc-home-doc-name { /* 文档标题文本。 */
  font-size: 14px; /* 正文字号。 */
  color: var(--text-primary); /* 主文字色。 */
  overflow: hidden; /* 隐藏溢出。 */
  text-overflow: ellipsis; /* 省略号。 */
  white-space: nowrap; /* 单行展示。 */
}

.doc-home-badge { /* 模板文档徽章。 */
  padding: 1px 6px; /* 紧凑内边距。 */
  border-radius: 4px; /* 小圆角。 */
  background: var(--bg-active); /* 品牌淡蓝底色。 */
  color: var(--brand-primary); /* 品牌蓝色。 */
  font-size: 11px; /* 小号标签字号。 */
  flex-shrink: 0; /* 不压缩。 */
}

.doc-home-pin-icon { /* 置顶绿色图钉图标（呼应飞书参考图）。 */
  color: var(--success-color); /* 使用主题绿色。 */
  flex-shrink: 0; /* 不压缩。 */
}

.doc-home-col-location { /* 位置列布局。 */
  display: flex; /* 横向排布图标与路径。 */
  align-items: center; /* 垂直居中。 */
  gap: 6px; /* 间距。 */
  min-width: 0; /* 允许路径省略。 */
  font-size: 13px; /* 辅助字号。 */
  color: var(--text-secondary); /* 次要文字色。 */
}

.doc-home-col-location span { /* 位置文本省略。 */
  overflow: hidden; /* 隐藏溢出。 */
  text-overflow: ellipsis; /* 省略号。 */
  white-space: nowrap; /* 单行。 */
}

.doc-home-loc-icon { /* 位置文件夹小图标。 */
  color: var(--text-muted); /* 弱化图标色。 */
  flex-shrink: 0; /* 不压缩。 */
}

.doc-home-col-time { /* 时间列样式。 */
  font-size: 13px; /* 辅助字号。 */
  color: var(--text-secondary); /* 次要文字色。 */
  white-space: nowrap; /* 单行不折行。 */
}

.doc-home-col-action { /* 行尾操作列右对齐。 */
  display: flex; /* 居中按钮。 */
  justify-content: flex-end; /* 靠右对齐。 */
}

.doc-home-row-more { /* 行尾三个点操作按钮。 */
  display: inline-flex; /* 居中图标。 */
  align-items: center; /* 垂直居中。 */
  justify-content: center; /* 水平居中。 */
  width: 28px; /* 固定宽高。 */
  height: 28px; /* 固定高度。 */
  border: none; /* 无边框。 */
  border-radius: 6px; /* 圆角。 */
  background: transparent; /* 默认透明。 */
  color: var(--text-muted); /* 弱化图标色。 */
  cursor: pointer; /* 指针反馈。 */
}

.doc-home-row-more:hover { /* 悬停高亮。 */
  background: var(--bg-active); /* 浅蓝底色。 */
  color: var(--brand-primary); /* 品牌蓝图标。 */
}

.doc-home-card-grid { /* 网格卡片视图布局。 */
  display: grid; /* 响应式多列网格。 */
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); /* 自动填充列数。 */
  gap: 14px; /* 卡片间距。 */
  padding: 12px 2px; /* 上下留白。 */
}

.doc-home-doc-card { /* 单篇文档网格卡片。 */
  display: flex; /* 纵向排布图标、标题与元信息。 */
  flex-direction: column; /* 垂直方向。 */
  gap: 10px; /* 内部行距。 */
  padding: 14px 16px; /* 卡片内边距。 */
  border: 1px solid var(--border-color); /* 主题边框。 */
  border-radius: 10px; /* 圆角卡片。 */
  background: var(--bg-surface); /* 主题表面底色。 */
  cursor: pointer; /* 整卡可点击打开。 */
  transition: border-color 0.15s ease, background-color 0.15s ease; /* 悬停平滑反馈。 */
}

.doc-home-doc-card:hover { /* 卡片悬停态。 */
  border-color: var(--brand-primary); /* 品牌蓝轻边框。 */
  background: var(--bg-hover); /* 悬停底色。 */
}

.doc-home-doc-card-top { /* 卡片顶部图标与更多按钮。 */
  display: flex; /* 两端排布。 */
  align-items: center; /* 垂直居中。 */
  justify-content: space-between; /* 左右分布。 */
}

.doc-home-doc-card-title { /* 卡片标题行。 */
  display: flex; /* 横向排布标题与置顶图标。 */
  align-items: center; /* 垂直居中。 */
  gap: 6px; /* 间距。 */
  font-size: 14px; /* 正文字号。 */
  font-weight: 500; /* 中等字重。 */
  color: var(--text-primary); /* 主文字色。 */
}

.doc-home-doc-card-title span { /* 标题溢出省略。 */
  overflow: hidden; /* 隐藏溢出。 */
  text-overflow: ellipsis; /* 省略号。 */
  white-space: nowrap; /* 单行。 */
}

.doc-home-doc-card-meta { /* 卡片底部位置与时间。 */
  display: flex; /* 两端排布。 */
  align-items: center; /* 垂直居中。 */
  justify-content: space-between; /* 左右分布。 */
  gap: 8px; /* 间距。 */
  font-size: 12px; /* 辅助字号。 */
  color: var(--text-secondary); /* 次要文字色。 */
}

@media (max-width: 960px) { /* 中窄屏自适应收起次要列。 */
  .doc-home-page {
    padding: 16px; /* 紧凑边距。 */
  }
  .doc-home-quick-grid {
    grid-template-columns: 1fr; /* 快捷卡片纵向堆叠。 */
  }
  .doc-home-table-head,
  .doc-home-table-row {
    grid-template-columns: minmax(160px, 1fr) minmax(100px, 0.7fr) 40px; /* 窄屏保留标题、位置与操作列。 */
  }
  .doc-home-col-time {
    display: none; /* 窄屏隐藏时间列避免挤压标题。 */
  }
}
</style>
