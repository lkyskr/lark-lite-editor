<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'; // 引入 Vue 组合式 API 与异步组件工具。
import { Database } from 'lucide-vue-next'; // 引入加载与连接异常屏图标。
import ActionButton from '@/components/common/ActionButton.vue'; // 引入公共操作按钮组件。
import AppRail from '@/components/layout/AppRail.vue'; // 引入最左侧一级应用导航栏。
import Sidebar from '@/components/documents/sidebar/Sidebar.vue'; // 引入知识库多层级目录侧边栏。
import DocumentWorkspace from '@/components/documents/editor/DocumentWorkspace.vue'; // 引入文档编辑主工作区组件。
import DocumentImport from '@/components/documents/modals/DocumentImport.vue'; // 全局拖入提示及确认弹窗始终挂载，覆盖所有工作区。
import TasksWorkspace from '@/components/tasks/TasksWorkspace.vue'; // 引入任务主工作区组件。
import ReminderToast from '@/components/tasks/modals/ReminderToast.vue'; // 引入右下角站内任务提醒浮窗。
import type { DocItem, DocumentBatchReqParams } from '@/types/document'; // 引入文档与批量操作类型定义。
import { fetchTrashApi } from '@/api/documentApi'; // 引入回收站查询接口供内部引用复核使用。
import { resolveDocRefTarget, type ParsedDocRef } from '@/features/documents/docRef'; // 引入内部引用解析工具。
import { useDocuments } from '@/features/documents/useDocuments'; // 引入文档会话与保存队列 Hook。
import { useOpenedDocs } from '@/features/documents/useOpenedDocs'; // 引入已打开历史栏与最近浏览 Hook。
import { useDocumentActions } from '@/features/documents/useDocumentActions'; // 引入文档领域业务动作 Hook。
import { useDocumentImport } from '@/features/documents/useDocumentImport'; // 引入全局文档与文件夹导入 Hook。
import { useDocumentExport, type DocumentExportFormat } from '@/features/documents/useDocumentExport'; // 引入 K11-K14 文档导出与下载编排 Hook。
import { htmlToMarkdown } from '@/features/documents/editor/markdown'; // 引入 Markdown 转换函数供「下载为 Markdown」复用。
import DocumentExportPanel from '@/components/documents/DocumentExportPanel.vue'; // 引入导出进度条、下载确认与任务面板。
import { useHistory } from '@/features/documents/history/useHistory'; // 引入历史版本管理 Hook。
import { useTrash } from '@/features/documents/trash/useTrash'; // 引入回收站管理 Hook。
import { useBackup } from '@/features/storage/useBackup'; // 引入本地备份与图库清理 Hook。
import { useTasks } from '@/features/tasks/useTasks'; // 引入任务与提醒状态 Hook。
import { TaskReminderScheduler } from '@/features/tasks/taskReminder'; // 引入工作区级任务提醒调度器。
import { loadReadingPreference, loadTheme, saveActiveDocId, saveReadingPreference, saveTheme } from '@/utils/preferences/storage'; // 引入界面偏好持久化工具。
import { isImeKey } from '@/utils/ui/keyboard'; // 引入输入法按键识别工具。
import { showMessage } from '@/utils/ui/message'; // 引入轻量消息提示胶囊。

// 窄屏宽度阈值断点（单位：像素）。
const NARROW_VIEWPORT_MEDIA_QUERY = '(max-width: 1024px)'; // 两侧面板同时占位会挤压正文的视口断点。

// 一级应用栏初始自动收窄宽度阈值（单位：像素）。
const RAIL_COMPACT_INIT_WIDTH = 1100; // 初始窗口窄于此值时默认窄栏展示。

// 任务截止时刻自动刷新周期（单位：毫秒）。
const TASK_CLOCK_INTERVAL_MS = 30_000; // 每 30 秒推进时间基准。

// 切换文档后等待编辑器渲染完成再定位章节的延迟（单位：毫秒）。
const HEADING_LOCATE_DELAY_MS = 100; // 留出编辑器挂载与渲染时间。

// 搜索命中切换文档后等待正文同步再高亮关键词的延迟（单位：毫秒）。
const SEARCH_LOCATE_DELAY_MS = 80; // 确保 setContent 完成后定位。

// 低频侧栏、页面与业务弹窗均按需异步加载，降低首屏脚本体积。
const TaskSidebar = defineAsyncComponent(() => import('@/components/tasks/TaskSidebar.vue')); // 首次切入任务模块时加载任务侧栏。
const ReminderCenterModal = defineAsyncComponent(() => import('@/components/tasks/modals/ReminderCenterModal.vue')); // 首次打开提醒中心时加载。
const TrashPage = defineAsyncComponent(() => import('@/components/documents/trash/TrashPage.vue')); // 首次打开回收站时加载。
const HistoryViewer = defineAsyncComponent(() => import('@/components/documents/history/HistoryViewer.vue')); // 首次打开历史记录时加载。
const GlobalSearchModal = defineAsyncComponent(() => import('@/components/documents/modals/GlobalSearchModal.vue')); // 首次打开全局搜索时加载。
const DocRefModal = defineAsyncComponent(() => import('@/components/documents/modals/DocRefModal.vue')); // 首次插入内部引用时加载。
const TemplateLibrary = defineAsyncComponent(() => import('@/components/documents/modals/TemplateLibrary.vue')); // 首次打开模板库时加载。
const DocumentTags = defineAsyncComponent(() => import('@/components/documents/editor/DocumentTags.vue')); // 首次打开标签筛选时加载。
const DocumentBatch = defineAsyncComponent(() => import('@/components/documents/modals/DocumentBatch.vue')); // 首次打开批量管理或目录导出时加载。
const BackupModal = defineAsyncComponent(() => import('@/components/documents/modals/BackupModal.vue')); // 首次打开备份管理时加载。
const ConflictModal = defineAsyncComponent(() => import('@/components/documents/modals/ConflictModal.vue')); // 发生多窗口冲突时按需加载。
const DraftRecoveryModal = defineAsyncComponent(() => import('@/components/documents/modals/DraftRecoveryModal.vue')); // 检测到未提交草稿时按需加载。
const PdfPreviewModal = defineAsyncComponent(() => import('@/components/documents/PdfPreviewModal.vue')); // K07 PDF 分页预览按需加载。

// -------------------- 跨模块工作区基础状态 --------------------

// 文档会话与按文档隔离的串行保存队列（整个应用生命周期唯一实例）。
const workspace = useDocuments(); // 初始化文档会话核心状态。
const { documents, activeDocId, draftCandidates, loadedContentIds, syncServerVersions, saveManager } = workspace; // 解构工作区共享状态。

// 首屏连接本地 SQLite 服务的加载态。
const initialLoading = ref(true); // 初始化为加载中。

// 首屏连接失败时的提示信息。
const loadError = ref<string | null>(null); // 连接正常时为空。

// 主工作区当前激活的一级视图模式（文档编辑 / 回收站 / 任务）。
const activeView = ref<'editor' | 'trash' | 'tasks'>('editor'); // 默认进入文档编辑页。

// 侧栏中最近点击的文件夹编号，用作下一次导入的默认目标目录。
const selectedFolderId = ref<string | null>(null); // 打开文档或切换模块后清空。

// 全局浅色/暗黑主题状态。
const theme = ref<'light' | 'dark'>(loadTheme()); // 读取持久化的主题偏好。

// 一级应用导航栏是否处于紧凑窄栏状态。
const railCompact = ref(typeof window !== 'undefined' ? window.innerWidth < RAIL_COMPACT_INIT_WIDTH : false); // 根据首屏宽度确定默认形态。

// 桌面端工作区阅读偏好开关。
const sidebarOpen = ref(loadReadingPreference('sidebar')); // 左侧目录及任务侧栏开关。
const outlineOpen = ref(loadReadingPreference('outline')); // 右侧文档大纲开关。
const wideReading = ref(loadReadingPreference('wide')); // 宽版正文开关。
const largeReading = ref(loadReadingPreference('large')); // 大号正文字号开关。

// 阅读偏好映射表，供统一开关函数读写与持久化。
const readingSwitchMap = {
  sidebar: sidebarOpen, // 左侧栏开关引用。
  outline: outlineOpen, // 右侧大纲开关引用。
  wide: wideReading, // 宽版正文开关引用。
  large: largeReading, // 大号正文开关引用。
};

// 窄屏文档编辑页的响应式媒体查询与临时抽屉状态。
const narrowQuery = window.matchMedia(NARROW_VIEWPORT_MEDIA_QUERY); // 监听视口宽度跨越断点。
const narrowViewport = ref(narrowQuery.matches); // 当前是否处于窄屏范围。
const currentDrawer = ref<'sidebar' | 'outline' | null>(null); // 窄屏下当前临时展开的抽屉面板。

// 仅在文档编辑页启用窄屏抽屉布局。
const narrowEditor = computed<boolean>(() => {
  return narrowViewport.value && activeView.value === 'editor'; // 窄屏且位于文档页时为真。
});

// 左侧目录栏实际可见状态（窄屏走临时抽屉，桌面端读持久偏好）。
const sidebarVisible = computed<boolean>(() => {
  return narrowEditor.value ? currentDrawer.value === 'sidebar' : sidebarOpen.value; // 同步目录与顶栏按钮。
});

// 右侧大纲面板实际可见状态（窄屏与目录互斥抽屉，桌面端读持久偏好）。
const outlineVisible = computed<boolean>(() => {
  return narrowEditor.value ? currentDrawer.value === 'outline' : outlineOpen.value; // 同步大纲与顶栏按钮。
});

// 子组件实例引用，用于跨模块命令调用。
const sidebarRef = ref<InstanceType<typeof Sidebar> | null>(null); // 持有目录侧栏实例供搜索定位。
const documentWorkspaceRef = ref<InstanceType<typeof DocumentWorkspace> | null>(null); // 持有文档工作区实例供快捷键与引用定位。

// 顶栏局部浮层与各业务弹窗显隐开关。
const failedPopoverVisible = ref(false); // 顶栏其他待同步文档浮层开关。
const moreMenuVisible = ref(false); // 顶栏更多操作菜单开关。
const trashFindBarStub = ref(false); // 兼容 useTrash 参数签名的查找条引用。
const globalSearchVisible = ref(false); // 全局搜索文档弹窗开关。
const docRefModalVisible = ref(false); // 插入文档与章节引用弹窗开关。
const templateLibraryVisible = ref(false); // 模板库弹窗开关。
const documentTagsVisible = ref(false); // 标签与组合筛选弹窗开关。
const batchVisible = ref(false); // 批量管理与目录导出弹窗开关。
const batchDefaultSelectedId = ref<string | null>(null); // 批量管理打开时的默认预选文件夹编号。

// 工作区级任务定时器与提醒调度器句柄。
let taskClockTimer: number | null = null; // 30 秒刷新任务截止基准时刻的定时器。
let taskReminderScheduler: TaskReminderScheduler | null = null; // 跨页面持续运行的任务提醒调度器。

// -------------------- 业务领域 Hook 装配 --------------------

// 左侧已打开文档历史栏与最近浏览管理器。
const openedDocs = useOpenedDocs(documents, activeDocId, activeView); // 绑定全量目录、激活 ID 与当前视图。

// 文档领域核心状态与动作管理器。
const documentActions = useDocumentActions({
  workspace, // 注入文档会话与保存队列。
  openedDocs, // 注入历史栏与最近浏览管理器。
  activeView, // 注入主视图模式。
  selectedFolderId, // 注入导入默认目录。
  failedPopoverVisible, // 注入待同步浮层开关。
  onCloseDrawer: handleCloseDrawer, // 切换文档时收起窄屏抽屉。
  onRefreshTrash: handleRefreshTrashItems, // 删除文档后若在回收站则刷新列表。
});

const {
  draftModalVisible, // 草稿恢复弹窗显隐状态。
  migrationIssue, // 旧版数据迁移异常状态。
  retryingMigration, // 旧版数据迁移重试态。
  activeDoc, // 当前激活文档对象。
  activeSaveSnapshot, // 当前文档保存快照。
  activeSaveLabel, // 当前文档保存文案。
  conflictContext, // 多窗口冲突上下文。
  otherIssueDocList, // 其他待同步文档列表。
  activeFolderList, // 正常文件夹列表。
  breadcrumbFolderList, // 当前文档面包屑路径链。
  documentRevision, // 文档修订签名。
  invalidateContentLoad, // 正文按需加载竞态失效方法。
  setDraftModalVisible, // 设置草稿弹窗显隐方法。
  setMigrationIssue, // 设置迁移异常状态方法。
  setConflictModalDocId, // 设置冲突弹窗文档编号方法。
  ensureDocContentLoaded, // 按需加载文档正文方法。
  getCompleteDocument, // 强制加载完整正文方法。
  initWorkspaceDocuments, // 首屏初始化文档与草稿方法。
  handleSelectDoc, // 切换打开文档方法。
  updateActiveDoc, // 乐观更新与入队保存方法。
  handleRetrySave, // 手动重试保存方法。
  handleLocateIssueDoc, // 定位异常文档方法。
  ensureCanLeaveEditor, // 离开编辑页保存校验方法。
  handleRestoreDraft, // 恢复草稿方法。
  handleDiscardDraft, // 丢弃草稿方法。
  handleRetryLegacyMigration, // 重试旧版数据迁移方法。
  handleConflictSaveAsCopy, // 冲突另存副本方法。
  handleConflictForceOverwrite, // 冲突强制覆盖方法。
  handleConflictUseServer, // 冲突采用服务端版本方法。
  handleCreateDoc, // 新建文档方法。
  handleCreateFolder, // 新建文件夹方法。
  handleRenameNode, // 重命名节点方法。
  handleDuplicateDoc, // 复制文档副本方法。
  handleMoveNode, // 拖拽移动节点方法。
  handleReorderNode, // 拖拽重排节点方法。
  handleDeleteDoc, // 删除文档或文件夹方法。
  handleBatchSubmit, // 批量移动或回收方法。
  handleTogglePin, // 切换置顶收藏方法。
  handleExportSpecificDoc, // 导出指定文档方法。
  handleExportCurrentMarkdown, // 导出当前文档方法。
  registerCreatedDocument, // 登记模板创建文档方法。
} = documentActions;

// 任务模块与提醒中心状态管理。
const {
  tasks, // 全量任务列表。
  taskLists, // 全量任务清单列表。
  taskScope, // 当前任务侧栏范围。
  taskSubTab, // 当前任务子页签（列表/仪表盘）。
  taskStatusFilter, // 任务状态筛选条件。
  taskGroupMode, // 任务分组模式。
  taskSearchQuery, // 任务搜索关键词。
  taskNowMs, // 任务当前时间基准（毫秒）。
  tasksWorkspaceRef, // 任务主工作区实例引用。
  reminderCenterOpen, // 提醒中心弹窗显隐状态。
  reminderInbox, // 提醒收件箱记录列表。
  desktopNotifPermission, // 桌面通知权限状态。
  activeToast, // 右下角站内提醒浮窗数据。
  unreadReminderCount, // 未读提醒数量。
  refreshTasksData, // 刷新任务与清单数据方法。
  handleSelectTaskScope, // 切换任务侧栏范围方法。
  handleCreateTaskList, // 新建任务清单方法。
  handleRenameTaskList, // 重命名任务清单方法。
  handleArchiveTaskList, // 归档任务清单方法。
  handleDeleteTaskList, // 删除任务清单方法。
  handleQuickCreateTask, // 快捷新建任务方法。
  handleInlineUpdateTask, // 行内更新任务方法。
  handleCreateAndAssignList, // 新建并指派清单方法。
  handleDeleteTask, // 删除任务方法。
  handleToggleTaskComplete, // 切换任务完成态方法。
  handleClaimedReminders, // 接收已触发到期提醒方法。
  markReminderReadLocal, // 本地标记提醒已读方法。
  handleOpenReminderTask, // 从提醒定位任务详情方法。
  handleCompleteTaskFromReminder, // 从提醒直接完成任务方法。
  handleSnoozeTaskFromReminder, // 从提醒延后 10 分钟方法。
  handleEnableDesktopNotification, // 请求开启桌面通知权限方法。
  handlePreviewReminderToast, // 预览站内提醒浮窗方法。
} = useTasks(activeView, handleSwitchAppModule);

// 文档历史版本管理。
const {
  hasOlder, // 是否存在更早历史版本。
  loadOlder, // 加载更早历史摘要分页。
  historyOpen, // 历史查看器弹窗显隐状态。
  historyVersions, // 当前文档历史版本列表。
  historyLoading, // 历史版本加载态。
  historyRestoring, // 历史版本还原执行态。
  handleOpenHistoryViewer, // 打开历史记录查看器方法。
  handleSaveManualVersion, // 另存为手动命名版本方法。
  handleRestoreHistoryVersion, // 还原指定历史版本方法。
} = useHistory(workspace, activeDoc, moreMenuVisible);

// 回收站子树管理。
const {
  trashItems, // 回收站全部已删除节点。
  trashBusy, // 回收站操作执行态。
  trashTopEntries, // 回收站顶层展示条目。
  handleOpenTrashPage, // 打开回收站页面方法。
  handleRestoreTrashItems, // 恢复回收站条目方法。
  handlePurgeTrashItems, // 彻底删除回收站条目方法。
} = useTrash(workspace, activeView, activeDoc, trashFindBarStub, failedPopoverVisible);

// 本地数据库备份与无引用图片清理管理。
const {
  handleImageCleanup, // 预览并清理无引用图片方法。
  backupModalOpen, // 备份与恢复弹窗显隐状态。
  backupList, // 本地备份校验列表。
  scheduleStatus, // 定时备份状态说明文案。
  backupBusy, // 备份恢复执行态。
  handleOpenBackupModal, // 打开备份与恢复弹窗方法。
  handleCreateBackup, // 创建完整热备份方法。
  handleRestoreBackup, // 校验并恢复备份方法。
} = useBackup(workspace, initialLoading, refreshTasksData, invalidateContentLoad, () => {
  return documentImport.importLoading.value; // 备份恢复与外部导入互斥。
});

// 全局文件与文件夹导入队列管理。
const documentImport = useDocumentImport({
  getDefaultParentId: () => { // 确定当前导入的默认目标目录。
    if (activeView.value !== 'editor') { // 非文档编辑页默认导入根目录。
      return null; // 返回根目录标识。
    }
    return selectedFolderId.value ?? activeDoc.value?.parentId ?? null; // 优先采用选中的文件夹，其次当前文档所在目录。
  },
  isBlocked: () => { // 首屏加载、连接异常或备份恢复期间禁止写入。
    return initialLoading.value || backupBusy.value || Boolean(loadError.value); // 返回阻塞标记。
  },
  onCreated: (doc) => { // 导入成功后登记新文档正文缓存与服务端版本基线。
    if (!documents.value.some((item) => item.id === doc.id)) { // 避免重复插入同一文档。
      documents.value = [doc, ...documents.value]; // 追加至目录头部。
      loadedContentIds.add(doc.id); // 导入文档已含完整正文。
      syncServerVersions([doc]); // 登记版本基线供后续乐观锁保存使用。
    }
  },
  onOpen: handleSelectDoc, // 导入完成后点击打开沿用标准文档切换流程。
});

// -------------------- 响应式监听 --------------------

// 切换一级视图模块时清除之前手动选中的导入目录。
watch(activeView, () => {
  selectedFolderId.value = null; // 避免跨模块残留旧文件夹选择。
});

// 当前激活文档变化时持久化刷新恢复偏好并记录访问历史。
watch(
  () => activeDoc.value?.id, // 监听当前文档编号变化。
  (docId) => { // 变化时同步偏好与访问记录。
    if (!docId) { // 空编号忽略。
      return; // 无效值退出。
    }
    saveActiveDocId(docId); // 记录刷新恢复的激活文档编号。
    openedDocs.recordDocVisit(docId); // 更新最近浏览与左侧历史栏顺序。
  },
);

// 主题状态变化时同步写入根 HTML 属性并持久化偏好。
watch(
  theme, // 监听浅色/暗黑主题切换。
  (nextTheme) => { // 立即生效并落盘。
    document.documentElement.setAttribute('data-theme', nextTheme); // 驱动 CSS 变量切换主题。
    saveTheme(nextTheme); // 持久化主题选择。
  },
  { immediate: true }, // 首屏立即应用主题避免闪烁。
);

// -------------------- 工作区交互协调 --------------------

/**
 * 关闭窄屏模式下的临时抽屉面板。
 */
function handleCloseDrawer(): void {
  currentDrawer.value = null; // 收起目录或大纲临时抽屉。
}

/**
 * 响应视口断点变化，更新窄屏状态并收起临时抽屉。
 * @param event 媒体查询变化事件。
 */
function handleViewportChange(event: MediaQueryListEvent): void {
  narrowViewport.value = event.matches; // 同步当前视口断点状态。
  currentDrawer.value = null; // 跨断点时重置临时抽屉防遮挡正文。
}

/**
 * 切换指定名称的工作区阅读偏好（窄屏下侧栏与大纲走临时抽屉不写偏好）。
 * @param name 偏好项键名。
 */
function handleToggleReading(name: keyof typeof readingSwitchMap): void {
  if (narrowEditor.value && (name === 'sidebar' || name === 'outline')) { // 窄屏文档页仅临时切换单一抽屉。
    currentDrawer.value = currentDrawer.value === name ? null : name; // 再次点击收起，切换另一侧互斥。
    return; // 不覆盖桌面端保存的面板偏好。
  }
  const targetSwitch = readingSwitchMap[name]; // 获取目标响应式开关。
  targetSwitch.value = !targetSwitch.value; // 反转开关状态。
  if (!saveReadingPreference(name, targetSwitch.value)) { // 存储失败时保留本次效果并温和提示。
    showMessage('阅读设置仅在本次打开期间生效', 'error'); // 不影响正常编辑与文档保存。
  }
}

/**
 * 切换浅色与暗黑界面主题。
 */
function handleToggleTheme(): void {
  theme.value = theme.value === 'light' ? 'dark' : 'light'; // 反转明暗主题。
}

/**
 * 刷新回收站列表，供删除文档后同步视图使用。
 */
async function handleRefreshTrashItems(): Promise<void> {
  trashItems.value = await fetchTrashApi(); // 拉取最新回收站节点列表。
}

/**
 * 记录侧栏中用户点击的文件夹，作为下一次导入的默认目标位置。
 * @param folderId 被点击的文件夹编号。
 */
function handleSelectImportFolder(folderId: string): void {
  selectedFolderId.value = folderId; // 仅更新默认导入目录，不打断当前文档编辑。
}

/**
 * 打开回收站页面前先收起文档编辑区的局部浮层。
 */
function handleEnterTrashPage(): void {
  documentWorkspaceRef.value?.closeEditorOverlays(); // 关闭文档内查找栏与反向链接弹窗。
  void handleOpenTrashPage(); // 切入回收站并刷新列表。
}

/**
 * 切换一级应用模块（云文档或任务），切出文档页前执行保存校验。
 * @param targetModule 目标一级模块标识。
 */
async function handleSwitchAppModule(targetModule: 'docs' | 'tasks'): Promise<void> {
  if (targetModule === 'docs') { // 切回云文档模块时恢复上次文档编辑视图。
    if (activeView.value === 'tasks') { // 仅从任务切回时切换到编辑页。
      activeView.value = 'editor'; // 恢复文档编辑视图。
    }
    return; // 结束切换。
  }
  if (activeView.value === 'tasks') { // 已在任务模块时忽略重复点击。
    return; // 无需处理。
  }
  if (!(await ensureCanLeaveEditor())) { // 文档保存失败或存在冲突时停留在原页。
    return; // 阻断切换保护数据。
  }
  documentWorkspaceRef.value?.closeEditorOverlays(); // 收起文档工作区查找栏与弹窗。
  failedPopoverVisible.value = false; // 收起待同步文档浮层。
  activeView.value = 'tasks'; // 切入任务工作区。
  taskNowMs.value = Date.now(); // 同步任务时间基准。
  if (taskLists.value.length === 0) { // 清单尚未加载时兜底补拉。
    void refreshTasksData(); // 异步刷新任务数据。
  }
}

/**
 * 从左侧应用栏打开“我的任务统计”快捷入口。
 */
async function handleRailOpenTaskStats(): Promise<void> {
  await handleSwitchAppModule('tasks'); // 先切入任务模块（含保存校验）。
  if (activeView.value !== 'tasks') { // 保存失败留在文档页时不修改任务页签。
    return; // 中止跳转。
  }
  taskScope.value = 'mine'; // 统计覆盖全部个人任务清单。
  taskSubTab.value = 'dashboard'; // 切换到统计仪表盘页签。
}

/**
 * 点击左侧历史栏中的文档，置顶并切回文档视图打开。
 * @param docId 目标文档编号。
 */
function handleRailOpenDoc(docId: string): void {
  openedDocs.recordOpenedDoc(docId); // 确保历史记录存在并置顶。
  handleSelectDoc(docId); // 切回文档编辑页并打开目标文档。
}

/**
 * 关闭左侧历史栏中的单条已打开文档记录。
 * @param docId 待关闭记录的文档编号。
 */
function handleRailCloseDoc(docId: string): void {
  openedDocs.handleCloseOpenedDoc(docId, handleSelectDoc); // 移除记录并按需切换至下一篇。
}

/**
 * 打开批量管理弹窗（不预选特定目录）。
 */
function handleOpenBatch(): void {
  batchDefaultSelectedId.value = null; // 清空默认预选目录。
  batchVisible.value = true; // 挂载批量管理弹窗。
}

/** 通过浏览器临时链接发起单文件下载并立即释放对象地址，无返回值。 */
function triggerBrowserFileDownload(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob); // 生成临时内存下载地址。
  const anchor = document.createElement('a'); // 创建隐藏下载链接。
  anchor.href = objectUrl; // 指向导出文件。
  anchor.download = fileName; // 设置文档标题与扩展名。
  document.body.appendChild(anchor); // 挂载到 DOM 以确保各浏览器触发下载。
  anchor.click(); // 发起浏览器下载。
  document.body.removeChild(anchor); // 移除临时节点。
  URL.revokeObjectURL(objectUrl); // 释放对象 URL 防止内存泄漏。
}

// 当前文档多格式导出控制器（K11-K14：导出进度、下载确认、PDF 预览与下载任务面板）。
const documentExport = useDocumentExport({
  loadCompleteDocument: getCompleteDocument, // 复用按需加载完整文档正文入口。
  convertMarkdown: htmlToMarkdown, // 复用现有 Markdown 转换逻辑与降级提示。
  triggerBrowserDownload: triggerBrowserFileDownload, // 浏览器默认下载管理器降级触发器。
  onMessage: (text, type) => { // 透传提示到工作区统一消息胶囊。
    showMessage(text, type); // 统一展示操作结果。
  },
});

/** 通过顶栏「下载为」二级菜单导出当前激活文档，format 为目标格式，无返回值。 */
function handleDownloadCurrentAs(format: DocumentExportFormat): void {
  if (!activeDoc.value) { // 无打开文档时忽略。
    return; // 防御空调用。
  }
  void documentExport.startExport(activeDoc.value, format); // 进入统一导出与下载确认流程。
}

/**
 * 打开文件夹导出弹窗，默认预选当前文档所在父目录。
 */
function handleOpenFolderExport(): void {
  batchDefaultSelectedId.value = activeDoc.value?.parentId ?? null; // 预选当前文档所在目录。
  batchVisible.value = true; // 复用批量管理弹窗执行 ZIP 导出。
}

/**
 * 关闭批量管理弹窗并清理预选状态。
 */
function handleCloseBatch(): void {
  batchVisible.value = false; // 卸载批量管理弹窗。
  batchDefaultSelectedId.value = null; // 清空预选目录编号。
}

/**
 * 执行批量移动或回收提交。
 * @param params 已确认的批量操作参数。
 */
async function handleSubmitBatchModal(params: DocumentBatchReqParams): Promise<void> {
  await handleBatchSubmit(params, handleCloseBatch); // 交由文档操作 Hook 执行并在完成后关闭弹窗。
}

/**
 * 打开标签与筛选弹窗。
 */
function handleOpenTags(): void {
  documentTagsVisible.value = true; // 按需挂载标签弹窗。
}

/**
 * 从标签筛选弹窗打开命中文档。
 * @param docId 命中的普通文档编号。
 */
function handleOpenTaggedDocument(docId: string): void {
  documentTagsVisible.value = false; // 卸载标签弹窗释放请求。
  handleSelectDoc(docId); // 复用文档切换流程。
}

/**
 * 打开模板库弹窗。
 */
function handleOpenTemplates(): void {
  templateLibraryVisible.value = true; // 按需挂载模板库弹窗。
}

/**
 * 处理模板库新建文档或保存模板完成回调。
 * @param created 新建的文档对象。
 * @param shouldOpen 是否立即打开新文档。
 */
function handleTemplateCreated(created: DocItem, shouldOpen: boolean): void {
  templateLibraryVisible.value = false; // 先释放模板库弹窗。
  registerCreatedDocument(created, shouldOpen); // 登记文档并按需切换打开。
}

/**
 * 响应斜杠命令或右键菜单事件打开文档引用选择器弹窗。
 */
function handleOpenDocRefPicker(): void {
  if (activeView.value !== 'editor') { // 仅在文档编辑页响应。
    return; // 非编辑视图忽略。
  }
  docRefModalVisible.value = true; // 打开内部引用选择弹窗。
}

/**
 * 将用户在引用弹窗中选中的内部链接插入当前编辑器光标处。
 * @param payload 内部链接地址与显示标签。
 */
function handleInsertDocRef(payload: { href: string; label: string }): void {
  docRefModalVisible.value = false; // 关闭引用选择弹窗。
  documentWorkspaceRef.value?.insertDocRef(payload); // 委托文档工作区写入编辑器。
}

/**
 * 点击正文中的内部文档或章节引用链接，按稳定编号跳转并按需定位章节。
 * @param target 解析后的内部引用目标。
 */
async function handleOpenDocRef(target: ParsedDocRef): Promise<void> {
  let resolved = resolveDocRefTarget(target, documents.value, trashItems.value); // 先基于内存数据解析目标状态。
  if (resolved.status === 'missing') { // 未在正常目录命中时拉取最新回收站以区分已回收与彻底删除。
    try { // 容错刷新回收站列表。
      const latestTrash = await fetchTrashApi(); // 请求最新回收站数据。
      trashItems.value = latestTrash; // 同步回收站状态。
      resolved = resolveDocRefTarget(target, documents.value, latestTrash); // 重新解析引用状态。
    } catch { // 网络异常时兜底按缺失提示。
      // 保留缺失状态。
    }
  }

  if (resolved.status === 'trashed') { // 目标已移入回收站时提示用户先恢复。
    showMessage(`引用的文档「${resolved.doc.title || '无标题文档'}」已移入回收站，恢复后即可跳转`, 'error'); // 明确提示原因。
    return; // 终止跳转。
  }

  if (resolved.status === 'missing') { // 目标已被彻底删除时提示无法跳转。
    showMessage('引用的目标文档已被删除，无法跳转', 'error'); // 明确提示原因。
    return; // 终止跳转。
  }

  handleSelectDoc(resolved.doc.id); // 按稳定编号切换打开目标文档。
  await ensureDocContentLoaded(resolved.doc.id, { forActiveSwitch: true }); // 确保目标文档正文已加载。

  if (!target.headingText) { // 未指定章节时结束。
    return; // 仅打开目标文档即可。
  }
  const wantedHeading = target.headingText; // 保存目标章节纯文本。
  const targetTitle = resolved.doc.title; // 保存目标文档标题。
  window.setTimeout(() => { // 等待编辑器渲染新文档正文后定位章节。
    documentWorkspaceRef.value?.locateHeading(wantedHeading, targetTitle); // 委托工作区滚动高亮目标标题。
  }, HEADING_LOCATE_DELAY_MS);
}

/**
 * 响应全局搜索命中点击：切换文档并等待正文加载后高亮定位首个命中关键词。
 * @param payload 命中文档编号与搜索关键词。
 */
async function handleSelectSearchHit(payload: { id: string; keyword: string }): Promise<void> {
  if (payload.id === activeDocId.value) { // 命中同一文档时单独恢复侧栏目录滚动位置。
    void sidebarRef.value?.locateActiveDoc(); // 定位侧栏条目。
  }
  handleSelectDoc(payload.id); // 切换打开目标文档。
  await ensureDocContentLoaded(payload.id, { forActiveSwitch: true }); // 确保完整正文已就绪。
  if (!payload.keyword) { // 无关键词时无需正文定位。
    return; // 结束处理。
  }
  window.setTimeout(() => { // 等待编辑器内容同步后高亮选中关键词。
    documentWorkspaceRef.value?.locateKeyword(payload.keyword); // 委托文档工作区执行定位。
  }, SEARCH_LOCATE_DELAY_MS);
}

/**
 * 从草稿恢复弹窗切换查看对应文档的服务端版本。
 * @param docId 目标文档编号。
 */
function handleViewDraftServerDoc(docId: string): void {
  handleSelectDoc(docId); // 切换到目标文档。
  setDraftModalVisible(false); // 关闭草稿恢复弹窗。
}

/**
 * 关闭右下角任务提醒浮窗，并在存在任务编号时本地标记已读。
 */
function handleCloseReminderToast(): void {
  const currentToast = activeToast.value; // 读取当前浮窗数据。
  if (currentToast?.taskId) { // 单条任务提醒关闭时同步标记已读。
    markReminderReadLocal(currentToast.taskId, currentToast.planVersion); // 消除未读红点。
  }
  activeToast.value = null; // 清空浮窗数据收起提示。
}

/**
 * 从批量提醒浮窗打开提醒中心弹窗。
 */
function handleOpenCenterFromToast(): void {
  activeToast.value = null; // 先收起站内浮窗。
  reminderCenterOpen.value = true; // 打开提醒中心弹窗。
}

/**
 * 重新加载页面以尝试重连本地 SQLite 服务。
 */
function handleReloadPage(): void {
  window.location.reload(); // 刷新当前窗口。
}

// -------------------- 全局事件与工作区生命周期 --------------------

/**
 * 页面关闭或刷新前冲刷未落盘修改，存在未同步内容或导入任务时拦截提醒。
 * @param event 浏览器卸载前事件。
 */
function handleBeforeUnload(event: BeforeUnloadEvent): void {
  if (saveManager.hasAnyUnsavedChanges() || documentImport.importLoading.value) { // 存在脏数据或导入任务时拦截离开。
    void saveManager.flushAll(); // 尽力触发异步冲刷保存。
    event.preventDefault(); // 触发浏览器默认离开确认提示。
    event.returnValue = ''; // 兼容旧版浏览器拦截协议。
  }
}

/**
 * 全局快捷键分发：Ctrl+Shift+F / Ctrl+K 搜索、Ctrl+F 查找、Ctrl+H 替换、Ctrl+S 立即保存。
 * @param event 键盘事件对象。
 */
function handleGlobalKeydown(event: KeyboardEvent): void {
  if (isImeKey(event)) { // 输入法选词期间不拦截任何快捷命令。
    return; // 交还给输入法处理。
  }
  const isMod = event.ctrlKey || event.metaKey; // 兼容 Windows Ctrl 与 macOS Command。
  if (!isMod) { // 非组合键直接忽略。
    return; // 结束分发。
  }
  const key = event.key.toLowerCase(); // 统一小写按键名。
  if ((key === 'f' && event.shiftKey) || key === 'k') { // 全局搜索快捷键按当前模块分流。
    event.preventDefault(); // 阻止浏览器默认行为。
    if (key === 'k' && activeView.value === 'tasks') { // 任务模块聚焦任务搜索框。
      void tasksWorkspaceRef.value?.focusSearch(); // 聚焦任务搜索输入框。
    } else { // 文档与回收站模块打开全局文档搜索弹窗。
      globalSearchVisible.value = true; // 打开全局搜索弹窗。
    }
    return; // 完成分发。
  }
  if (activeView.value !== 'editor') { // 以下快捷键仅在文档编辑页生效。
    return; // 非编辑页忽略。
  }
  if (key === 'f') { // Ctrl+F 打开查找栏并聚焦查找框。
    event.preventDefault(); // 拦截浏览器原生查找。
    documentWorkspaceRef.value?.openFindReplace(false); // 打开查找替换条。
  } else if (key === 'h') { // Ctrl+H 打开查找栏并聚焦替换框。
    event.preventDefault(); // 拦截浏览器原生历史页。
    documentWorkspaceRef.value?.openFindReplace(true); // 打开并聚焦替换框。
  } else if (key === 's') { // Ctrl+S 立即冲刷保存当前文档。
    event.preventDefault(); // 拦截浏览器保存网页弹窗。
    if (activeDoc.value) { // 存在激活文档时立即落盘。
      void saveManager.flush(activeDoc.value.id); // 提交当前文档待发修改。
    }
  }
}

// 挂载后启动全局监听、首屏加载文档目录与任务数据，并开启工作区级提醒调度。
onMounted(async () => {
  narrowQuery.addEventListener('change', handleViewportChange); // 监听视口宽度跨越断点。
  documentImport.start(); // 安装全局文件拖拽导入监听。
  window.addEventListener('beforeunload', handleBeforeUnload); // 注册关闭前未保存保护。
  window.addEventListener('keydown', handleGlobalKeydown); // 注册全局快捷键。
  window.addEventListener('lark:open-doc-ref', handleOpenDocRefPicker); // 注册编辑器斜杠命令引用选择事件。

  try { // 首屏并行或顺序初始化核心业务数据。
    await initWorkspaceDocuments(); // 加载目录元数据、旧版迁移、首篇正文与草稿检测。
    loadError.value = null; // 清除连接异常提示。
    await refreshTasksData(); // 拉取任务与清单数据。
    taskClockTimer = window.setInterval(() => { // 定时刷新任务时间基准。
      taskNowMs.value = Date.now(); // 跨截止时刻自动刷新列表与仪表盘。
    }, TASK_CLOCK_INTERVAL_MS);
    taskReminderScheduler = new TaskReminderScheduler({ // 启动工作区级任务提醒调度器。
      onClaimed: handleClaimedReminders, // 收到到期提醒时弹出站内浮窗并记录收件箱。
      onFocusTask: (taskId, planVersion) => { // 点击系统桌面通知时切入任务模块定位详情。
        void handleOpenReminderTask(taskId, planVersion); // 定位目标任务。
      },
    });
    taskReminderScheduler.start(); // 启动轮询并补查错过的提醒。
  } catch (err) { // 本地后端连接失败时给出友好提示。
    console.error('连接 SQLite 后端失败:', err); // 打印连接错误详情。
    loadError.value = '无法连接到本地 SQLite 服务（请确认已通过 npm run dev 启动前后端）'; // 展示可重连错误屏。
  } finally { // 结束首屏加载遮罩。
    initialLoading.value = false; // 允许渲染主工作区或错误屏。
  }
});

// 卸载前释放全部事件监听、定时器、提醒调度器、导入监听及保存队列。
onBeforeUnmount(() => {
  narrowQuery.removeEventListener('change', handleViewportChange); // 释放媒体查询监听。
  documentImport.dispose(); // 释放文件拖拽监听并隔离未完成导入。
  documentExport.dispose(); // 中止在途导出任务并释放暂存文件。
  window.removeEventListener('beforeunload', handleBeforeUnload); // 解绑离开拦截。
  window.removeEventListener('keydown', handleGlobalKeydown); // 解绑全局快捷键。
  window.removeEventListener('lark:open-doc-ref', handleOpenDocRefPicker); // 解绑引用选择事件。
  if (taskClockTimer !== null) { // 存在任务时钟定时器时清理。
    window.clearInterval(taskClockTimer); // 清除定时器防止泄漏。
  }
  taskReminderScheduler?.dispose(); // 停止工作区级提醒调度器。
  saveManager.dispose(); // 清理防抖保存队列定时器。
});
</script>

<template>
  <!-- 全局导入入口独立于加载态与当前视图，避免切换任务或回收站后拖入监听失效。 -->
  <DocumentImport
    :state="documentImport"
    :document-list="documents"
    @open-document="handleSelectDoc"
  />

  <!-- K12-K14 顶部导出进度、下载确认弹窗与右下角下载任务面板。 -->
  <DocumentExportPanel :state="documentExport" />

  <!-- K07 按需加载的 PDF 分页预览弹窗。 -->
  <PdfPreviewModal
    v-if="documentExport.pdfPreviewDoc.value"
    :title="documentExport.pdfPreviewDoc.value.title"
    :content="documentExport.pdfPreviewDoc.value.content"
    @close="documentExport.closePdfPreview"
    @printed="documentExport.recordPdfPrintInitiated"
  />

  <!-- 按需挂载的文档级模态弹窗。 -->
  <DocumentBatch
    v-if="batchVisible"
    :document-list="documents"
    :default-selected-id="batchDefaultSelectedId"
    :on-submit="handleSubmitBatchModal"
    :on-load="getCompleteDocument"
    @close="handleCloseBatch"
  />

  <DocumentTags
    v-if="documentTagsVisible && activeDoc"
    :source="activeDoc"
    :document-list="documents"
    @close="documentTagsVisible = false"
    @open="handleOpenTaggedDocument"
  />

  <TemplateLibrary
    v-if="templateLibraryVisible && activeDoc"
    :source="activeDoc"
    :document-list="documents"
    :on-load="getCompleteDocument"
    @created="handleTemplateCreated"
    @close="templateLibraryVisible = false"
  />

  <!-- 首屏加载态与连接失败兜底屏。 -->
  <div
    v-if="initialLoading"
    class="lark-status-screen"
  >
    <Database :size="28" />
    <span>正在连接本地 SQLite 数据库...</span>
  </div>

  <div
    v-else-if="loadError || !activeDoc"
    class="lark-status-screen is-error"
  >
    <Database :size="28" />
    <span>{{ loadError || '未能加载文档数据' }}</span>
    <ActionButton
      type="button"
      @click="handleReloadPage"
    >
      重新连接
    </ActionButton>
  </div>

  <!-- 工作区主壳层：仅窄屏文档编辑视图启用浮动面板布局。 -->
  <div
    v-else
    class="lark-app-shell"
    :class="{ 'is-narrow-editor': narrowEditor }"
    @click="moreMenuVisible = false"
  >
    <!-- 最左侧一级应用导航栏 -->
    <AppRail
      :active-module="activeView === 'tasks' ? 'tasks' : 'docs'"
      :active-doc-id="activeView === 'editor' ? activeDoc.id : ''"
      :is-task-stats-active="activeView === 'tasks' && taskSubTab === 'dashboard' && taskScope === 'mine'"
      :compact="narrowEditor || railCompact"
      :opened-docs="openedDocs.railOpenedDocList.value"
      @select-module="handleSwitchAppModule"
      @toggle-compact="railCompact = !railCompact"
      @open-doc="handleRailOpenDoc"
      @close-doc="handleRailCloseDoc"
      @close-all-docs="openedDocs.handleCloseAllOpenedDocs"
      @open-task-stats="handleRailOpenTaskStats"
    />

    <!-- 第二栏随当前一级模块切换：任务模式展示任务目录，文档与回收站展示知识库目录 -->
    <TaskSidebar
      v-if="activeView === 'tasks'"
      :is-open="sidebarOpen"
      :tasks="tasks"
      :lists="taskLists"
      :active-scope="taskScope"
      :now-ms="taskNowMs"
      @select-scope="handleSelectTaskScope"
      @create-list="handleCreateTaskList"
      @rename-list="handleRenameTaskList"
      @archive-list="handleArchiveTaskList"
      @delete-list="handleDeleteTaskList"
    />

    <Sidebar
      v-else
      ref="sidebarRef"
      :documents="documents"
      :active-doc-id="activeView === 'editor' ? activeDoc.id : ''"
      :is-open="sidebarVisible"
      :is-trash-active="activeView === 'trash'"
      @select-doc="handleSelectDoc"
      @select-folder="handleSelectImportFolder"
      @open-global-search="globalSearchVisible = true"
      @create-doc="handleCreateDoc"
      @create-folder="handleCreateFolder"
      @rename-node="handleRenameNode"
      @duplicate-doc="handleDuplicateDoc"
      @export-doc="handleExportSpecificDoc"
      @move-node="handleMoveNode"
      @reorder-node="handleReorderNode"
      @delete-doc="handleDeleteDoc"
      @toggle-pin="handleTogglePin"
      @open-trash="handleEnterTrashPage"
    />

    <!-- 第三栏主工作区：任务、回收站与文档编辑三态对称切换 -->
    <div class="lark-main-workspace">
      <TasksWorkspace
        v-if="activeView === 'tasks'"
        ref="tasksWorkspaceRef"
        v-model:active-tab="taskSubTab"
        v-model:status-filter="taskStatusFilter"
        v-model:group-mode="taskGroupMode"
        v-model:search-query="taskSearchQuery"
        :tasks="tasks"
        :lists="taskLists"
        :scope="taskScope"
        :now-ms="taskNowMs"
        :unread-reminder-count="unreadReminderCount"
        :sidebar-open="sidebarOpen"
        :theme="theme"
        @toggle-sidebar="handleToggleReading('sidebar')"
        @toggle-theme="handleToggleTheme"
        @open-reminder-center="reminderCenterOpen = true"
        @update-task="handleInlineUpdateTask"
        @create-and-assign-list="handleCreateAndAssignList"
        @delete-task="handleDeleteTask"
        @toggle-complete="handleToggleTaskComplete"
        @quick-create="handleQuickCreateTask"
      />

      <TrashPage
        v-else-if="activeView === 'trash'"
        :entries="trashTopEntries"
        :active-folders="activeFolderList"
        :busy="trashBusy"
        :sidebar-open="sidebarOpen"
        :theme="theme"
        @toggle-sidebar="handleToggleReading('sidebar')"
        @toggle-theme="handleToggleTheme"
        @restore-items="handleRestoreTrashItems"
        @purge-items="handlePurgeTrashItems"
      />

      <DocumentWorkspace
        v-else
        ref="documentWorkspaceRef"
        v-model:failed-popover-visible="failedPopoverVisible"
        v-model:more-menu-visible="moreMenuVisible"
        :active-doc="activeDoc"
        :breadcrumb-folder-list="breadcrumbFolderList"
        :active-save-snapshot="activeSaveSnapshot"
        :active-save-label="activeSaveLabel"
        :other-issue-doc-list="otherIssueDocList"
        :document-revision="documentRevision"
        :sidebar-visible="sidebarVisible"
        :outline-visible="outlineVisible"
        :wide-reading="wideReading"
        :large-reading="largeReading"
        :theme="theme"
        :backup-busy="backupBusy"
        :import-loading="documentImport.importLoading.value"
        :content-loaded="loadedContentIds.has(activeDoc.id)"
        :migration-issue="migrationIssue"
        :retrying-migration="retryingMigration"
        :draft-candidate-count="draftCandidates.length"
        :draft-modal-visible="draftModalVisible"
        @close-drawer="handleCloseDrawer"
        @toggle-sidebar="handleToggleReading('sidebar')"
        @toggle-outline="handleToggleReading('outline')"
        @toggle-wide="handleToggleReading('wide')"
        @toggle-large="handleToggleReading('large')"
        @toggle-theme="handleToggleTheme"
        @open-conflict="setConflictModalDocId($event)"
        @retry-save="handleRetrySave"
        @locate-issue-doc="handleLocateIssueDoc"
        @open-global-search="globalSearchVisible = true"
        @import-files="documentImport.openFiles($event)"
        @import-folder="documentImport.openFiles($event, true)"
        @export-markdown="handleExportCurrentMarkdown"
        @download-as="handleDownloadCurrentAs"
        @open-folder-export="handleOpenFolderExport"
        @open-batch="handleOpenBatch"
        @open-tags="handleOpenTags"
        @open-templates="handleOpenTemplates"
        @save-manual-version="handleSaveManualVersion"
        @open-history="handleOpenHistoryViewer"
        @open-backup="handleOpenBackupModal"
        @open-trash="handleEnterTrashPage"
        @retry-migration="handleRetryLegacyMigration"
        @dismiss-migration="setMigrationIssue(null)"
        @open-draft-modal="setDraftModalVisible(true)"
        @reload-content="ensureDocContentLoaded($event, { forActiveSwitch: true })"
        @update-doc="updateActiveDoc"
        @open-doc-ref="handleOpenDocRef"
        @request-insert-doc-ref="docRefModalVisible = true"
        @open-backlink-source="handleSelectDoc"
      />
    </div>

    <!-- 按需加载的草稿恢复、冲突处理、备份、历史、搜索、引用与提醒弹窗 -->
    <DraftRecoveryModal
      v-if="draftModalVisible && draftCandidates.length > 0"
      :candidate-list="draftCandidates"
      @close="setDraftModalVisible(false)"
      @view-server="handleViewDraftServerDoc"
      @restore="handleRestoreDraft"
      @discard="handleDiscardDraft"
    />

    <ConflictModal
      v-if="conflictContext"
      :local-doc="conflictContext.localDoc"
      :server-doc="conflictContext.serverDoc"
      @close="setConflictModalDocId(null)"
      @use-server="handleConflictUseServer"
      @save-as-copy="handleConflictSaveAsCopy"
      @force-overwrite="handleConflictForceOverwrite"
    />

    <BackupModal
      v-if="backupModalOpen"
      :backup-list="backupList"
      :schedule-status="scheduleStatus"
      :backup-busy="backupBusy"
      @close="backupModalOpen = false"
      @create="handleCreateBackup"
      @restore="handleRestoreBackup"
      @cleanup-images="handleImageCleanup"
    />

    <HistoryViewer
      v-if="historyOpen"
      :versions="historyVersions"
      :has-older="hasOlder"
      :is-loading="historyLoading"
      :is-restoring="historyRestoring"
      @older="loadOlder"
      @close="historyOpen = false"
      @restore="handleRestoreHistoryVersion"
      @save-manual-version="handleSaveManualVersion"
    />

    <GlobalSearchModal
      v-if="globalSearchVisible"
      :is-open="globalSearchVisible"
      :documents="documents"
      :recent-docs="openedDocs.recentBrowseDocList.value"
      @close="globalSearchVisible = false"
      @select-doc="handleSelectSearchHit"
    />

    <DocRefModal
      v-if="docRefModalVisible"
      :is-open="docRefModalVisible"
      :documents="documents"
      @close="docRefModalVisible = false"
      @insert="handleInsertDocRef"
    />

    <ReminderCenterModal
      v-if="reminderCenterOpen"
      :is-open="reminderCenterOpen"
      :tasks="tasks"
      :inbox="reminderInbox"
      :now-ms="taskNowMs"
      :desktop-permission="desktopNotifPermission"
      @close="reminderCenterOpen = false"
      @enable-desktop="handleEnableDesktopNotification"
      @open-task="handleOpenReminderTask"
      @complete-task="handleCompleteTaskFromReminder"
      @snooze-task="handleSnoozeTaskFromReminder"
      @preview-toast="handlePreviewReminderToast"
    />

    <ReminderToast
      v-if="activeToast"
      :toast="activeToast"
      @open-task="handleOpenReminderTask"
      @complete-task="handleCompleteTaskFromReminder"
      @snooze-task="handleSnoozeTaskFromReminder"
      @open-center="handleOpenCenterFromToast"
      @close="handleCloseReminderToast"
    />
  </div>
</template>
