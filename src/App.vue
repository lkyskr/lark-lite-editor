<script setup lang="ts">
import ActionButton from './components/common/ActionButton.vue'; // 复用原生操作按钮和焦点样式。
import { isImeKey } from './utils/ui/keyboard'; // 识别输入法正在处理的按键，避免误触发编辑命令。
import { showMessage } from './utils/ui/message'; // 引入统一胶囊，展示备份和回收站结果。
import { showPrompt, showConfirm, showAlert } from './utils/ui/dialog'; // 引入统一样式的异步弹窗，等待用户选择后继续原有操作。
import { defineAsyncComponent, computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'; // 引入 Vue 组合式 API
import type { Editor } from '@tiptap/vue-3'; // 引入 TipTap 编辑器类型
import { PanelLeft, ListTree, Download, Upload, Sun, Moon, CheckCircle2, Clock, Loader2, AlertTriangle, FileWarning, Database, HardDrive, Trash2, Search, History, BookmarkPlus, MoreHorizontal, ChevronRight, Link2 } from 'lucide-vue-next'; // Link2 用于反向链接入口，其余图标沿用既有工具栏。
import Sidebar from './components/documents/sidebar/Sidebar.vue'; // 引入多层级目录树侧边栏
import AppRail from './components/layout/AppRail.vue'; // 引入最左侧一级应用导航栏
import DocumentImport from './components/documents/modals/DocumentImport.vue'; // 全局拖入提示及确认弹窗始终挂载，覆盖所有工作区。
import { useDocumentImport } from './features/documents/useDocumentImport'; // 全局导入队列独立管理文件及写入状态。
const TaskSidebar = defineAsyncComponent(() => import('./components/tasks/TaskSidebar.vue')); // 首次显示时再加载 TaskSidebar，后续复用模块。
import TasksWorkspace from './components/tasks/TasksWorkspace.vue'; // 引入任务主工作区（列表与仪表盘）
const ReminderCenterModal = defineAsyncComponent(() => import('./components/tasks/modals/ReminderCenterModal.vue')); // 首次显示时再加载 ReminderCenterModal，后续复用模块。
import OutlinePanel from './components/documents/editor/OutlinePanel.vue'; // 引入右侧大纲面板
import LarkEditor from './components/documents/editor/LarkEditor.vue'; // 引入核心文档画布
import FindReplaceBar from './components/documents/editor/FindReplaceBar.vue'; // 引入文档内查找替换条（E01）
const TrashPage = defineAsyncComponent(() => import('./components/documents/trash/TrashPage.vue')); // 首次显示时再加载 TrashPage，后续复用模块。
const HistoryViewer = defineAsyncComponent(() => import('./components/documents/history/HistoryViewer.vue')); // 首次显示时再加载 HistoryViewer，后续复用模块。
const GlobalSearchModal = defineAsyncComponent(() => import('./components/documents/modals/GlobalSearchModal.vue')); // 首次显示时再加载 GlobalSearchModal，后续复用模块。
const DocRefModal = defineAsyncComponent(() => import('./components/documents/modals/DocRefModal.vue')); // 首次显示时再加载 DocRefModal，后续复用模块。
const BacklinksModal = defineAsyncComponent(() => import('./components/documents/modals/BacklinksModal.vue')); // 反向链接界面按需加载，关闭后释放后台更新。
/** 无参异步加载模板窗口，返回组件模块，加载错误由 Vue 异步组件处理。 */
const TemplateLibrary = defineAsyncComponent(() => {
  return import('./components/documents/modals/TemplateLibrary.vue'); // 首次进入模板库才加载选择与保存界面。
});
import type { DocItem, OutlineHeading } from './types/document'; // 引入类型定义
import { resolveDocRefTarget, type ParsedDocRef } from './features/documents/docRef'; // 引入内部引用目标解析工具（M09）
import { TaskReminderScheduler } from './features/tasks/taskReminder'; // 引入任务提醒调度工具
import { loadActiveDocId, loadTheme, saveActiveDocId, saveTheme } from './utils/preferences/storage'; // 引入界面偏好工具
import { loadReadingPreference, saveReadingPreference } from './utils/preferences/storage'; // 读取和保存工作区阅读开关。
import { MoveHorizontal, Type } from 'lucide-vue-next'; // 分别标识宽版正文和大字号开关。
import { Tags } from 'lucide-vue-next'; // 标记文档标签与组合筛选入口。
import { ListChecks } from 'lucide-vue-next'; // 表示目录批量选择。
import { submitDocumentBatch } from './features/documents/api'; // 一次提交确认过的完整目录范围。
import type { DocumentBatchReqParams } from './features/documents/types'; // 约束批量写入的动作与参数。
import { createDocumentApi, deleteDocumentApi, fetchDocumentByIdApi, fetchDocumentsApi, fetchTrashApi, migrateLocalDocsApi, reorderDocumentApi, updateDocumentApi } from './api/documentApi'; // 引入 SQLite API 客户端
import { downloadMarkdownFile, htmlToMarkdown } from './features/documents/editor/markdown'; // 导出沿用现有转换，导入统一走文件队列。
import { useDocuments } from './features/documents/useDocuments'; // 组合文档与保存状态。
import { type DocPatch, type DocSaveSnapshot } from './features/documents/saveManager'; // 引入按文档隔离的串行保存队列管理器
import { detectDraftRecoveryCandidates, extractPlainTextPreview, loadAllDrafts, removeLocalDraft, type DraftRecoveryCandidate } from './features/documents/draftStorage'; // 引入异常退出草稿存储工具（S04）
import { runLegacyMigration, type LegacyMigrationResult } from './features/documents/legacyMigration'; // 引入安全旧数据迁移工具（S05）
import { loadRecentDocEntries, recordRecentDocVisit, removeRecentDocVisits, resolveRecentDocs, type RecentDocEntry } from './features/documents/recentDocs'; // 引入最近访问记录工具（M08）
import { useTasks } from './features/tasks/useTasks'; // 引入独立业务模块。
import { useHistory } from './features/documents/history/useHistory'; // 引入独立业务模块。
import { useTrash } from './features/documents/trash/useTrash'; // 引入独立业务模块。
import { useBackup } from './features/storage/useBackup'; // 引入独立业务模块。

const workspace = useDocuments(); // 整个组件生命周期只创建一次文档状态。
const { documents, activeDocId, saveSnapshots, draftCandidates, conflictModalDocId, serverUpdatedAtMap, loadedContentIds, syncServerVersions, saveManager } = workspace; // 每个工作区共享一个文档队列。
const isLoading = ref(true); // 首屏连接 SQLite 加载状态
const selectedFolderId = ref<string | null>(null); // 最近点击的文件夹作为导入位置，打开文档或切换模块后清除。
const loadError = ref<string | null>(null); // 连接错误提示

const sidebarOpen = ref(loadReadingPreference('sidebar')); // 文档、任务和回收站共享的左侧栏开关。
const sidebarRef = ref<InstanceType<typeof Sidebar> | null>(null); // 持有侧栏实例，供搜索再次命中当前文档时调用定位方法。
const outlineOpen = ref(loadReadingPreference('outline')); // 文档大纲开关，重开时恢复。
const wideReading = ref(loadReadingPreference('wide')); // 是否让正文占满可用宽度。
const largeReading = ref(loadReadingPreference('large')); // 是否放大正文基础字号。

const readingSwitches = { // 复用各入口已绑定的响应式开关，不额外复制状态。
  sidebar: sidebarOpen, // 左侧目录及任务面板。
  outline: outlineOpen, // 右侧文档大纲。
  wide: wideReading, // 宽版正文。
  large: largeReading, // 大号正文。
};

/** 切换 name 指定的工作区偏好，无返回值，写入失败时保留当前效果并提示用户。 */
function handleToggleReading(name: keyof typeof readingSwitches): void {
  if (narrowEditor.value && (name === 'sidebar' || name === 'outline')) { // 窄屏只临时展开一个面板。
    currentDrawer.value = currentDrawer.value === name ? null : name; // 再次点击收起，切换时关闭另一侧。
    return; // 不将窄屏临时状态保存为桌面偏好。
  }
  const currentSwitch = readingSwitches[name]; // 取得本次操作对应的响应式引用。
  currentSwitch.value = !currentSwitch.value; // 同步更新所有共享这一偏好的界面。
  if (!saveReadingPreference(name, currentSwitch.value)) { // 仅在用户操作时持久化，无需增加监听。
    showMessage('阅读设置仅在本次打开期间生效', 'error'); // 存储失败时不影响编辑或文档保存。
  }
}
const theme = ref<'light' | 'dark'>(loadTheme()); // 浅色/暗黑主题状态
const headings = ref<OutlineHeading[]>([]); // 当前文档大纲标题列表
const wordCount = ref(0); // 当前文档字数统计
const failedPopoverOpen = ref(false); // 控制其他失败文档定位浮层开关（S07）
const draftModalOpen = ref(false); // 控制草稿预览与恢复弹窗开关（S04）
const migrationIssue = ref<Extract<LegacyMigrationResult, { status: 'parse-error' | 'request-error' }> | null>(null); // 旧数据迁移异常提示（S05）
const isRetryingMigration = ref(false); // 重试旧数据迁移加载态（S05）

const activeView = ref<'editor' | 'trash' | 'tasks'>('editor'); // 主工作区当前视图模式（editor 文档 / trash 回收站 / tasks 任务）
const narrowQuery = window.matchMedia('(max-width: 1024px)'); // 两侧面板同时占位将明显压缩正文的宽度范围。
const narrowViewport = ref(narrowQuery.matches); // 首次渲染即采用当前视口的布局。
const currentDrawer = ref<'sidebar' | 'outline' | null>(null); // 临时显示的目录或大纲，默认收起。

/** 无参计算当前是否为窄屏文档视图，返回布尔值，不影响任务和回收站。 */
const narrowEditor = computed(() => { // 仅文档页使用抽屉布局。
  return narrowViewport.value && activeView.value === 'editor'; // 屏幕和页面类型共同决定布局。
});

/** 无参计算目录是否可见，返回当前布局的显示状态。 */
const sidebarVisible = computed(() => { // 窄屏使用临时开关，桌面读取保存的选择。
  return narrowEditor.value ? currentDrawer.value === 'sidebar' : sidebarOpen.value; // 同步目录与触发按钮。
});

/** 无参计算大纲是否可见，返回当前布局的显示状态。 */
const outlineVisible = computed(() => { // 大纲与目录共用单一抽屉位置。
  return narrowEditor.value ? currentDrawer.value === 'outline' : outlineOpen.value; // 同步大纲与触发按钮。
});

/** 处理断点变化事件 event，更新视口标记并收起临时面板，无返回值。 */
function handleViewportChange(event: MediaQueryListEvent): void {
  narrowViewport.value = event.matches; // 只在跨过断点时更新，无需监听每次缩放。
  currentDrawer.value = null; // 防止恢复窄屏时旧面板遮挡输入位置。
}
const railCompact = ref(typeof window !== 'undefined' ? window.innerWidth < 1100 : false); // 一级应用栏宽窄状态（初始宽小于 1100px 默认窄栏）

let taskClockTimer: number | null = null; // 跨截止时刻自动刷新计时器句柄
let taskReminderScheduler: TaskReminderScheduler | null = null; // 工作区级任务提醒调度器实例

const findBarOpen = ref(false); // 控制文档内查找替换浮层开关（E01）
const findBarFocusReplace = ref(false); // 打开查找替换条时是否直接聚焦替换框（E01）

/** 无参关闭文档查找栏，焦点回到当前匹配选区，无返回值；编辑器已卸载时仅关闭面板。 */
function handleCloseFindBar(): void {
  findBarOpen.value = false; // 请求卸载面板，释放窄屏正文空间。
  const editor = editorRef.value; // 获取当前文档编辑器，切换期间可能为空。
  if (editor && !editor.isDestroyed) { // 避免向已销毁的视图发出聚焦命令。
    editor.commands.focus(); // 沿用现有选区，继续键盘编辑。
  }
}
const globalSearchOpen = ref(false); // 控制全局搜索文档弹窗开关（左上角与右上角统一入口）
const docRefModalOpen = ref(false); // 控制文档与标题引用选择弹窗开关（M09）
const backlinksVisible = ref(false); // 反向链接打开时才挂载异步组件。
const moreButtonRef = ref<HTMLButtonElement | null>(null); // 弹窗关闭后恢复到稳定存在的更多操作按钮。
const templateLibraryVisible = ref(false); // 按需挂载模板库，关闭时释放本次填写的名称。
const documentTagsVisible = ref(false); // 控制按需挂载的标签与筛选窗口。
const batchVisible = ref(false); // 控制批量管理窗口的挂载周期。
const batchDefaultSelectedId = ref<string | null>(null); // 记录打开批量管理时的默认预选目录编号。

/** 无参按需加载批量管理窗口，返回组件模块，加载异常由 Vue 处理。 */
const DocumentBatch = defineAsyncComponent(() => {
  return import('./components/documents/modals/DocumentBatch.vue'); // 只在使用多选时加载。
});

/** 无参从更多菜单进入批量管理，保留关闭后返回的焦点，无返回值。 */
function handleOpenBatch(): void {
  moreMenuOpen.value = false; // 收起来源菜单。
  moreButtonRef.value?.focus(); // 将原生弹窗的焦点返回位置固定到触发按钮。
  batchDefaultSelectedId.value = null; // 常规批量管理不预选目录。
  batchVisible.value = true; // 仅在入口点击时挂载选择列表。
}

/** 无参从更多菜单进入文件夹导出，默认预选当前文档所在目录，无返回值。 */
function handleOpenFolderExport(): void {
  moreMenuOpen.value = false; // 收起来源菜单。
  moreButtonRef.value?.focus(); // 保留关闭后返回触发按钮的焦点位置。
  batchDefaultSelectedId.value = activeDoc.value?.parentId ?? null; // 当前文档在子目录时默认预选该文件夹。
  batchVisible.value = true; // 复用批量管理弹窗执行目录 ZIP 导出与失败清单展示。
}

/** 无参关闭批量管理窗口并重置默认预选目录，无返回值。 */
function handleCloseBatch(): void {
  batchVisible.value = false; // 卸载批量选择窗口。
  batchDefaultSelectedId.value = null; // 清空本次预选目录编号。
}

/** 无参加载标签窗口，返回异步组件模块，导入失败由 Vue 处理。 */
const DocumentTags = defineAsyncComponent(() => {
  return import('./components/documents/editor/DocumentTags.vue'); // 打开标签入口后再请求对应界面。
});

/** 无参打开标签窗口，关闭菜单并记录原生焦点返回位置，无返回值。 */
function handleOpenTags(): void {
  moreMenuOpen.value = false; // 收起菜单，避免浮层残留。
  moreButtonRef.value?.focus(); // 关闭模态层后返回稳定的触发按钮。
  documentTagsVisible.value = true; // 加载当前资料库标签。
}

/** id 是筛选命中的普通文档编号，关闭窗口后走原切换流程，无返回值。 */
function handleOpenTaggedDocument(id: string): void {
  documentTagsVisible.value = false; // 卸载筛选窗口并释放请求。
  handleSelectDoc(id); // 复用原保存队列和按需加载逻辑。
}

/** 无参打开模板库并关闭更多菜单，原文未加载时不允许保存空模板，无返回值。 */
function handleOpenTemplates(): void {
  moreMenuOpen.value = false; // 避免菜单留在弹窗后方。
  moreButtonRef.value?.focus(); // 为原生模态窗口保留可恢复的触发位置。
  templateLibraryVisible.value = true; // 当前文档内容已由入口按钮检查。
}

/** 按编号 id 返回用于模板或导出的完整文档，加载失败时抛错，避免复制元数据占位。 */
async function getCompleteDocument(id: string): Promise<DocItem> {
  const source = await ensureDocContentLoaded(id); // 仅在模板选中或提交导出时加载正文。
  if (!source || !loadedContentIds.has(id)) { // 现有加载方法失败时可能返回未加载的元数据。
    throw new Error('未能加载文档正文，请重试'); // 由调用窗口保留用户选择并反馈。
  }
  return source; // 返回工作区里的完整内容，包含当前尚未同步的编辑。
}

/** 登记新文档 created，open 为真时切换至副本，否则保留原文档，无返回值。 */
function handleTemplateCreated(created: DocItem, open: boolean): void {
  loadedContentIds.add(created.id); // 新建响应已包含完整正文。
  syncServerVersions([created]); // 登记后续乐观锁保存所需的服务端基线。
  documents.value = [created, ...documents.value]; // 将副本加入目录，不覆盖模板来源。
  templateLibraryVisible.value = false; // 完成后释放窗口。
  if (open) { // 从模板新建时沿用切换文档和冲刷旧队列的流程。
    handleSelectDoc(created.id); // 切换至新文档的独立编辑器。
  } else { // 保存模板时留在原文档。
    showMessage('已将当前文档另存为模板', 'success'); // 确认模板副本写入成功。
  }
}
const documentRevision = computed(() => documents.value.map((item) => `${item.id}:${item.updatedAt}`).join('|')); // 目录和保存修订变化时更新来源，正文不传给弹窗。

/** 无参打开当前文档的引用来源列表。 */
function handleOpenBacklinks(): void {
  moreMenuOpen.value = false; // 菜单关闭后再展示模态界面。
  backlinksVisible.value = true;
}

/** 无参卸载弹窗，组件自行清理监听、计时器和在途请求。 */
function handleCloseBacklinks(): void {
  backlinksVisible.value = false;
}

/** id 为来源文档，复用文档切换的保存隔离入口。 */
function handleOpenBacklinkSource(id: string): void {
  backlinksVisible.value = false;
  handleSelectDoc(id);
}
const recentDocEntries = ref<RecentDocEntry[]>(loadRecentDocEntries()); // 最近访问记录数组（M08）
const OPENED_DOCS_STORAGE_KEY = 'lark_lite_opened_docs_v1'; // 左侧历史操作栏已打开文档列表的本地记忆键名
const openedDocIds = ref<string[]>(loadOpenedDocIds()); // 记录所有已打开的文档 ID（保持访问顺序，支持逐项关闭）

/**
 * 从 localStorage 读取左侧历史栏记忆的已打开文档 ID 列表
 */
function loadOpenedDocIds(): string[] { // 定义读取已打开文档 ID 列表函数
  try { // 容错解析 JSON
    const raw = localStorage.getItem(OPENED_DOCS_STORAGE_KEY); // 读取原始字符串
    if (!raw) return []; // 无记录返回空数组
    const parsed = JSON.parse(raw) as unknown; // 反序列化
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string' && id.length > 0) : []; // 仅保留有效字符串 ID
  } catch { // 解析异常兜底
    return []; // 返回空数组
  } // 捕获结束
} // 读取函数结束

/**
 * 持久化左侧历史栏已打开文档 ID 列表
 */
function saveOpenedDocIds(ids: string[]): void { // 定义保存已打开文档 ID 列表函数
  try { // 容错写入本地存储
    localStorage.setItem(OPENED_DOCS_STORAGE_KEY, JSON.stringify(ids)); // 序列化落盘
  } catch { // 忽略存储配额异常
    // 忽略异常
  } // 捕获结束
} // 保存函数结束

/**
 * 按最近操作时间更新左侧历史栏的已打开文档顺序（最近打开或编辑的排在最上方）
 */
function recordOpenedDoc(docId: string): void { // 定义记录并置顶已打开文档函数
  if (!docId) return; // 空 ID 忽略
  if (openedDocIds.value[0] === docId) return; // 已在最上方时无需重复写入存储
  const next = [docId, ...openedDocIds.value.filter((id) => id !== docId)]; // 去重并将最近操作文档置顶
  openedDocIds.value = next; // 更新响应式列表
  saveOpenedDocIds(next); // 持久化最新顺序
} // 记录函数结束
const moreMenuOpen = ref(false); // 控制顶栏右侧“...”更多菜单开关（M03）

/** 处理更多区域的 Escape 键，event 为键盘事件，无返回值，关闭菜单并恢复触发按钮焦点。 */
function handleMoreEscape(event: KeyboardEvent): void {
  if (!moreMenuOpen.value || isImeKey(event)) { // 未展开或输入法正在选词时保留原有按键行为。
    return; // 不拦截其他区域的退出操作。
  }
  event.stopPropagation(); // 避免一次按键同时关闭外层界面。
  moreMenuOpen.value = false; // 移除菜单及其可聚焦按钮。
  moreButtonRef.value?.focus(); // 返回稳定的触发按钮，便于继续键盘导航。
}

/** 检查焦点离开事件 event，无返回值，只有焦点明确移至区域外时才收起菜单。 */
function handleMoreFocusOut(event: FocusEvent): void {
  const container = event.currentTarget as HTMLElement; // 绑定事件的容器包含触发按钮和全部菜单项。
  const target = event.relatedTarget; // 即将获得焦点的对象，点击滚动条时可能为空。
  if (target instanceof Node && !container.contains(target)) { // 内部 Tab 移动和滚动不应中断菜单操作。
    moreMenuOpen.value = false; // 保留外部目标的焦点，不强行跳回触发按钮。
  }
}

let activeContentLoadSeq = 0; // 快速切换文档时防止旧响应覆盖新文档的递增请求序号（M05）

const editorRef = shallowRef<Editor | null>(null); // 编辑器实例浅引用（避免深度 Proxy 包装并保持类型一致）
const fileInputRef = ref<HTMLInputElement | null>(null); // 隐藏 Markdown 文件选择器引用
const folderInputRef = ref<HTMLInputElement | null>(null); // 独立目录选择器，只读取用户明确选择的文件夹。

/** 无参打开系统目录选择器，取消时不修改工作区，无返回值。 */
function handleChooseFolder(): void {
  moreMenuOpen.value = false; // 避免文件选择器关闭后保留菜单。
  folderInputRef.value?.click(); // 保留用户点击触发的系统授权。
}

/** event 为目录选择结果，打开保留相对路径的导入预览，清空控件以便重复选择，无返回值。 */
function handleImportFolder(event: Event): void {
  const input = event.target as HTMLInputElement; // 来源固定为目录输入控件。
  if (input.files?.length) { // 用户取消时不打开队列。
    documentImport.openFiles(Array.from(input.files), true); // 复用现有逐项确认、重试和关闭保护。
  }
  input.value = ''; // 重新选择同一目录仍触发变更。
}

const activeDoc = computed<DocItem | undefined>(() => { // 计算当前打开的普通文档对象
  const onlyDocs = documents.value.filter((item) => !item.isFolder); // 排除文件夹
  return onlyDocs.find((item) => item.id === activeDocId.value) ?? onlyDocs[0]; // 兜底返回首篇文档
}); // activeDoc 结束

const activeSaveSnapshot = computed<DocSaveSnapshot>(() => { // 计算当前激活文档的保存状态快照（S07）
  const id = activeDoc.value?.id ?? ''; // 当前文档 ID
  return saveSnapshots.value[id] ?? { // 返回对应快照或默认已保存快照
    docId: id, // 文档 ID
    status: 'saved', // 默认已保存
    lastError: null, // 无错误
    hasPendingChanges: false, // 无待发变更
    pendingPatch: null, // 无补丁
    isConflict: false, // 无冲突
  }; // 默认快照结束
}); // activeSaveSnapshot 结束

const activeSaveLabel = computed<string>(() => { // 根据五种状态生成可辨识中文提示文案（S07/S08）
  const snap = activeSaveSnapshot.value; // 读取当前文档状态
  if (snap.isConflict) return '多窗口版本冲突'; // 明确标出多窗口冲突状态（S08）
  if (snap.status === 'unsaved') return '未保存'; // 等待防抖或尚未提交
  if (snap.status === 'saving') return '保存中...'; // 正在请求后端
  if (snap.status === 'error') return snap.lastError ? `保存失败：${snap.lastError}` : '保存失败'; // 失败及原因
  if (snap.status === 'local-draft') return '仅存本地草稿'; // 仅存在本地草稿尚未同步
  return '已同步到 SQLite'; // 已安全落盘
}); // activeSaveLabel 结束

const conflictContext = computed<{ localDoc: DocItem; serverDoc: DocItem } | null>(() => { // 计算当前待处理的多窗口冲突对比数据（S08）
  const id = conflictModalDocId.value; // 读取弹窗绑定的文档 ID
  if (!id) return null; // 未打开弹窗返回空
  const snap = saveSnapshots.value[id]; // 读取保存状态快照
  const localDoc = documents.value.find((d) => d.id === id); // 读取本地文档对象
  if (!snap?.isConflict || !snap.serverDoc || !localDoc) return null; // 非冲突状态返回空
  return { localDoc, serverDoc: snap.serverDoc }; // 返回本地与服务端双版本对比数据
}); // conflictContext 结束

const otherIssueDocs = computed<Array<{ doc: DocItem; snapshot: DocSaveSnapshot }>>(() => { // 汇总除当前文档外所有保存失败或仅存草稿的文档（S03/S07）
  const currentId = activeDoc.value?.id; // 当前文档 ID
  const docMap = new Map(documents.value.map((d) => [d.id, d])); // 构建 ID 查找表
  const list: Array<{ doc: DocItem; snapshot: DocSaveSnapshot }> = []; // 结果数组
  for (const snap of Object.values(saveSnapshots.value)) { // 遍历全部状态快照
    if (snap.docId === currentId) continue; // 跳过当前正在查看的文档
    if (snap.status !== 'error' && snap.status !== 'local-draft') continue; // 仅收集失败或未同步草稿项
    const doc = docMap.get(snap.docId); // 查找文档对象
    if (doc) list.push({ doc, snapshot: snap }); // 推入问题文档列表
  } // 遍历结束
  return list; // 返回问题列表
}); // otherIssueDocs 结束

const activeFolders = computed<DocItem[]>(() => documents.value.filter((item) => item.isFolder)); // 当前正常存在的全部文件夹（供回收站重选目标目录 M01）

const recentBrowseDocs = computed<Array<{ doc: DocItem; visitedAt: number }>>(() => { // 计算有效的最近浏览文档列表（自动排除已删除文档 M08）
  return resolveRecentDocs(recentDocEntries.value, documents.value); // 按实际打开时间倒序返回
}); // recentBrowseDocs 结束

const railOpenedDocs = computed<Array<{ id: string; title: string }>>(() => { // 解析左侧历史栏有效的已打开文档列表（自动过滤已删除文档）
  const docMap = new Map<string, DocItem>(); // 构建普通文档查找表
  for (const item of documents.value) { // 遍历全量节点
    if (!item.isFolder) docMap.set(item.id, item); // 仅收录普通文档
  } // 遍历结束
  const result: Array<{ id: string; title: string }> = []; // 结果数组
  for (const id of openedDocIds.value) { // 按已打开记录顺序映射
    const doc = docMap.get(id); // 查找对应文档
    if (doc) result.push({ id: doc.id, title: doc.title }); // 存在则加入历史栏
  } // 遍历结束
  return result; // 返回有效历史项
}); // railOpenedDocs 结束

const { tasks, taskLists, taskScope, taskSubTab, taskStatusFilter, taskGroupMode, taskSearchQuery, taskNowMs, tasksWorkspaceRef, reminderCenterOpen, reminderInbox, desktopNotifPermission, activeToast, unreadReminderCount, refreshTasksData, handleSelectTaskScope, handleCreateTaskList, handleRenameTaskList, handleArchiveTaskList, handleDeleteTaskList, handleQuickCreateTask, handleInlineUpdateTask, handleCreateAndAssignList, handleDeleteTask, handleToggleTaskComplete, handleClaimedReminders, markReminderReadLocal, handleOpenReminderTask, handleCompleteTaskFromReminder, handleSnoozeTaskFromReminder, handleEnableDesktopNotification, handlePreviewReminderToast } = useTasks(activeView, handleSwitchAppModule); // 任务列表与提醒交互。
const { hasOlder, loadOlder, historyOpen, historyVersions, historyLoading, historyRestoring, handleOpenHistoryViewer, handleSaveManualVersion, handleRestoreHistoryVersion } = useHistory(workspace, activeDoc, moreMenuOpen); // 版本列表与还原。
const { trashItems, trashBusy, trashTopEntries, handleOpenTrashPage, handleRestoreTrashItems, handlePurgeTrashItems } = useTrash(workspace, activeView, activeDoc, findBarOpen, failedPopoverOpen); // 回收站子树操作。
const { handleImageCleanup, backupModalOpen, backupList, scheduleStatus, backupBusy, handleOpenBackupModal, handleCreateBackup, handleRestoreBackup } = useBackup(workspace, isLoading, refreshTasksData, () => { activeContentLoadSeq += 1; }, () => documentImport.importLoading.value); // 恢复与导入互斥，防止新文档写入被整库替换。

const documentImport = useDocumentImport({
  getDefaultParentId: () => activeView.value === 'editor'
    ? selectedFolderId.value ?? activeDoc.value?.parentId ?? null : null, // 非文档页使用根目录，选择文件夹优先。
  isBlocked: () => isLoading.value || backupBusy.value || Boolean(loadError.value), // 初始加载及备份操作期间不写入。
  onCreated: (doc) => {
    if (!documents.value.some((item) => item.id === doc.id)) {
      documents.value = [doc, ...documents.value]; // 只追加新文档，重试结果不覆盖已经开始编辑的正文。
      loadedContentIds.add(doc.id);
      syncServerVersions([doc]); // 登记新文档基线，后续自动保存继续使用乐观锁。
    }
  },
  onOpen: handleSelectDoc, // 保留原有跨文档保存与切换隔离。
});

watch(activeView, () => { selectedFolderId.value = null; }); // 切换模块后清除旧文件夹选择。

/** folderId 为侧栏中用户主动点击的文件夹，用于下一次导入默认位置。 */
function handleSelectImportFolder(folderId: string): void {
  selectedFolderId.value = folderId; // 保留当前编辑文档，仅改变导入的默认目录。
}

const breadcrumbFolders = computed<DocItem[]>(() => { // 回溯当前文档的祖先文件夹路径链
  if (!activeDoc.value) return []; // 无文档返回空
  const map = new Map<string, DocItem>(); // 快速查找映射
  for (const item of documents.value) map.set(item.id, item); // 填充映射
  const chain: DocItem[] = []; // 祖先目录链
  let cursor = activeDoc.value.parentId; // 从直接父目录开始上行
  while (cursor) { // 回溯祖先链
    const folder = map.get(cursor); // 查找父目录
    if (!folder) break; // 防断链
    chain.unshift(folder); // 保持从根到叶顺序
    cursor = folder.parentId; // 上移一层
  } // 回溯结束
  return chain; // 返回路径链
}); // breadcrumbFolders 结束

watch( // 记住当前激活文档 ID 并记录实际打开时间供“最近浏览”及左侧历史栏使用（M08）
  () => activeDoc.value?.id, // 监听当前文档 ID
  (id) => { // 变化回调
    if (!id) return; // 空值忽略
    saveActiveDocId(id); // 写入刷新恢复偏好
    recentDocEntries.value = recordRecentDocVisit(id); // 记录本次打开时间并置顶去重（M08）
    recordOpenedDoc(id); // 将所有打开过的文档记录到左侧历史操作栏
  }, // 回调结束
); // watch 结束

watch( // 同步浅色/暗黑主题属性到根 HTML
  theme, // 监听主题变化
  (val) => { // 应用并持久化
    document.documentElement.setAttribute('data-theme', val); // 切换 CSS 变量主题
    saveTheme(val); // 持久化偏好
  }, // 回调结束
  { immediate: true }, // 首屏立即应用
); // watch 结束

/**
 * 收集目标节点及其所有子孙节点 ID（供删除前先通知保存管理器取消队列 S06）
 */
function collectSubtreeIds(rootId: string): string[] { // 定义子树收集函数
  const ids = new Set<string>([rootId]); // 初始包含根节点
  let expanded = true; // 广度扩展标志
  while (expanded) { // 迭代向下查找后代
    expanded = false; // 本轮默认无新增
    for (const item of documents.value) { // 遍历全量节点
      if (item.parentId && ids.has(item.parentId) && !ids.has(item.id)) { // 命中直接子节点
        ids.add(item.id); // 加入集合
        expanded = true; // 继续下一层
      } // 匹配结束
    } // 遍历结束
  } // 循环结束
  return Array.from(ids); // 返回完整子树 ID 数组
} // 子树收集函数结束

/**
 * 页面关闭前及时冲刷未落盘修改，并在仍有未同步数据时提示拦截
 */
function handleBeforeUnload(event: BeforeUnloadEvent): void { // 定义卸载前钩子
  if (saveManager.hasAnyUnsavedChanges() || documentImport.importLoading.value) { // 未落盘编辑或导入进行中时提示，避免用户误以为已全部保存。
    void saveManager.flushAll(); // 尽力触发同步
    event.preventDefault(); // 触发浏览器离开确认提示
    event.returnValue = ''; // 兼容旧版浏览器提示
  } // 判空结束
} // 钩子结束

/**
 * 按需拉取单篇文档完整正文（带序号防竞态，不覆盖已有未保存本地修改 M05）
 */
async function ensureDocContentLoaded(docId: string, options?: { forActiveSwitch?: boolean }): Promise<DocItem | null> { // 定义按需加载正文函数
  const existing = documents.value.find((d) => d.id === docId); // 查找内存节点
  if (!existing || existing.isFolder) return existing ?? null; // 文件夹或不存在直接返回
  if (loadedContentIds.has(docId)) return existing; // 已加载过完整正文直接复用

  const reqSeq = options?.forActiveSwitch ? ++activeContentLoadSeq : activeContentLoadSeq; // 切换文档时分配新序号防旧响应覆盖
  try { // 请求单篇完整正文
    const fullDoc = await fetchDocumentByIdApi(docId); // 拉取完整正文
    if (options?.forActiveSwitch && reqSeq !== activeContentLoadSeq) { // 快速切换时忽略过期的旧请求响应（M05）
      return null; // 丢弃旧响应
    } // 竞态拦截结束

    loadedContentIds.add(docId); // 标记正文已加载
    serverUpdatedAtMap.set(docId, fullDoc.updatedAt); // 同步最新服务端时间戳
    const snap = saveManager.getSnapshot(docId); // 检查该文档是否存在未同步本地修改
    if (!snap.hasPendingChanges) { // 仅在无未保存脏数据时写入服务端正文，防止冲掉本地编辑
      documents.value = documents.value.map((item) => (item.id === docId ? fullDoc : item)); // 更新完整文档
      return fullDoc; // 返回完整文档
    } // 保护判断结束
    return documents.value.find((d) => d.id === docId) ?? fullDoc; // 保留本地脏数据版本
  } catch (err) { // 异常处理
    console.error('按需加载文档正文失败:', err); // 打印日志
    return existing; // 兜底返回已有对象
  } // 捕获结束
} // 按需加载函数结束

/**
 * 全局快捷键监听：Ctrl+Shift+F / Ctrl+K 打开全局搜索文档、Ctrl+F 打开文档内查找、Ctrl+H 替换、Ctrl+S 立即保存
 */
function handleGlobalKeydown(event: KeyboardEvent): void { // 定义全局快捷键处理函数
  if (isImeKey(event)) return; // 选词期间保留输入法默认行为，不执行快捷命令。
  const isMod = event.ctrlKey || event.metaKey; // 兼容 Windows Ctrl 与 macOS Cmd
  if (!isMod) return; // 非组合键忽略
  const key = event.key.toLowerCase(); // 标准化按键名
  if ((key === 'f' && event.shiftKey) || key === 'k') { // Ctrl+Shift+F 或 Ctrl+K 唤出当前模块搜索
    event.preventDefault(); // 拦截浏览器默认行为
    if (key === 'k' && activeView.value === 'tasks') { // 在任务模块时聚焦任务搜索框
      void tasksWorkspaceRef.value?.focusSearch(); // 聚焦任务列表搜索框
    } else { // 文档或回收站模块打开全局文档搜索弹窗
      globalSearchOpen.value = true; // 打开全局搜索弹窗
    } // 模块判断结束
    return; // 结束
  } // 全局搜索快捷键结束
  if (activeView.value !== 'editor') return; // 非文档编辑页不触发编辑器快捷键
  if (key === 'f') { // Ctrl+F 唤出文档内查找替换条
    event.preventDefault(); // 拦截浏览器原生查找
    findBarFocusReplace.value = false; // 聚焦查找输入框
    findBarOpen.value = true; // 打开面板
  } else if (key === 'h') { // Ctrl+H 唤出并聚焦替换框
    event.preventDefault(); // 拦截浏览器原生历史页
    findBarFocusReplace.value = true; // 聚焦替换输入框
    findBarOpen.value = true; // 打开面板
  } else if (key === 's') { // Ctrl+S 立即保存当前文档
    event.preventDefault(); // 拦截浏览器保存网页弹窗
    if (activeDoc.value) void saveManager.flush(activeDoc.value.id); // 立即冲刷保存
  } // 按键判断结束
} // 快捷键处理结束

onMounted(async () => { // 首屏加载 SQLite 目录元数据与当前文档正文（M05），并绑定关闭前保存保护
  narrowQuery.addEventListener('change', handleViewportChange); // 同步窗口拖动或旋转导致的布局切换。
  documentImport.start(); // 工作区生命周期内仅安装一次全局文件监听。
  window.addEventListener('beforeunload', handleBeforeUnload); // 注册卸载保护
  window.addEventListener('keydown', handleGlobalKeydown); // 注册全局快捷键（E01）
  window.addEventListener('lark:open-doc-ref', handleOpenDocRefPicker); // 监听斜杠菜单唤出文档引用选择器（M09）
  try { // 捕获连接异常
    let docs = await fetchDocumentsApi({ metaOnly: true }); // M05：首屏仅加载目录元数据

    const migrationResult = await runLegacyMigration(localStorage, migrateLocalDocsApi); // 执行安全旧数据迁移（S05）
    if (migrationResult.status === 'success') { // 迁移成功更新列表
      docs = migrationResult.docs; // 采用迁移后完整列表
      for (const d of docs) if (!d.isFolder) loadedContentIds.add(d.id); // 迁移返回全量内容时标记已加载
      migrationIssue.value = null; // 清除异常提示
    } else if (migrationResult.status === 'parse-error' || migrationResult.status === 'request-error') { // 失败保留原数据并提示
      migrationIssue.value = migrationResult; // 展示顶部迁移异常横幅
    } // 迁移判断结束

    let editableDocs = docs.filter((item) => !item.isFolder); // 筛选可编辑文档
    if (editableDocs.length === 0) { // 无文档时自动补建一篇
      const created = await createDocumentApi({ title: '无标题文档', isFolder: false, parentId: null }); // 新建兜底文档
      loadedContentIds.add(created.id); // 新建文档已含完整正文
      docs = [created, ...docs]; // 加入列表
      editableDocs = [created]; // 更新文档数组
    } // 兜底结束

    syncServerVersions(docs); // 记录所有文档的服务端基准版本号
    documents.value = docs; // 写入状态
    const lastId = loadActiveDocId(); // 尝试恢复上次文档
    const matched = lastId && editableDocs.some((d) => d.id === lastId); // 校验存在
    const initialActiveId = matched ? lastId : editableDocs[0].id; // 计算首屏激活文档 ID
    activeDocId.value = initialActiveId; // 设定当前激活 ID
    await ensureDocContentLoaded(initialActiveId, { forActiveSwitch: true }); // M05：按需加载当前打开文档的完整正文
    loadError.value = null; // 清除错误

    const rawDrafts = loadAllDrafts(); // 读取本地未提交草稿（S04）
    for (const draftDocId of Object.keys(rawDrafts)) { // 为存在本地草稿的文档按需补齐服务端正文以准确对比差异
      if (documents.value.some((d) => d.id === draftDocId && !d.isFolder)) { // 存在对应文档
        await ensureDocContentLoaded(draftDocId); // 按需拉取服务端正文
      } // 判断结束
    } // 草稿补齐结束
    const candidates = detectDraftRecoveryCandidates(documents.value, rawDrafts); // 启动时检测未提交草稿（S04）
    if (candidates.length > 0) { // 存在待恢复草稿时提示用户预览确认，绝不静默覆盖
      draftCandidates.value = candidates; // 记录候选清单
      draftModalOpen.value = true; // 自动打开恢复预览弹窗
    } // 草稿检测结束

    await refreshTasksData(); // 首屏加载任务与清单数据
    taskClockTimer = window.setInterval(() => { // 每 30 秒刷新时间基准，跨截止点时自动更新列表与仪表盘
      taskNowMs.value = Date.now(); // 更新当前基准时刻
    }, 30_000); // 定时器结束
    taskReminderScheduler = new TaskReminderScheduler({ // 启动工作区级提醒调度（切回文档仍持续运行）
      onClaimed: handleClaimedReminders, // 收到到期提醒时弹出站内通知并写入提醒中心
      onFocusTask: (taskId, planVersion) => { // 点击系统通知时切入任务模块并打开详情
        void handleOpenReminderTask(taskId, planVersion); // 定位任务详情
      }, // 回调结束
    }); // 调度器创建结束
    taskReminderScheduler.start(); // 启动调度器并立即补查错过的提醒
  } catch (err) { // 连接失败处理
    console.error('连接 SQLite 后端失败:', err); // 打印日志
    loadError.value = '无法连接到本地 SQLite 服务（请确认已通过 npm run dev 启动前后端）'; // 友好报错
  } finally { // 结束加载状态
    isLoading.value = false; // 关闭加载画面
  } // finally 结束
}); // onMounted 结束

onBeforeUnmount(() => { // 卸载时清理监听与保存队列定时器
  narrowQuery.removeEventListener('change', handleViewportChange); // 释放当前工作区的断点监听。
  documentImport.dispose(); // 移除文件拖拽监听并隔离未完成导入响应。
  window.removeEventListener('beforeunload', handleBeforeUnload); // 解绑卸载钩子
  window.removeEventListener('keydown', handleGlobalKeydown); // 解绑快捷键监听
  window.removeEventListener('lark:open-doc-ref', handleOpenDocRefPicker); // 解绑文档引用事件（M09）
  if (taskClockTimer !== null) window.clearInterval(taskClockTimer); // 清理任务跨点刷新计时器
  taskReminderScheduler?.dispose(); // 停止工作区级提醒调度器
  saveManager.dispose(); // 清理防抖定时器
}); // onBeforeUnmount 结束

/**
 * 切换当前打开文档（独立冲刷上一篇文档并按需拉取目标文档正文，快速切换防旧响应覆盖 S03/M05）
 */
function handleSelectDoc(nextId: string): void { // 定义切换文档函数
  currentDrawer.value = null; // 选择文档后露出正文，包括重新选择当前文档。
  selectedFolderId.value = null; // 主动打开文档后，导入默认位置回到文档所在目录。
  const wasInTrash = activeView.value === 'trash'; // 记录切换前是否处于回收站页面
  activeView.value = 'editor'; // 切回文档编辑视图
  recordOpenedDoc(nextId); // 每次打开或切回文档均按操作时间置顶
  if (nextId === activeDocId.value && !wasInTrash) return; // 已在编辑该文档则忽略
  const prevId = activeDocId.value; // 记录切换前文档 ID
  if (prevId && prevId !== nextId) void saveManager.flush(prevId); // 独立冲刷上一篇文档，失败不会影响新文档
  activeDocId.value = nextId; // 立即切换激活 ID
  failedPopoverOpen.value = false; // 关闭问题文档浮层
  void ensureDocContentLoaded(nextId, { forActiveSwitch: true }); // M05：按需加载目标正文并防旧响应覆盖
} // 切换函数结束

/**
 * 乐观更新界面并通过按文档隔离的串行保存队列落盘到 SQLite（S01/S02/S03）
 */
function updateActiveDoc(patch: DocPatch): void { // 定义防抖保存函数
  const targetId = activeDoc.value?.id; // 读取当前真实激活文档 ID
  if (!targetId) return; // 无激活文档退出
  recordOpenedDoc(targetId); // 编辑正文、标题或图标时按最新操作时间置顶

  documents.value = documents.value.map((item) => // 乐观更新内存状态保证打字零延迟
    item.id === targetId ? { ...item, ...patch, updatedAt: Date.now() } : item, // 合并变更
  ); // 映射结束

  saveManager.enqueue(targetId, patch); // 入队当前文档独立保存队列
} // 防抖保存结束

/**
 * 手动重试或立即同步指定文档（S01/S07）
 */
async function handleRetrySave(docId: string): Promise<void> { // 定义手动重试保存函数
  await saveManager.retry(docId); // 立即提交该文档保留的全部脏字段
} // 重试函数结束

/**
 * 定位并切换到指定的失败/草稿文档（S07）
 */
function handleLocateIssueDoc(docId: string): void { // 定义失败文档定位函数
  handleSelectDoc(docId); // 切换到该文档
  failedPopoverOpen.value = false; // 收起浮层
} // 定位函数结束

/**
 * 确认恢复指定文档的本地未提交草稿到编辑器（S04：恢复后标记为 local-draft，由用户确认或点击同步）。
 * @param candidate 待恢复草稿及其服务端版本状态。
 * @returns 用户取消或草稿应用后完成的 Promise；修改内存文档与草稿候选列表，弹窗 DOM 异常向上传递。
 */
async function handleRestoreDraft(candidate: DraftRecoveryCandidate): Promise<void> { // 定义草稿恢复函数
  if (candidate.hasNewerServerVersion) { // 服务端有更新版本时再次显式确认，禁止静默覆盖
    const ok = await showConfirm('该文档在服务端已有更新版本，确定要用本地草稿覆盖当前内容吗？'); // 二次确认弹窗
    if (!ok) return; // 取消恢复
  } // 二次确认结束
  documents.value = documents.value.map((item) => // 将草稿字段应用到内存文档
    item.id === candidate.docId ? { ...item, ...candidate.draft.patch } : item, // 合并草稿字段
  ); // 映射结束
  activeView.value = 'editor'; // 切回文档编辑视图
  activeDocId.value = candidate.docId; // 切换打开该文档
  saveManager.markLocalDraft(candidate.docId, candidate.draft.patch); // 标记为“仅存本地草稿”状态（S07）
  draftCandidates.value = draftCandidates.value.filter((c) => c.docId !== candidate.docId); // 移出待决策候选
  if (draftCandidates.value.length === 0) draftModalOpen.value = false; // 全部处理完毕后关闭弹窗
} // 恢复草稿函数结束

/**
 * 丢弃指定文档的本地草稿并保留服务端版本（S04）
 */
function handleDiscardDraft(docId: string): void { // 定义丢弃草稿函数
  removeLocalDraft(docId); // 从本地存储移除该草稿
  draftCandidates.value = draftCandidates.value.filter((c) => c.docId !== docId); // 移出待决策候选
  if (draftCandidates.value.length === 0) draftModalOpen.value = false; // 全部处理完毕后关闭弹窗
} // 丢弃草稿函数结束

/**
 * 重试旧版 localStorage 文档迁移（S05：失败后保留原数据，可随时重试且后端幂等防重复）
 */
async function handleRetryLegacyMigration(): Promise<void> { // 定义重试迁移函数
  if (isRetryingMigration.value) return; // 防止重复点击
  isRetryingMigration.value = true; // 开启加载态
  try { // 执行迁移
    const result = await runLegacyMigration(localStorage, migrateLocalDocsApi); // 重新运行安全迁移
    if (result.status === 'success') { // 迁移成功
      syncServerVersions(result.docs); // 同步最新版本号
      documents.value = result.docs; // 刷新列表
      migrationIssue.value = null; // 关闭提示横幅
    } else if (result.status === 'none') { // 无需迁移
      migrationIssue.value = null; // 关闭提示横幅
    } else { // 仍然失败时更新提示原因
      migrationIssue.value = result; // 更新异常信息
    } // 结果分支结束
  } finally { // 结束加载态
    isRetryingMigration.value = false; // 关闭加载态
  } // finally 结束
} // 重试迁移函数结束

/**
 * 格式化草稿时间戳为可读本地时间字符串
 */
function formatDraftTime(ts: number): string { // 定义时间格式化函数
  return new Date(ts).toLocaleString('zh-CN', { hour12: false }); // 返回本地日期时间
} // 格式化函数结束

/**
 * 多窗口冲突处理一：将本地修改另存为独立副本，同时原文档采用服务端最新版本（S08）
 */
async function handleConflictSaveAsCopy(): Promise<void> { // 定义另存冲突副本函数
  const ctx = conflictContext.value; // 读取冲突上下文
  if (!ctx) return; // 无冲突退出
  try { // 新建冲突副本
    const copy = await createDocumentApi({ // 创建副本保存本地修改
      title: `${ctx.localDoc.title || '无标题文档'}（冲突副本）`, // 清晰标注冲突副本
      icon: ctx.localDoc.icon, // 复用图标
      content: ctx.localDoc.content, // 保留本地完整正文
      isFolder: false, // 文档节点
      parentId: ctx.localDoc.parentId, // 置于同级目录
    }); // 创建结束
    serverUpdatedAtMap.set(copy.id, copy.updatedAt); // 记录副本基线版本
    serverUpdatedAtMap.set(ctx.serverDoc.id, ctx.serverDoc.updatedAt); // 同步原文档为服务端最新版本
    documents.value = [ // 更新列表：加入副本并将原文档恢复为服务端最新版本
      copy, // 新建冲突副本
      ...documents.value.map((item) => (item.id === ctx.serverDoc.id ? ctx.serverDoc : item)), // 原文档切回服务端最新版
    ]; // 列表更新结束
    saveManager.discardPending(ctx.localDoc.id); // 清理原文档冲突与待发补丁
    conflictModalDocId.value = null; // 关闭冲突弹窗
    loadedContentIds.add(copy.id); // 副本已包含正文。
    activeDocId.value = copy.id; // 切换到新保存的冲突副本供继续编辑
  } catch (err) { // 异常处理
    console.error('另存冲突副本失败:', err); // 打印日志
  } // 捕获结束
} // 另存副本函数结束

/**
 * 多窗口冲突处理二：明确确认以本地内容强制覆盖服务端版本（S08）
 */
async function handleConflictForceOverwrite(): Promise<void> { // 定义强制覆盖函数
  const ctx = conflictContext.value; // 读取冲突上下文
  if (!ctx) return; // 无冲突退出
  conflictModalDocId.value = null; // 关闭弹窗
  await saveManager.retry(ctx.localDoc.id, { force: true }); // 携带强制覆盖标识重新提交
} // 强制覆盖函数结束

/**
 * 多窗口冲突处理三：放弃本地修改并采用服务端最新版本（S08）
 */
function handleConflictUseServer(): void { // 定义采用服务端版本函数
  const ctx = conflictContext.value; // 读取冲突上下文
  if (!ctx) return; // 无冲突退出
  serverUpdatedAtMap.set(ctx.serverDoc.id, ctx.serverDoc.updatedAt); // 更新基线版本号
  documents.value = documents.value.map((item) => (item.id === ctx.serverDoc.id ? ctx.serverDoc : item)); // 用服务端版本替换本地内容
  saveManager.discardPending(ctx.localDoc.id); // 清空待发队列与草稿
  conflictModalDocId.value = null; // 关闭弹窗
} // 采用服务端版本结束

/**
 * 在指定父目录（或根目录）下新建空白文档（不阻塞或丢弃其他文档的未保存状态 S03）
 */
async function handleCreateDoc(parentId: string | null = null): Promise<void> { // 定义新建文档函数
  const prevId = activeDoc.value?.id; // 记录当前文档 ID
  if (prevId) void saveManager.flush(prevId); // 触发旧文档后台冲刷（失败时旧文档保留脏数据不阻断新建）
  try { // 调用后端新建接口
    showMessage('创建中...', 'loading'); // 等待文档写入期间显示进度。
    const created = await createDocumentApi({ title: '无标题文档', isFolder: false, parentId }); // 写入 SQLite
    loadedContentIds.add(created.id); // 新建文档已含完整正文
    serverUpdatedAtMap.set(created.id, created.updatedAt); // 记录新建文档基线版本号
    documents.value = [created, ...documents.value]; // 插入列表
    activeView.value = 'editor'; // 切回文档编辑视图
    activeDocId.value = created.id; // 立即打开
    showMessage('新建页面成功', 'success'); // 打开新页面后替换进度提示。
  } catch (err) { // 异常处理
    showMessage('新建页面失败', 'error'); // 创建异常时结束等待并告知用户。
    console.error('新建文档失败:', err); // 打印日志
  } // 捕获结束
} // 新建文档结束

/**
 * 在指定父目录（或根目录）下新建文件夹
 */
async function handleCreateFolder(parentId: string | null = null): Promise<void> { // 定义新建文件夹函数
  const folderName = await showPrompt('请输入新建文件夹名称：', '新建文件夹'); // 弹出名称输入框
  if (folderName === null) return; // 取消退出
  const trimmed = folderName.trim() || '新建文件夹'; // 兜底默认名
  try { // 持久化到 SQLite
    showMessage('创建中...', 'loading'); // 确认名称后才提示创建进度。
    const created = await createDocumentApi({ title: trimmed, isFolder: true, parentId }); // 创建目录节点
    documents.value = [created, ...documents.value]; // 更新目录树
    showMessage('新建文件夹成功', 'success'); // 目录树更新后反馈创建结果。
  } catch (err) { // 异常处理
    showMessage('新建文件夹失败', 'error'); // 替换创建进度并提示失败。
    console.error('新建文件夹失败:', err); // 打印日志
  } // 捕获结束
} // 新建文件夹结束

/**
 * 重命名文件夹或文档并通过保存队列同步到 SQLite
 */
async function handleRenameNode({ id, title }: { id: string; title: string }): Promise<void> { // 定义重命名函数
  const target = documents.value.find((item) => item.id === id); // 查找目标节点
  if (target && !target.isFolder) recordOpenedDoc(id); // 重命名文档时按操作时间置顶到历史栏
  documents.value = documents.value.map((item) => (item.id === id ? { ...item, title, updatedAt: Date.now() } : item)); // 乐观更新
  saveManager.enqueue(id, { title }); // 纳入按文档串行保存队列防止与正文保存冲突
  await saveManager.flush(id); // 立即冲刷落盘
} // 重命名结束

/**
 * 在同级目录下复制指定文档的完整副本（保留原文档隔离状态并按需确保读取完整正文 S03/M05）
 */
async function handleDuplicateDoc(source: DocItem): Promise<void> { // 定义创建副本函数
  const prevId = activeDoc.value?.id; // 记录当前文档 ID
  if (prevId) void saveManager.flush(prevId); // 触发旧文档冲刷，不因旧文档失败阻断复制
  const loadedSource = (await ensureDocContentLoaded(source.id)) ?? source; // M05：复制未打开过的文档前先确保拿到完整正文
  try { // 写入副本
    const copy = await createDocumentApi({ // 拷贝源文档数据
      title: `${loadedSource.title || '无标题文档'}（副本）`, // 副本标题
      icon: loadedSource.icon, // 复用图标
      content: loadedSource.content, // 完整拷贝正文
      isFolder: false, // 文档类型
      parentId: loadedSource.parentId, // 保留相同父目录
    }); // 创建结束
    loadedContentIds.add(copy.id); // 副本已含完整正文
    documents.value = [copy, ...documents.value]; // 加入列表
    serverUpdatedAtMap.set(copy.id, copy.updatedAt); // 记录副本基线版本号
    activeView.value = 'editor'; // 切回文档编辑视图
    activeDocId.value = copy.id; // 立即打开副本
  } catch (err) { // 异常处理
    console.error('复制文档副本失败:', err); // 打印日志
  } // 捕获结束
} // 创建副本结束

/**
 * 拖拽移动文档或文件夹到目标目录
 */
async function handleMoveNode({ id, targetParentId }: { id: string; targetParentId: string | null }): Promise<void> { // 定义移动节点函数
  try { // 校验并持久化到 SQLite
    const updated = await updateDocumentApi(id, { parentId: targetParentId }); // 提交移动
    documents.value = documents.value.map((item) => (item.id === id ? updated : item)); // 更新列表
  } catch (err) { // 非法循环移动提示
    await showAlert(err instanceof Error ? err.message : '移动失败'); // 弹出提醒
  } // 捕获结束
} // 移动结束

/**
 * 拖拽执行同级手动排序或跨目录精确落点插入（M06：合并最新 parentId 与 sortOrder，不丢失已加载正文）
 */
async function handleReorderNode(payload: {
  id: string; // 被拖拽节点 ID
  targetParentId: string | null; // 目标父目录 ID
  anchorId: string | null; // 参考锚点 ID
  position: 'before' | 'after' | 'inside'; // 落点方向
}): Promise<void> { // 定义目录重排函数
  try { // 提交后端原子重排
    const metas = await reorderDocumentApi(payload); // 写入 SQLite 并取回最新有序元数据
    const metaMap = new Map(metas.map((m) => [m.id, m])); // 构建查找表
    documents.value = documents.value.map((item) => { // 合并父目录与手动顺序，保留本地已加载正文
      const fresh = metaMap.get(item.id); // 读取最新元数据
      if (!fresh) return item; // 兜底保留
      return { ...item, parentId: fresh.parentId, sortOrder: fresh.sortOrder }; // 更新位置与排序权重
    }); // 合并结束
  } catch (err) { // 非法循环移动等错误提示
    await showAlert(err instanceof Error ? err.message : '排序失败'); // 弹出提醒
  } // 捕获结束
} // 重排结束

/**
 * 删除指定文档或级联删除文件夹及其内部全部子项（协调取消在途与待发保存请求 S06）
 */
async function handleDeleteDoc(id: string): Promise<void> { // 定义删除函数
  const target = documents.value.find((d) => d.id === id); // 查找目标节点
  const confirmMsg = target?.isFolder // 区分文件夹与文档移入回收站提示文案（M01）
    ? `确定要将文件夹「${target.title}」及其内部所有子文件夹和文档移入回收站吗？可随时在回收站恢复。` // 文件夹提示
    : `确定要将文档「${target?.title || '无标题文档'}」移入回收站吗？可随时在回收站恢复。`; // 文档提示
  if (!(await showConfirm(confirmMsg))) return; // 取消退出

  const subtreeIds = collectSubtreeIds(id); // 预先收集将要被级联删除的全部节点 ID
  await Promise.all(subtreeIds.map((key) => saveManager.flush(key))); // 删除前先等待子树落盘，失败仍可编辑。
  if (subtreeIds.some((key) => saveManager.getSnapshot(key).hasPendingChanges)) {
    showMessage('仍有修改未保存，请重试保存后再删除', 'error'); // 保留草稿供重试。
    return;
  }

  let deleted = false; // 记录本次服务端删除是否完成，区分删除失败和后续列表更新失败。
  try { // 执行级联删除
    showMessage('删除中...', 'loading'); // 用户确认后才显示删除进度。
    const deletedIds = await deleteDocumentApi(id); // 获取服务端实际删除的全部 ID
    deleted = true; // 服务端已完成删除，后续操作失败也不会撤销删除。
    await applyDeletedDocuments(deletedIds); // 与批量回收共用保存状态、访问记录及空库处理。
    showMessage('已删除', 'success'); // 文档或文件夹及其子项删除完成。
  } catch (err) { // 异常处理
    showMessage(deleted ? '已删除，但页面更新失败，请刷新' : '删除失败', 'error'); // 根据实际删除结果提示异常。
    console.error('删除失败:', err); // 打印日志
  } // 捕获结束
} // 删除结束

/** deletedIdList 为服务端已回收的实际编号，同步工作区并按需创建兜底文档；后续刷新异常向调用方传播。 */
async function applyDeletedDocuments(deletedIdList: string[]): Promise<void> {
  saveManager.markDeleted(deletedIdList); // 清理已完成删除的保存状态。
  recentDocEntries.value = removeRecentDocVisits(deletedIdList); // 移除最近访问记录。
  const deleted = new Set(deletedIdList); // 统一判断当前页面和目录是否受影响。
  /** id 为历史栏文档编号，返回该条目是否应保留。 */
  openedDocIds.value = openedDocIds.value.filter((id) => {
    return !deleted.has(id); // 删除已回收条目。
  });
  saveOpenedDocIds(openedDocIds.value); // 持久化保留的访问记录。
  if (selectedFolderId.value && deleted.has(selectedFolderId.value)) { // 被选作导入目标的文件夹也可能已删除。
    selectedFolderId.value = null; // 避免下次导入使用无效目录。
  }
  /** item 为原目录节点，返回该节点是否仍有效。 */
  const remainingList = documents.value.filter((item) => {
    return !deleted.has(item.id); // 同步移除子树节点。
  });
  /** item 为保留的节点，返回是否可以作为下一篇打开的文档。 */
  const nextDocument = remainingList.find((item) => {
    return !item.isFolder; // 不将目录作为编辑目标。
  });
  if (!nextDocument) { // 没有可编辑文档时沿用原空库补建流程。
    const fresh = await createDocumentApi({ title: '无标题文档', isFolder: false, parentId: null }); // 根目录新建普通文档。
    documents.value = [fresh, ...remainingList]; // 保留剩余目录。
    loadedContentIds.add(fresh.id); // 新建响应包含正文。
    syncServerVersions([fresh]); // 注册版本基线。
    activeDocId.value = fresh.id; // 激活兜底文档。
  } else { // 仍有其他文档。
    documents.value = remainingList; // 更新目录，保留其他文档中的本地修改。
    if (deleted.has(activeDocId.value)) { // 只有当前文档被删除时才切换。
      handleSelectDoc(nextDocument.id); // 复用正文按需加载。
    }
  }
  if (activeView.value === 'trash') { // 侧栏单项删除时可能正处于回收站页面。
    trashItems.value = await fetchTrashApi(); // 同步回收站最新目录。
  }
}

/** 根据 params 提交已确认的移动或回收，成功后同步工作区，失败抛错供弹窗保留选择并提示。 */
async function handleBatchSubmit(params: DocumentBatchReqParams): Promise<void> {
  if (params.operation === 'trash') { // 回收前必须保存所有受影响节点。
    /** id 是本次确认范围中的节点，返回对应保存队列完成的承诺。 */
    await Promise.all(params.idList.map((id) => {
      return saveManager.flush(id); // 让在途和防抖中的更改先落盘。
    }));
    for (const id of params.idList) { // id 为待检查的文档或目录。
      if (saveManager.getSnapshot(id).hasPendingChanges || draftCandidates.value.some(
        // candidate 为启动时检测到的草稿，判断其是否属于待删除文档。
        (candidate) => {
          return candidate.docId === id; // 不清除尚未处理的本地草稿。
        },
      )) { // 队列可能自行捕获失败，必须检查最终状态。
        throw new Error('所选内容仍有未保存修改或草稿，请处理后再移入回收站'); // 保留选择，不发送回收请求。
      }
    }
  }
  const { changedIdList } = await submitDocumentBatch(params); // 使用服务端实际变更范围，不回写过期的文档内容。
  if (params.operation === 'move') { // 移动不改变现有正文、保存版本和子树内部结构。
    const moved = new Set(changedIdList); // 只有实际移动的最外层节点需要修改父编号。
    /** item 为当前内存文档，返回同步了位置的文档或未修改的原对象。 */
    documents.value = documents.value.map((item) => {
      return moved.has(item.id) ? { ...item, parentId: params.parentId, sortOrder: null } : item; // 保留最新本地字段。
    });
  } else { // 数据库已完成回收，后续异常不能误导用户重复提交。
    try { // 应用真实回收结果。
      await applyDeletedDocuments(changedIdList); // 同步保存管理器和打开文档。
    } catch { // 仅后续刷新或补建失败。
      batchVisible.value = false; // 阻止再次提交已删除节点。
      showMessage('已移入回收站，但页面更新失败，请刷新', 'error'); // 明确服务端已经提交。
      return; // 不再显示正常完成消息。
    }
  }
  batchVisible.value = false; // 完成后关闭选择窗口。
  showMessage(params.operation === 'move' ? '已移动 ' + changedIdList.length + ' 项' : '已移入回收站', 'success'); // 反馈实际结果。
}

/**
 * 切换指定文档置顶收藏状态
 */
async function handleTogglePin(id: string): Promise<void> { // 定义置顶切换函数
  const target = documents.value.find((d) => d.id === id); // 查找目标
  if (!target) return; // 未找到退出
  const nextPinned = !target.pinned; // 目标置顶值
  documents.value = documents.value.map((item) => (item.id === id ? { ...item, pinned: nextPinned } : item)); // 乐观更新
  saveManager.enqueue(id, { pinned: nextPinned }); // 通过队列持久化防止与其他字段冲突
  await saveManager.flush(id); // 立即落盘
} // 置顶结束

/**
 * 导出指定文档为 Markdown 文件（若正文尚未按需加载则先拉取完整正文 M05）
 */
async function handleExportSpecificDoc(doc: DocItem): Promise<void> { // 定义导出指定文档函数
  try { // 加载失败时不下载正文为空的占位文件。
    const fullDoc = await getCompleteDocument(doc.id); // 按需加载完整正文。
    const warningSet = new Set<string>(); // 汇总当前文档无法完整还原的格式。
    const markdown = htmlToMarkdown(fullDoc.content, fullDoc.title, warningSet); // 转换一次供确认后下载。
    if (warningSet.size && !await showConfirm([...warningSet].join('\n') + '\n继续导出 Markdown 吗？')) { // 仅有降级时提示。
      return; // 取消时不触发下载。
    }
    downloadMarkdownFile(fullDoc.title, markdown); // 生成独立 Markdown 文件。
  } catch (error) { // 统一反馈加载或转换异常。
    showMessage(error instanceof Error ? error.message : '导出失败，请重试', 'error'); // 不写入半成品。
  }
} // 导出结束

/**
 * 导出当前打开的文档为 Markdown 文件
 */
function handleExportCurrentMarkdown(): void { // 定义导出当前文档函数
  if (activeDoc.value) void handleExportSpecificDoc(activeDoc.value); // 复用导出逻辑
} // 导出结束

/** event 为文件选择事件；按钮与拖拽共享校验、确认、重试及创建入口。 */
function handleImportMarkdown(event: Event): void {
  const input = event.target as HTMLInputElement; // 原生文件选择器在此事件内可读取文件。
  if (input.files?.length) {
    documentImport.openFiles(Array.from(input.files)); // 只打开确认窗口，不立即写库。
  }
  input.value = ''; // 允许取消或失败后重新选择同一文件。
}

/**
 * 点击右侧大纲条目平滑滚动定位至目标标题
 */
function handleJumpToHeading(pos: number): void { // 定义大纲跳转函数
  currentDrawer.value = null; // 大纲定位后露出目标标题。
  const instance = editorRef.value; // 获取编辑器实例
  if (!instance) return; // 未就绪退出
  instance.chain().focus().setTextSelection(pos + 1).run(); // 聚焦目标标题
  const domResult = instance.view.domAtPos(pos + 1); // 查找真实 DOM
  const targetNode = domResult.node instanceof HTMLElement ? domResult.node : domResult.node.parentElement; // 获取可滚动元素
  targetNode?.scrollIntoView({ behavior: 'smooth', block: 'center' }); // 平滑滚动居中
} // 跳转结束

/**
 * 响应斜杠命令或右键菜单打开文档与标题引用选择器（M09）
 */
function handleOpenDocRefPicker(): void { // 定义打开引用选择器函数
  if (activeView.value !== 'editor') return; // 仅在文档编辑页响应
  docRefModalOpen.value = true; // 打开弹窗
} // 打开选择器结束

/**
 * 将用户选中的文档或章节内部链接插入到当前编辑器光标处（M09）
 */
function handleInsertDocRef(payload: { href: string; label: string }): void { // 定义插入内部引用函数
  docRefModalOpen.value = false; // 关闭弹窗
  const instance = editorRef.value; // 读取编辑器实例
  if (!instance) return; // 未就绪退出
  instance // 插入带 lark-doc:// 链接的文本并补一个空格方便继续打字
    .chain()
    .focus()
    .insertContent([
      { type: 'text', text: payload.label, marks: [{ type: 'link', attrs: { href: payload.href } }] },
      { type: 'text', text: ' ' },
    ])
    .run(); // 执行插入
} // 插入内部引用结束

/**
 * 点击正文中的内部文档或标题引用链接：重命名/移动后仍按 ID 跳转，目标被删除时明确提示（M09）
 */
async function handleOpenDocRef(target: ParsedDocRef): Promise<void> { // 定义内部引用跳转函数
  let resolved = resolveDocRefTarget(target, documents.value, trashItems.value); // 先用内存数据解析
  if (resolved.status === 'missing') { // 未在正常目录找到时查询一次最新回收站以给出精准提示
    try { // 拉取最新回收站
      const latestTrash = await fetchTrashApi(); // 请求回收站列表
      trashItems.value = latestTrash; // 同步状态
      resolved = resolveDocRefTarget(target, documents.value, latestTrash); // 重新解析
    } catch { // 忽略网络异常，按缺失提示
      // 兜底按缺失处理
    } // 捕获结束
  } // 回收站复核结束

  if (resolved.status === 'trashed') { // 目标已移入回收站
    showMessage(`引用的文档「${resolved.doc.title || '无标题文档'}」已移入回收站，恢复后即可跳转`, 'error'); // 明确提示
    return; // 终止跳转
  } // 回收站提示结束

  if (resolved.status === 'missing') { // 目标已被彻底删除
    showMessage('引用的目标文档已被删除，无法跳转', 'error'); // 明确提示
    return; // 终止跳转
  } // 缺失提示结束

  handleSelectDoc(resolved.doc.id); // 按稳定 ID 切入目标文档（不受重命名或移动目录影响）
  await ensureDocContentLoaded(resolved.doc.id, { forActiveSwitch: true }); // 确保完整正文已加载

  if (!target.headingText) return; // 未指定章节时结束
  const wantedHeading = target.headingText; // 目标章节纯文本
  window.setTimeout(() => { // 等待编辑器同步渲染目标文档正文后再定位章节
    const instance = editorRef.value; // 读取编辑器实例
    if (!instance) return; // 未就绪退出
    let matchedPos: number | null = null; // 记录命中的标题位置
    instance.state.doc.descendants((node, pos) => { // 扫描目标文档内 H1~H3 标题
      if (matchedPos !== null) return false; // 命中首条即停
      if (node.type.name === 'heading' && node.textContent.trim() === wantedHeading) { // 精确匹配标题
        matchedPos = pos; // 记录位置
        return false; // 停止遍历
      } // 匹配结束
      return true; // 继续遍历
    }); // 遍历结束
    if (matchedPos !== null) { // 定位到目标章节并平滑滚动
      handleJumpToHeading(matchedPos); // 跳转高亮章节
    } else { // 原标题被删除或改名时明确提示但保留已打开的目标文档
      showMessage(`已打开文档「${resolved.doc.title || '无标题文档'}」，但原引用章节「${wantedHeading}」已不存在`, 'info'); // 温和提示
    } // 定位结果结束
  }, 100); // 100ms 等待编辑器完成挂载与内容渲染
} // 内部引用跳转结束

/**
 * 在当前编辑器文档中查找并定位选中指定关键词的首次命中位置（M04）
 */
function locateKeywordInEditor(keyword: string): void { // 定义正文关键词定位函数
  const instance = editorRef.value; // 获取编辑器实例
  const kw = keyword.trim().toLowerCase(); // 标准化关键词
  if (!instance || !kw) return; // 未就绪或空词退出

  let foundFrom = -1; // 记录首个命中起始位置
  let foundTo = -1; // 记录首个命中结束位置
  instance.state.doc.descendants((node, pos) => { // 遍历 ProseMirror 文本节点
    if (foundFrom >= 0) return false; // 已找到首个命中后停止遍历
    if (!node.isText || !node.text) return true; // 仅扫描文本节点
    const idx = node.text.toLowerCase().indexOf(kw); // 大小写不敏感查找短语
    if (idx >= 0) { // 命中目标短语
      foundFrom = pos + idx; // 计算文档起始偏移
      foundTo = foundFrom + kw.length; // 计算文档结束偏移
      return false; // 结束遍历
    } // 命中判断结束
    return true; // 继续遍历
  }); // 遍历结束

  if (foundFrom >= 0) { // 命中时选中并滚动至视口中央
    instance.chain().focus().setTextSelection({ from: foundFrom, to: foundTo }).run(); // 选中命中短语
    const domResult = instance.view.domAtPos(foundFrom); // 定位真实 DOM 节点
    const targetEl = domResult.node instanceof HTMLElement ? domResult.node : domResult.node.parentElement; // 获取可滚动元素
    targetEl?.scrollIntoView({ behavior: 'smooth', block: 'center' }); // 平滑滚动居中
  } // 选中定位结束
} // 关键词定位函数结束

/**
 * 响应侧边栏全文搜索结果点击：切换文档并等待按需加载正文完成后定位至命中位置（M04/M05）
 */
async function handleSelectSearchHit(payload: { id: string; keyword: string }): Promise<void> { // 定义搜索命中打开函数
  if (payload.id === activeDocId.value) void sidebarRef.value?.locateActiveDoc(); // 同一文档不会触发 ID 监听，单独恢复目录位置。
  handleSelectDoc(payload.id); // 切换打开目标文档
  await ensureDocContentLoaded(payload.id, { forActiveSwitch: true }); // 确保正文加载完成
  if (!payload.keyword) return; // 无关键词退出
  window.setTimeout(() => { // 等待编辑器同步文档内容后执行定位
    locateKeywordInEditor(payload.keyword); // 滚动并选中命中文本
  }, 80); // 80ms 延迟确保 setContent 完成
} // 搜索命中打开结束

/**
 * 刷新重连本地 SQLite 服务
 */
function handleReloadPage(): void { // 定义重连刷新函数
  window.location.reload(); // 刷新页面重新连接
} // 重连函数结束

/**
 * 离开文档编辑页前执行安全保存校验，保存失败或存在冲突时留在原页
 */
async function ensureCanLeaveEditor(): Promise<boolean> { // 定义离开文档前保存检查函数
  if (activeView.value !== 'editor' || !activeDoc.value) return true; // 非编辑页无需保存拦截
  const docId = activeDoc.value.id; // 当前文档 ID
  await saveManager.flush(docId); // 沿用进入回收站前的冲刷保存逻辑
  const snap = saveManager.getSnapshot(docId); // 检查冲刷后的保存状态
  if (snap.status === 'error' || snap.isConflict) { // 保存失败或冲突时留在原文档页
    showMessage(snap.isConflict ? '当前文档存在版本冲突，请先处理后再切换' : '当前文档保存失败，请先重试保存后再切换', 'error'); // 明确提示原因
    return false; // 阻止离开
  } // 失败拦截结束
  return true; // 允许离开
} // 离开检查结束

/**
 * 切换一级应用模块（云文档或任务，分别保留文档位置与任务筛选页签）
 */
async function handleSwitchAppModule(mod: 'docs' | 'tasks'): Promise<void> { // 定义模块切换函数
  if (mod === 'docs') { // 切回云文档模块
    if (activeView.value === 'tasks') activeView.value = 'editor'; // 恢复上次编辑文档位置
    return; // 结束
  } // 文档分支结束
  if (activeView.value === 'tasks') return; // 已在任务模块忽略
  if (!(await ensureCanLeaveEditor())) return; // 文档保存失败留在原页
  findBarOpen.value = false; // 关闭文档查找替换条
  failedPopoverOpen.value = false; // 关闭文档问题浮层
  activeView.value = 'tasks'; // 切入任务工作区
  taskNowMs.value = Date.now(); // 刷新当前时刻
  if (taskLists.value.length === 0) void refreshTasksData(); // 兜底补拉任务数据
} // 模块切换结束

/**
 * 点击左侧历史操作栏中的某篇已打开文档，切回文档视图并定位打开该文档
 */
function handleRailOpenDoc(docId: string): void { // 定义历史栏打开文档函数
  recordOpenedDoc(docId); // 确保记录存在
  handleSelectDoc(docId); // 切回文档编辑页并打开目标文档
} // 历史栏打开结束

/**
 * 关闭左侧历史操作栏中的单篇文档记录（不删除文档本身）
 */
function handleRailCloseDoc(docId: string): void { // 定义关闭单条历史记录函数
  const next = openedDocIds.value.filter((id) => id !== docId); // 移除指定文档 ID
  openedDocIds.value = next; // 更新状态
  saveOpenedDocIds(next); // 持久化列表
  if (activeView.value === 'editor' && activeDocId.value === docId && next.length > 0) { // 若关闭的是当前编辑文档，自动切换到剩余最近打开的文档
    handleSelectDoc(next[0]); // 切换到下一篇已打开文档
  } // 自动切换结束
} // 关闭单条结束

/**
 * 点击分隔线右侧“↓关闭”清空左侧历史操作栏中全部已打开文档记录
 */
function handleRailCloseAllDocs(): void { // 定义批量关闭历史记录函数
  openedDocIds.value = []; // 清空已打开记录列表
  saveOpenedDocIds([]); // 持久化空列表
} // 批量关闭结束

/**
 * 一级应用栏底部“我的任务统计”快捷入口：切入任务仪表盘并覆盖全部个人任务
 */
async function handleRailOpenTaskStats(): Promise<void> { // 定义打开统计快捷入口函数
  await handleSwitchAppModule('tasks'); // 切入任务模块
  if (activeView.value !== 'tasks') return; // 保存失败时保持原页
  taskScope.value = 'mine'; // 统计覆盖全部个人清单
  taskSubTab.value = 'dashboard'; // 切换到仪表盘页签
} // 统计入口结束

</script>

<template>
  <!-- 全局入口独立于加载态和当前页面，避免切换任务或回收站后监听失效。 -->
  <DocumentImport :state="documentImport" :document-list="documents" @open-document="handleSelectDoc" />
  <!-- 仅在批量管理期间构建选择范围和目录索引。 -->
  <DocumentBatch
    v-if="batchVisible"
    :document-list="documents"
    :default-selected-id="batchDefaultSelectedId"
    :on-submit="handleBatchSubmit"
    :on-load="getCompleteDocument"
    @close="handleCloseBatch"
  />
  <!-- 仅在有当前文档时挂载，关闭即释放本轮标签索引。 -->
  <DocumentTags
    v-if="documentTagsVisible && activeDoc"
    :source="activeDoc"
    :document-list="documents"
    @close="documentTagsVisible = false"
    @open="handleOpenTaggedDocument"
  />
  <!-- 只在用户打开模板库后挂载，关闭时释放原生模态层。 -->
  <TemplateLibrary
    v-if="templateLibraryVisible && activeDoc"
    :source="activeDoc"
    :document-list="documents"
    :on-load="getCompleteDocument"
    @created="handleTemplateCreated"
    @close="templateLibraryVisible = false"
  />
  <BacklinksModal
    v-if="backlinksVisible && activeDoc"
    :doc-id="activeDoc.id"
    :title="activeDoc.title"
    :revision="documentRevision"
    :return-focus="moreButtonRef"
    @close="handleCloseBacklinks"
    @open-document="handleOpenBacklinkSource"
  />
  <div v-if="isLoading" class="lark-status-screen">
    <Database :size="28" />
    <span>正在连接本地 SQLite 数据库...</span>
  </div>

  <div v-else-if="loadError || !activeDoc" class="lark-status-screen is-error">
    <Database :size="28" />
    <span>{{ loadError || '未能加载文档数据' }}</span>
    <ActionButton type="button" @click="handleReloadPage">重新连接</ActionButton>
  </div>

  <!-- 只为窄屏编辑器启用浮动面板，其他视图保留既有布局。 -->
  <div
    v-else
    class="lark-app-shell"
    :class="{ 'is-narrow-editor': narrowEditor }"
    @click="moreMenuOpen = false"
  >
    <!-- 最左侧一级应用栏：收起模块目录时仍常驻保留 -->
    <AppRail
      :active-module="activeView === 'tasks' ? 'tasks' : 'docs'"
      :active-doc-id="activeView === 'editor' ? activeDoc.id : ''"
      :is-task-stats-active="activeView === 'tasks' && taskSubTab === 'dashboard' && taskScope === 'mine'"
      :compact="narrowEditor || railCompact"
      :opened-docs="railOpenedDocs"
      @select-module="handleSwitchAppModule"
      @toggle-compact="railCompact = !railCompact"
      @open-doc="handleRailOpenDoc"
      @close-doc="handleRailCloseDoc"
      @close-all-docs="handleRailCloseAllDocs"
      @open-task-stats="handleRailOpenTaskStats"
    />

    <!-- 第二栏随当前一级模块切换：任务模式显示任务目录，文档/回收站显示知识库目录 -->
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

    <!-- 绑定目录实例，让同一文档的重复搜索也能滚动定位。 -->
    <Sidebar
      v-else
      ref="sidebarRef"
      :documents="documents"
      :active-doc-id="activeView === 'editor' ? activeDoc.id : ''"
      :is-open="sidebarVisible"
      :is-trash-active="activeView === 'trash'"
      @select-doc="handleSelectDoc"
      @select-folder="handleSelectImportFolder"
      @open-global-search="globalSearchOpen = true"
      @create-doc="handleCreateDoc"
      @create-folder="handleCreateFolder"
      @rename-node="handleRenameNode"
      @duplicate-doc="handleDuplicateDoc"
      @export-doc="handleExportSpecificDoc"
      @move-node="handleMoveNode"
      @reorder-node="handleReorderNode"
      @delete-doc="handleDeleteDoc"
      @toggle-pin="handleTogglePin"
      @open-trash="handleOpenTrashPage"
    />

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
        @toggle-theme="theme = theme === 'light' ? 'dark' : 'light'"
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
        :active-folders="activeFolders"
        :busy="trashBusy"

        :sidebar-open="sidebarOpen"
        :theme="theme"
        @toggle-sidebar="handleToggleReading('sidebar')"
        @toggle-theme="theme = theme === 'light' ? 'dark' : 'light'"
        @restore-items="handleRestoreTrashItems"
        @purge-items="handlePurgeTrashItems"

      />

      <template v-else>
      <header class="lark-topbar">
        <div class="topbar-left">
          <button
            type="button"
            :class="['topbar-icon-btn', { 'is-active': sidebarVisible }]"
            :title="sidebarVisible ? '收起侧边栏' : '展开侧边栏'"
            :aria-expanded="sidebarVisible"
            @click="handleToggleReading('sidebar')"
          >
            <PanelLeft :size="16" />
          </button>

          <div class="topbar-breadcrumb">
            <template v-for="folder in breadcrumbFolders" :key="folder.id">
              <span class="breadcrumb-folder">{{ folder.title }}</span>
              <ChevronRight :size="13" class="breadcrumb-sep" />
            </template>
            <span class="breadcrumb-icon">{{ activeDoc.icon || '📄' }}</span>
            <span class="breadcrumb-title">{{ activeDoc.title || '无标题文档' }}</span>
          </div>

          <span :class="['topbar-save-status', `is-${activeSaveSnapshot.status}`]" :title="activeSaveSnapshot.lastError || activeSaveLabel">
            <CheckCircle2 v-if="activeSaveSnapshot.status === 'saved'" :size="13" />
            <Clock v-else-if="activeSaveSnapshot.status === 'unsaved'" :size="13" />
            <Loader2 v-else-if="activeSaveSnapshot.status === 'saving'" :size="13" class="spin-icon" />
            <AlertTriangle v-else-if="activeSaveSnapshot.status === 'error'" :size="13" />
            <FileWarning v-else :size="13" />
            <span>{{ activeSaveLabel }}</span>
            <button
              v-if="activeSaveSnapshot.isConflict"
              type="button"
              class="save-status-action-btn"
              @click="conflictModalDocId = activeDoc.id"
            >
              查看冲突
            </button>
            <button
              v-else-if="activeSaveSnapshot.status === 'error' || activeSaveSnapshot.status === 'local-draft' || activeSaveSnapshot.status === 'unsaved'"
              type="button"
              class="save-status-action-btn"
              @click="handleRetrySave(activeDoc.id)"
            >
              {{ activeSaveSnapshot.status === 'error' ? '重试' : '立即保存' }}
            </button>
          </span>

          <div v-if="otherIssueDocs.length > 0" class="topbar-failed-badge" @click="failedPopoverOpen = !failedPopoverOpen">
            <AlertTriangle :size="13" />
            <span>{{ otherIssueDocs.length }} 篇待同步</span>
            <div v-if="failedPopoverOpen" class="failed-docs-popover" @click.stop>
              <div v-for="entry in otherIssueDocs" :key="entry.doc.id" class="failed-doc-row">
                <button type="button" class="failed-doc-link" @click="handleLocateIssueDoc(entry.doc.id)">
                  {{ entry.doc.icon || '📄' }} {{ entry.doc.title || '无标题文档' }}
                </button>
                <button type="button" class="save-status-action-btn" @click="handleRetrySave(entry.doc.id)">
                  重试
                </button>
              </div>
            </div>
          </div>
        </div>

        <div class="topbar-right">
          <span class="topbar-word-count">{{ wordCount }} 字</span>

          <input
            ref="fileInputRef"
            type="file"
            accept=".md,.markdown,.txt"
            multiple
            style="display: none"
            @change="handleImportMarkdown"
          />
          <ActionButton
            type="button"

            title="全局搜索文档 (Ctrl+Shift+F / Ctrl+K)"
            @click="globalSearchOpen = true"
          >
            <Search :size="14" />
            <span>搜索</span>
          </ActionButton>

          <!-- 目录控件与单文件导入分离，避免普通文件丢失路径语义。 -->
          <input
            ref="folderInputRef"
            type="file"
            webkitdirectory
            multiple
            hidden
            @change="handleImportFolder"
          />
          <ActionButton type="button" title="导入 Markdown 或 TXT 文档" @click="fileInputRef?.click()">
            <Upload :size="14" />
            <span>导入文档</span>
          </ActionButton>

          <ActionButton type="button" title="导出为 Markdown 文件" @click="handleExportCurrentMarkdown">
            <Download :size="14" />
            <span>导出 MD</span>
          </ActionButton>

          <button
            type="button"
            class="topbar-icon-btn"
            :title="theme === 'light' ? '切换到暗黑模式' : '切换到浅色模式'"
            @click="theme = theme === 'light' ? 'dark' : 'light'"
          >
            <Moon v-if="theme === 'light'" :size="16" />
            <Sun v-else :size="16" />
          </button>

          <button
            type="button"
            :class="['topbar-icon-btn', { 'is-active': outlineVisible }]"
            :title="outlineVisible ? '隐藏大纲' : '显示大纲'"
            :aria-expanded="outlineVisible"
            @click="handleToggleReading('outline')"
          >
            <ListTree :size="16" />
          </button>

          <!-- 只在更多区域内处理退出和焦点转移，避免新增全局监听。 -->
          <div
            class="topbar-more-wrap"
            @keydown.esc="handleMoreEscape"
            @focusout="handleMoreFocusOut"
          >
            <!-- 使用原生按钮的 Enter 和空格操作，向辅助技术同步展开状态。 -->
            <button
              ref="moreButtonRef"
              :aria-expanded="moreMenuOpen"
              aria-label="更多文档操作"
              type="button"
              :class="['topbar-icon-btn', { 'is-active': moreMenuOpen }]"
              title="更多文档操作（另存为版本、历史记录等）"
              @click.stop="moreMenuOpen = !moreMenuOpen"
            >
              <MoreHorizontal :size="16" />
            </button>

            <div v-if="moreMenuOpen" class="topbar-more-menu" @click.stop>
              <!-- 切换正文宽度并保留菜单，方便连续调整字号；按下状态同步给辅助技术。 -->
              <button
                type="button"
                class="topbar-more-item"
                :aria-pressed="wideReading"
                @click="handleToggleReading('wide')"
              >
                <!-- 横向箭头指示版心宽度。 -->
                <MoveHorizontal :size="14" />
                <!-- 显示实际模式，第二次点击恢复标准宽度。 -->
                <span>正文宽度 · {{ wideReading ? '宽版' : '标准' }}</span>
              </button>
              <!-- 独立切换基础字号，不向编辑器写入字体标记。 -->
              <button
                type="button"
                class="topbar-more-item"
                :aria-pressed="largeReading"
                @click="handleToggleReading('large')"
              >
                <!-- 字体图标标识正文字号设置。 -->
                <Type :size="14" />
                <!-- 显示当前字号档位。 -->
                <span>正文字号 · {{ largeReading ? '大号' : '标准' }}</span>
              </button>
              <!-- 将阅读偏好与文档操作分组。 -->
              <div class="topbar-more-divider" />
              <!-- 目录导入由用户显式选择文件夹，不扫描工作区之外的其他路径。 -->
              <button
                type="button"
                class="topbar-more-item"
                @click="handleChooseFolder"
              >
                <!-- 沿用工具栏的导入图标。 -->
                <Upload :size="14" />
                <span>导入文件夹</span>
              </button>
              <!-- 目录导出复用批量管理窗口，支持保持相对路径与图片资源的 ZIP 导出。 -->
              <button
                type="button"
                class="topbar-more-item"
                :disabled="backupBusy"
                @click="handleOpenFolderExport"
              >
                <!-- 沿用工具栏的下载图标。 -->
                <Download :size="14" />
                <span>导出文件夹</span>
              </button>
              <!-- 备份恢复和目录导入期间不允许批量写入。 -->
              <button
                type="button"
                class="topbar-more-item"
                :disabled="backupBusy || documentImport.importLoading.value"
                @click="handleOpenBatch"
              >
                <!-- 清单图标表示可以同时选择多项。 -->
                <ListChecks :size="14" />
                <span>批量管理</span>
              </button>
              <!-- 备份和恢复期间避免同时修改标签。 -->
              <button
                type="button"
                class="topbar-more-item"
                :disabled="backupBusy"
                @click="handleOpenTags"
              >
                <!-- 标签入口同时提供组合筛选。 -->
                <Tags :size="14" />
                <span>标签与筛选</span>
              </button>
              <!-- 模板保存要求当前正文完整，并避免在备份恢复期间创建文档。 -->
              <button
                type="button"
                class="topbar-more-item"
                :disabled="!loadedContentIds.has(activeDoc.id) || backupBusy"
                @click="handleOpenTemplates"
              >
                <!-- 沿用工具栏已有文档收藏图标。 -->
                <BookmarkPlus :size="14" />
                <span>模板库</span>
              </button>
              <button
                type="button"
                class="topbar-more-item"
                @click="moreMenuOpen = false; findBarFocusReplace = false; findBarOpen = true"
              >
                <Search :size="14" />
                <span>查找和替换</span>
              </button>
              <div class="topbar-more-divider" />
              <button type="button" class="topbar-more-item" @click="handleOpenBacklinks">
                <Link2 :size="14" />
                <span>反向链接</span>
              </button>
              <button type="button" class="topbar-more-item" @click="handleSaveManualVersion">
                <BookmarkPlus :size="14" />
                <span>另存为版本</span>
              </button>
              <button type="button" class="topbar-more-item" @click="handleOpenHistoryViewer">
                <History :size="14" />
                <span>历史记录</span>
              </button>
              <div class="topbar-more-divider" />
              <button type="button" class="topbar-more-item" @click="moreMenuOpen = false; handleOpenBackupModal()">
                <HardDrive :size="14" />
                <span>备份与恢复</span>
              </button>
              <button type="button" class="topbar-more-item" @click="moreMenuOpen = false; handleOpenTrashPage()">
                <Trash2 :size="14" />
                <span>回收站</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      <div v-if="migrationIssue" class="lark-alert-banner is-warning">
        <span>
          <strong>旧版数据迁移未完成（{{ migrationIssue.status === 'parse-error' ? '数据解析失败' : '同步请求失败' }}）：</strong>
          {{ migrationIssue.error }}
        </span>
        <div class="alert-banner-actions">
          <ActionButton
            type="button"

            :disabled="isRetryingMigration"
            @click="handleRetryLegacyMigration"
          >
            {{ isRetryingMigration ? '重试中...' : '重试迁移' }}
          </ActionButton>
          <ActionButton type="button" @click="migrationIssue = null">稍后处理</ActionButton>
        </div>
      </div>

      <div v-if="draftCandidates.length > 0 && !draftModalOpen" class="lark-alert-banner is-info">
        <span>检测到 {{ draftCandidates.length }} 篇文档有未提交的本地草稿，可预览并决定是否恢复。</span>
        <div class="alert-banner-actions">
          <ActionButton type="button" @click="draftModalOpen = true">预览并恢复</ActionButton>
        </div>
      </div>

      <!-- 将阅读样式限定在当前文档画布，避免影响历史预览和其他页面。 -->
      <div
        class="lark-content-stage"
        :class="{ 'is-wide-reading': wideReading, 'is-large-reading': largeReading }"
        style="position: relative"
      >
        <FindReplaceBar
          :editor="editorRef"
          :is-open="findBarOpen"
          :focus-replace="findBarFocusReplace"
          @close="handleCloseFindBar"
        />
        <!-- 按文档 ID 隔离编辑器及撤销栈，避免撤销时把上一篇正文写入当前文档。 -->
        <!-- 元数据占位时禁止编辑空正文，失败仍可重新加载。 -->
        <ActionButton v-if="!loadedContentIds.has(activeDoc.id)" @click="ensureDocContentLoaded(activeDoc.id, { forActiveSwitch: true })">加载正文</ActionButton>
        <LarkEditor
          v-else
          :key="activeDoc.id"
          @focusin="currentDrawer = null"
          @pointerdown="currentDrawer = null"
          :doc="activeDoc"
          @change-title="updateActiveDoc({ title: $event })"
          @change-icon="updateActiveDoc({ icon: $event })"
          @change-content="updateActiveDoc({ content: $event })"
          @outline-change="headings = $event"
          @word-count-change="wordCount = $event"
          @editor-ready="editorRef = $event"
          @open-doc-ref="handleOpenDocRef"
          @request-insert-doc-ref="docRefModalOpen = true"
        />
        <OutlinePanel
          :headings="headings"
          :is-open="outlineVisible"
          @jump="handleJumpToHeading"
        />
      </div>
      </template>
    </div>

    <div v-if="draftModalOpen && draftCandidates.length > 0" class="lark-modal-backdrop" @click.self="draftModalOpen = false">
      <div class="lark-modal-card" role="dialog" aria-modal="true" aria-label="恢复未提交的本地草稿">
        <div class="lark-modal-header">
          <h3>发现未提交的本地草稿（{{ draftCandidates.length }} 篇）</h3>
          <ActionButton type="button" @click="draftModalOpen = false">稍后处理</ActionButton>
        </div>
        <p class="lark-modal-desc">
          以下文档在上次关闭、刷新或断网前存在尚未同步到 SQLite 的修改。请选择预览后恢复或丢弃，系统不会静默覆盖服务端数据。
        </p>
        <div class="draft-candidate-list">
          <div v-for="item in draftCandidates" :key="item.docId" class="draft-candidate-item">
            <div class="draft-candidate-head">
              <span class="draft-candidate-title">{{ item.doc.icon || '📄' }} {{ item.previewTitle }}</span>
              <span class="draft-candidate-time">草稿时间：{{ formatDraftTime(item.draft.savedAt) }}</span>
            </div>
            <div v-if="item.hasNewerServerVersion" class="draft-newer-warning">
              注意：服务端已存在更新版本（{{ formatDraftTime(item.doc.updatedAt) }}），恢复草稿将替换当前编辑器中的内容。
            </div>
            <div class="draft-candidate-preview">{{ item.previewSnippet }}</div>
            <div class="draft-candidate-actions">
              <ActionButton type="button" @click="handleSelectDoc(item.docId); draftModalOpen = false">
                查看服务端版本
              </ActionButton>
              <ActionButton type="button" class="is-primary" @click="handleRestoreDraft(item)">
                恢复此草稿
              </ActionButton>
              <ActionButton type="button" class="is-danger" @click="handleDiscardDraft(item.docId)">
                丢弃草稿
              </ActionButton>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div v-if="conflictContext" class="lark-modal-backdrop" @click.self="conflictModalDocId = null">
      <div class="lark-modal-card" role="dialog" aria-modal="true" aria-label="多窗口编辑冲突处理">
        <div class="lark-modal-header">
          <h3>检测到多窗口编辑冲突</h3>
          <ActionButton type="button" @click="conflictModalDocId = null">稍后处理</ActionButton>
        </div>
        <p class="lark-modal-desc">
          该文档已在其他标签页或窗口更新，本次保存已暂停以防覆盖他人修改。请对比下方两个版本后选择处理方式：
        </p>
        <div class="conflict-compare-grid">
          <div class="draft-candidate-item">
            <div class="draft-candidate-head">
              <span class="draft-candidate-title">当前窗口版本</span>
              <span class="draft-candidate-time">{{ conflictContext.localDoc.title || '无标题文档' }}</span>
            </div>
            <div class="draft-candidate-preview">
              {{ extractPlainTextPreview(conflictContext.localDoc.content, 220) }}
            </div>
          </div>
          <div class="draft-candidate-item">
            <div class="draft-candidate-head">
              <span class="draft-candidate-title">服务端最新版本</span>
              <span class="draft-candidate-time">
                {{ conflictContext.serverDoc.title || '无标题文档' }} · {{ formatDraftTime(conflictContext.serverDoc.updatedAt) }}
              </span>
            </div>
            <div class="draft-candidate-preview">
              {{ extractPlainTextPreview(conflictContext.serverDoc.content, 220) }}
            </div>
          </div>
        </div>
        <div class="draft-candidate-actions" style="margin-top: 14px">
          <ActionButton type="button" @click="handleConflictUseServer">
            采用服务端版本
          </ActionButton>
          <ActionButton type="button" class="is-primary" @click="handleConflictSaveAsCopy">
            另存为副本
          </ActionButton>
          <ActionButton type="button" class="is-danger" @click="handleConflictForceOverwrite">
            确认覆盖服务端
          </ActionButton>
        </div>
      </div>
    </div>

    <div v-if="backupModalOpen" class="lark-modal-backdrop" @click.self="backupModalOpen = false">
      <div class="lark-modal-card" role="dialog" aria-modal="true" aria-label="本地数据库备份与恢复">
        <div class="lark-modal-header">
          <h3>本地数据库备份与恢复</h3>
          <ActionButton type="button" @click="backupModalOpen = false">关闭</ActionButton>
        </div>
        <p class="lark-modal-desc">
          一键备份会使用 SQLite 在线快照机制导出完整数据库、图片及版本清单；恢复前会自动校验完整性并为当前数据创建安全备份，损坏的备份不会被允许覆盖现有数据。
        </p>
        <!-- 打开时展示定时备份结果，长目录自动换行。 -->
        <p v-if="scheduleStatus" class="lark-modal-desc" role="status" style="overflow-wrap: anywhere">{{ scheduleStatus }}</p>
        <div class="draft-candidate-actions" style="justify-content: flex-start; margin-bottom: 12px">
          <ActionButton :disabled="backupBusy" @click="handleImageCleanup">预览未引用图片</ActionButton>
          <ActionButton type="button" class="is-primary" :disabled="backupBusy" @click="handleCreateBackup">
            {{ backupBusy ? '处理中...' : '立即创建完整备份' }}
          </ActionButton>
        </div>
        <div class="draft-candidate-list">
          <div v-if="backupList.length === 0" class="draft-candidate-preview">
            暂无本地备份记录，点击上方按钮即可创建第一份完整备份。
          </div>
          <div v-for="item in backupList" :key="item.backupId" class="draft-candidate-item">
            <div class="draft-candidate-head">
              <span class="draft-candidate-title">{{ item.backupId }}</span>
              <span class="draft-candidate-time">
                {{ item.manifest ? formatDraftTime(Date.parse(item.manifest.createdAt)) : '校验失败' }}
              </span>
            </div>
            <div v-if="!item.valid || !item.manifest" class="draft-newer-warning">
              备份不可用：{{ item.error || '文件损坏' }}
            </div>
            <div v-else class="draft-candidate-preview">
              完整性：{{ item.manifest.integrityCheck }} ｜ 文档：{{ item.manifest.documentCount }} 篇 ｜ 文件夹：{{ item.manifest.folderCount }} 个 ｜ 图片：{{ item.manifest.uploadFileCount }} 张
              <span v-if="item.manifest.missingUploads.length > 0"> ｜ 缺失图片：{{ item.manifest.missingUploads.length }} 张</span>
            </div>
            <div class="draft-candidate-actions">
              <ActionButton
                type="button"

                :disabled="backupBusy || !item.valid"
                @click="handleRestoreBackup(item.backupId)"
              >
                校验并恢复
              </ActionButton>
            </div>
          </div>
        </div>
      </div>
    </div>

    <HistoryViewer
      v-if="historyOpen"
      :versions="historyVersions"
      :has-older="hasOlder"
      @older="loadOlder"
      :is-loading="historyLoading"
      :is-restoring="historyRestoring"
      @close="historyOpen = false"
      @restore="handleRestoreHistoryVersion"
      @save-manual-version="handleSaveManualVersion"
    />

    <GlobalSearchModal
      v-if="globalSearchOpen"
      :is-open="globalSearchOpen"
      :documents="documents"
      :recent-docs="recentBrowseDocs"
      @close="globalSearchOpen = false"
      @select-doc="handleSelectSearchHit"
    />

    <DocRefModal
      v-if="docRefModalOpen"
      :is-open="docRefModalOpen"
      :documents="documents"
      @close="docRefModalOpen = false"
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

    <!-- 工作区右下角应用内任务提醒弹窗（切回云文档仍可收到提醒） -->
    <div v-if="activeToast" class="task-reminder-toast" role="status" aria-live="polite">
      <div class="task-reminder-toast-title">{{ activeToast.title }}</div>
      <p class="task-reminder-toast-body">{{ activeToast.body }}</p>
      <div class="task-reminder-toast-actions">
        <template v-if="activeToast.kind === 'single' && activeToast.taskId">
          <button
            type="button"
            class="task-toast-link is-primary"
            @click="handleOpenReminderTask(activeToast.taskId, activeToast.planVersion)"
          >
            查看任务
          </button>
          <button
            type="button"
            class="task-toast-link"
            @click="handleCompleteTaskFromReminder(activeToast.taskId, activeToast.planVersion)"
          >
            完成
          </button>
          <button
            type="button"
            class="task-toast-link"
            @click="handleSnoozeTaskFromReminder(activeToast.taskId, activeToast.planVersion)"
          >
            10 分钟后再提醒
          </button>
        </template>
        <button
          v-else
          type="button"
          class="task-toast-link is-primary"
          @click="activeToast = null; reminderCenterOpen = true"
        >
          打开提醒中心
        </button>
        <button
          type="button"
          class="task-toast-link"
          @click="activeToast?.taskId && markReminderReadLocal(activeToast.taskId, activeToast.planVersion); activeToast = null"
        >
          关闭
        </button>
      </div>
    </div>
  </div>
</template>
