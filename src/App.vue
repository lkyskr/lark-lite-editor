<script setup lang="ts">
import { isImeKey } from './utils/keyboard'; // 识别输入法正在处理的按键，避免误触发编辑命令。
import { showMessage } from './utils/message'; // 引入统一胶囊，展示备份和回收站结果。
import { showPrompt, showConfirm, showAlert } from './utils/dialog'; // 引入统一样式的异步弹窗，等待用户选择后继续原有操作。
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'; // 引入 Vue 组合式 API
import type { Editor } from '@tiptap/vue-3'; // 引入 TipTap 编辑器类型
import {
  PanelLeft, // 侧边栏折叠图标
  ListTree, // 大纲开关图标
  Download, // 导出 Markdown 图标
  Upload, // 导入 Markdown 图标
  Sun, // 浅色模式图标
  Moon, // 暗黑模式图标
  CheckCircle2, // 已保存状态图标
  Clock, // 未保存等待状态图标
  Loader2, // 保存中加载图标
  AlertTriangle, // 保存失败告警图标
  FileWarning, // 仅存本地草稿状态图标
  Database, // SQLite 数据库图标
  HardDrive, // 备份与恢复图标
  Trash2, // 回收站图标
  Search, // 文档内查找替换图标
  History, // 历史记录图标
  BookmarkPlus, // 另存为版本图标
  MoreHorizontal, // 飞书同款顶部更多菜单图标
  ChevronRight, // 面包屑层级分隔箭头
} from 'lucide-vue-next'; // 引入 Lucide Vue 3 图标库
import Sidebar from './components/Sidebar.vue'; // 引入多层级目录树侧边栏
import AppRail from './components/AppRail.vue'; // 引入最左侧一级应用导航栏
import TaskSidebar from './components/TaskSidebar.vue'; // 引入任务模块二级侧边栏
import TasksWorkspace from './components/TasksWorkspace.vue'; // 引入任务主工作区（列表与仪表盘）
import ReminderCenterModal from './components/ReminderCenterModal.vue'; // 引入任务提醒中心弹窗
import OutlinePanel from './components/OutlinePanel.vue'; // 引入右侧大纲面板
import LarkEditor from './components/LarkEditor.vue'; // 引入核心文档画布
import FindReplaceBar from './components/FindReplaceBar.vue'; // 引入文档内查找替换条（E01）
import TrashPage, { type TrashTopEntry } from './components/TrashPage.vue'; // 引入全屏回收站页面组件
import HistoryViewer from './components/HistoryViewer.vue'; // 引入飞书风格全屏历史记录视图（M03）
import GlobalSearchModal from './components/GlobalSearchModal.vue'; // 引入类飞书全局搜索文档弹窗
import DocRefModal from './components/DocRefModal.vue'; // 引入文档与标题引用选择弹窗（M09）
import type { DocItem, DocVersionItem, OutlineHeading } from './types/document'; // 引入类型定义
import { resolveDocRefTarget, type ParsedDocRef } from './utils/docRef'; // 引入内部引用目标解析工具（M09）
import type {
  ClaimedTaskReminderItem, // 已领取任务提醒类型
  ReminderInboxItem, // 提醒中心站内记录类型
  TaskGroupMode, // 任务列表分组模式类型
  TaskItem, // 任务项类型
  TaskListItem, // 任务清单类型
  TaskSavePayload, // 任务写入载荷类型
  TaskScopeKey, // 任务侧栏范围类型
  TaskStatusFilter, // 任务状态筛选类型
  TaskSubTab, // 任务内部页签类型
} from './types/task'; // 引入任务模块类型定义
import {
  createTaskApi, // 新建任务接口
  createTaskListApi, // 新建任务清单接口
  deleteTaskApi, // 删除任务接口
  deleteTaskListApi, // 删除任务清单接口
  fetchTasksBundleApi, // 拉取任务与清单全量接口
  markTaskReminderReadApi, // 标记提醒已读接口
  snoozeTaskApi, // 10 分钟后再提醒接口
  updateTaskApi, // 更新任务接口
  updateTaskListApi, // 更新任务清单接口
} from './utils/taskApi'; // 引入任务 API 客户端
import {
  TASK_LIST_COLOR_PALETTE, // 清单预设颜色池
  formatTaskScheduleCell, // 任务截止时间格式化函数
  matchesTaskScope, // 任务范围匹配函数
} from './utils/taskHelpers'; // 引入任务辅助函数
import {
  TaskReminderScheduler, // 工作区级提醒调度器
  getDesktopNotificationPermission, // 读取桌面通知权限
  requestDesktopNotificationPermission, // 申请桌面通知权限
} from './utils/taskReminder'; // 引入任务提醒调度工具
import { loadActiveDocId, loadTheme, saveActiveDocId, saveTheme } from './utils/storage'; // 引入界面偏好工具
import {
  createBackupApi, // 一键完整备份（B02）
  createDocumentApi, // SQLite 新建文件夹/文档
  createManualVersionApi, // 手动另存为命名版本（M03）
  deleteDocumentApi, // SQLite 级联软删除移入回收站（M01）
  fetchDocumentByIdApi, // 按需拉取单篇文档完整正文（M05）
  fetchDocumentsApi, // SQLite 加载目录元数据或全量节点
  fetchDocVersionsApi, // 拉取文档历史记录列表（M03）
  fetchTrashApi, // 加载回收站列表（M01）
  fetchTrashImpactApi, // 查询彻底删除影响数（M02）
  inspectBackupApi, // 恢复前校验备份（B03）
  listBackupsApi, // 获取本地备份列表
  migrateLocalDocsApi, // 旧版 localStorage 自动迁移
  purgeTrashApi, // 彻底永久删除（M02）
  reorderDocumentApi, // 同级手动排序与精确落点移动（M06）
  restoreBackupApi, // 执行备份恢复（B03）
  restoreDocVersionApi, // 还原指定历史版本（M03）
  restoreTrashApi, // 从回收站恢复（M01）
  updateDocumentApi, // SQLite 更新节点
  type BackupInspectItem, // 备份校验结果类型
} from './utils/api'; // 引入 SQLite API 客户端
import { downloadMarkdownFile, htmlToMarkdown, markdownToHtml } from './utils/markdown'; // 引入 Markdown 转换工具
import { DocumentSaveManager, type DocPatch, type DocSaveSnapshot } from './utils/saveManager'; // 引入按文档隔离的串行保存队列管理器
import {
  detectDraftRecoveryCandidates, // 启动时检测可恢复草稿
  extractPlainTextPreview, // 提取正文纯文本预览摘要
  loadAllDrafts, // 读取本地全部草稿
  removeLocalDraft, // 清除单篇草稿
  saveLocalDraft, // 保存单篇草稿
  type DraftRecoveryCandidate, // 草稿恢复候选类型
} from './utils/draftStorage'; // 引入异常退出草稿存储工具（S04）
import { runLegacyMigration, type LegacyMigrationResult } from './utils/legacyMigration'; // 引入安全旧数据迁移工具（S05）
import {
  loadRecentDocEntries, // 读取最近访问记录（M08）
  recordRecentDocVisit, // 记录实际打开时间（M08）
  removeRecentDocVisits, // 移除已删除文档记录（M08）
  resolveRecentDocs, // 解析有效最近浏览文档（M08）
  type RecentDocEntry, // 最近访问记录类型
} from './utils/recentDocs'; // 引入最近访问记录工具（M08）

const documents = ref<DocItem[]>([]); // 全量文件夹与文档节点数组
const activeDocId = ref(''); // 当前激活文档 ID
const isLoading = ref(true); // 首屏连接 SQLite 加载状态
const loadError = ref<string | null>(null); // 连接错误提示

const sidebarOpen = ref(true); // 左侧目录树展开状态
const sidebarRef = ref<InstanceType<typeof Sidebar> | null>(null); // 持有侧栏实例，供搜索再次命中当前文档时调用定位方法。
const outlineOpen = ref(true); // 右侧大纲面板展开状态
const theme = ref<'light' | 'dark'>(loadTheme()); // 浅色/暗黑主题状态
const headings = ref<OutlineHeading[]>([]); // 当前文档大纲标题列表
const wordCount = ref(0); // 当前文档字数统计
const saveSnapshots = ref<Record<string, DocSaveSnapshot>>({}); // 按文档 ID 存储的保存状态快照映射（S03/S07）
const failedPopoverOpen = ref(false); // 控制其他失败文档定位浮层开关（S07）
const draftCandidates = ref<DraftRecoveryCandidate[]>([]); // 启动时检测到的可恢复本地草稿候选列表（S04）
const draftModalOpen = ref(false); // 控制草稿预览与恢复弹窗开关（S04）
const migrationIssue = ref<Extract<LegacyMigrationResult, { status: 'parse-error' | 'request-error' }> | null>(null); // 旧数据迁移异常提示（S05）
const isRetryingMigration = ref(false); // 重试旧数据迁移加载态（S05）
const conflictModalDocId = ref<string | null>(null); // 当前正在展示冲突处理弹窗的文档 ID（S08）
const backupModalOpen = ref(false); // 控制备份与恢复弹窗开关（B02/B03）
const backupList = ref<BackupInspectItem[]>([]); // 本地备份列表状态（B02/B03）
const scheduleStatus = ref(''); // 打开或刷新备份窗口时获取的定时任务结果。

/** 无参刷新备份列表和定时状态，返回完成的 Promise，异常交由各操作入口提示。 */
async function refreshBackups(): Promise<void> {
  const data = await listBackupsApi(); // 获取同一次请求中的清单与任务状态。
  backupList.value = data.backups; // 更新可恢复的副本列表。
  scheduleStatus.value = data.scheduleStatus; // 显示实际周期、目录及最近的执行结果。
}
const backupBusy = ref(false); // 备份或恢复执行中状态
const activeView = ref<'editor' | 'trash' | 'tasks'>('editor'); // 主工作区当前视图模式（editor 文档 / trash 回收站 / tasks 任务）
const railCompact = ref(typeof window !== 'undefined' ? window.innerWidth < 1100 : false); // 一级应用栏宽窄状态（初始宽小于 1100px 默认窄栏）
const tasks = ref<TaskItem[]>([]); // 全量任务列表状态
const taskLists = ref<TaskListItem[]>([]); // 全量任务清单列表状态
const taskScope = ref<TaskScopeKey>('mine'); // 任务侧栏当前范围（切回文档时保留）
const taskSubTab = ref<TaskSubTab>('list'); // 任务内部当前页签（列表/仪表盘，切回文档时保留）
const taskStatusFilter = ref<TaskStatusFilter>('all'); // 任务列表状态筛选（切回文档时保留）
const taskGroupMode = ref<TaskGroupMode>('due'); // 任务列表分组模式（切回文档时保留）
const taskSearchQuery = ref(''); // 任务列表搜索关键词（切回文档时保留）
const taskNowMs = ref(Date.now()); // 任务时间基准（定时刷新以在跨截止点时自动更新列表与仪表盘）
const tasksWorkspaceRef = ref<InstanceType<typeof TasksWorkspace> | null>(null); // 任务主工作区实例引用（供 Ctrl+K 聚焦搜索与提醒定位）
const reminderCenterOpen = ref(false); // 控制提醒中心弹窗开关
const reminderInbox = ref<ReminderInboxItem[]>([]); // 提醒中心已触发记录列表
const desktopNotifPermission = ref<NotificationPermission | 'unsupported'>(getDesktopNotificationPermission()); // 浏览器桌面通知权限状态
const activeToast = ref<{
  kind: 'single' | 'batch'; // 单条具体提醒或批量错过提醒聚合
  title: string; // 弹窗标题
  body: string; // 弹窗说明正文
  taskId?: string; // 单条对应的任务 ID
  planVersion?: number; // 单条对应的计划版本
} | null>(null); // 右下角应用内任务提醒弹窗状态
let taskClockTimer: number | null = null; // 跨截止时刻自动刷新计时器句柄
let taskReminderScheduler: TaskReminderScheduler | null = null; // 工作区级任务提醒调度器实例
const trashItems = ref<DocItem[]>([]); // 回收站全部已删除节点列表（M01）
const trashBusy = ref(false); // 回收站操作执行中状态
const findBarOpen = ref(false); // 控制文档内查找替换浮层开关（E01）
const findBarFocusReplace = ref(false); // 打开查找替换条时是否直接聚焦替换框（E01）
const globalSearchOpen = ref(false); // 控制全局搜索文档弹窗开关（左上角与右上角统一入口）
const docRefModalOpen = ref(false); // 控制文档与标题引用选择弹窗开关（M09）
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
const historyOpen = ref(false); // 控制全屏历史记录视图开关（M03）
const historyVersions = ref<DocVersionItem[]>([]); // 当前文档的历史版本列表（M03）
const historyLoading = ref(false); // 历史记录加载态
const historyRestoring = ref(false); // 历史版本还原执行态
const serverUpdatedAtMap = new Map<string, number>(); // 记录每篇文档已知的最新服务端 updatedAt（供 S04/S08 对比版本）
const loadedContentIds = new Set<string>(); // 记录已加载完整正文的文档 ID 集合（M05 按需加载）
let activeContentLoadSeq = 0; // 快速切换文档时防止旧响应覆盖新文档的递增请求序号（M05）

const editorRef = shallowRef<Editor | null>(null); // 编辑器实例浅引用（避免深度 Proxy 包装并保持类型一致）
const fileInputRef = ref<HTMLInputElement | null>(null); // 隐藏 Markdown 文件选择器引用

/**
 * 同步更新本地记录的服务端文档版本号映射表
 */
function syncServerVersions(docs: DocItem[]): void { // 定义服务端版本号同步函数
  for (const doc of docs) { // 遍历文档
    serverUpdatedAtMap.set(doc.id, doc.updatedAt); // 记录服务端时间戳
  } // 遍历结束
} // 同步函数结束

/**
 * 实例化按文档隔离的串行保存队列管理器（S01/S02/S03/S04/S06/S07）
 */
const saveManager = new DocumentSaveManager({ // 创建保存管理器实例
  debounceMs: 600, // 保持 600ms 防抖间隔
  persist: (docId, patch, options) => updateDocumentApi(docId, patch, options), // 绑定 SQLite PUT 更新接口并透传乐观锁参数（S08）
  getExpectedUpdatedAt: (docId) => serverUpdatedAtMap.get(docId), // 提供本地已知的服务端最新版本号（S08）
  onSaved: (docId, savedDoc) => { // 服务端保存成功时同步更新本地元数据时间戳
    serverUpdatedAtMap.set(docId, savedDoc.updatedAt); // 更新已知服务端版本号
    documents.value = documents.value.map((item) => // 仅同步服务端时间戳，避免覆盖期间新输入的本地文本
      item.id === docId ? { ...item, updatedAt: savedDoc.updatedAt } : item, // 更新 updatedAt
    ); // 映射结束
  }, // onSaved 结束
  onStateChange: (snapshots) => { // 任意文档保存状态变化时刷新响应式快照
    saveSnapshots.value = snapshots; // 更新全量快照字典
    const currentId = activeDocId.value; // 读取当前文档 ID
    if (currentId && snapshots[currentId]?.isConflict) { // 当前文档触发多窗口冲突时自动弹出冲突处理窗（S08）
      conflictModalDocId.value = currentId; // 锁定待处理冲突文档 ID
    } // 冲突检测结束
  }, // onStateChange 结束
  onDraftChange: (docId, mergedPatch) => { // 本地存在未落盘脏数据时即时写入草稿防异常退出丢失（S04）
    const baseUpdatedAt = serverUpdatedAtMap.get(docId) ?? Date.now(); // 读取编辑基线时间戳
    saveLocalDraft(docId, mergedPatch, baseUpdatedAt); // 按文档落盘草稿
  }, // onDraftChange 结束
  onDraftClear: (docId) => { // 全部落盘或文档删除时清理本地草稿（S04）
    removeLocalDraft(docId); // 移除草稿记录
    draftCandidates.value = draftCandidates.value.filter((c) => c.docId !== docId); // 同步移除恢复候选
  }, // onDraftClear 结束
}); // 保存管理器实例化结束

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

const unreadReminderCount = computed<number>(() => { // 统计未读提醒数量供提醒中心红点展示
  return reminderInbox.value.filter((item) => !item.read).length; // 过滤未读记录数
}); // unreadReminderCount 结束

const defaultTaskListId = computed<string>(() => { // 计算当前范围对应的默认新建清单 ID
  if (taskScope.value.startsWith('list:')) return taskScope.value.slice(5); // 在某清单内时默认归入该清单
  return taskLists.value.find((l) => l.isDefault)?.id ?? taskLists.value[0]?.id ?? ''; // 否则归入默认清单
}); // defaultTaskListId 结束

const trashTopEntries = computed<Array<{ item: DocItem; childCount: number; originalParentExists: boolean }>>(() => { // 仅展示回收站顶层入口节点避免子树重复平铺（M01）
  const trashIdSet = new Set(trashItems.value.map((t) => t.id)); // 回收站节点 ID 集合
  const activeFolderSet = new Set(activeFolders.value.map((f) => f.id)); // 正常文件夹 ID 集合
  const topNodes = trashItems.value.filter((t) => !t.parentId || !trashIdSet.has(t.parentId)); // 过滤出顶层被删入口

  const countDescendants = (rootId: string): number => { // 统计该回收站入口下包含多少已删子项
    const visited = new Set<string>([rootId]); // 集合
    let expanded = true; // 扩展标志
    while (expanded) { // 广度收集
      expanded = false; // 重置
      for (const node of trashItems.value) { // 遍历
        if (node.parentId && visited.has(node.parentId) && !visited.has(node.id)) { // 命中后代
          visited.add(node.id); // 加入
          expanded = true; // 继续
        } // 匹配结束
      } // 循环结束
    } // 扩展结束
    return visited.size - 1; // 排除自身
  }; // 统计结束

  return topNodes.map((item) => ({ // 组装展示条目
    item, // 入口节点
    childCount: countDescendants(item.id), // 包含子项数
    originalParentExists: item.parentId === null || activeFolderSet.has(item.parentId), // 原父目录是否仍在正常目录树中
  })); // 映射结束
}); // trashTopEntries 结束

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
  if (saveManager.hasAnyUnsavedChanges()) { // 存在未落盘修改时冲刷并提示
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
  saveManager.markDeleted(subtreeIds); // S06：删除前先取消这些节点的待发定时器并屏蔽在途保存响应

  let deleted = false; // 记录本次服务端删除是否完成，区分删除失败和后续列表更新失败。
  try { // 执行级联删除
    showMessage('删除中...', 'loading'); // 用户确认后才显示删除进度。
    const deletedIds = await deleteDocumentApi(id); // 获取服务端实际删除的全部 ID
    deleted = true; // 服务端已完成删除，后续操作失败也不会撤销删除。
    saveManager.markDeleted(deletedIds); // 二次确认清理服务端返回的全部被删节点状态
    recentDocEntries.value = removeRecentDocVisits(deletedIds); // M08：已删除文档自动从最近访问中移除
    const deletedSet = new Set(deletedIds); // 转为集合
    openedDocIds.value = openedDocIds.value.filter((oid) => !deletedSet.has(oid)); // 同步从左侧历史栏移除已删除文档
    saveOpenedDocIds(openedDocIds.value); // 持久化更新后的已打开列表
    const remaining = documents.value.filter((item) => !deletedSet.has(item.id)); // 过滤剩余节点
    const remainingDocs = remaining.filter((item) => !item.isFolder); // 筛选剩余文档

    if (remainingDocs.length === 0) { // 文档删空时自动兜底新建一篇
      const fresh = await createDocumentApi({ title: '无标题文档', isFolder: false, parentId: null }); // 新建兜底
      documents.value = [fresh, ...remaining]; // 更新列表
      activeDocId.value = fresh.id; // 激活新文档
    } else { // 还有剩余文档
      documents.value = remaining; // 更新列表
      if (deletedSet.has(activeDocId.value)) activeDocId.value = remainingDocs[0].id; // 自动切换
    } // 判断结束
    if (activeView.value === 'trash') { // 若当前正处于回收站页面，实时刷新列表展示新移入条目
      trashItems.value = await fetchTrashApi(); // 拉取最新回收站数据
    } // 实时刷新结束
    showMessage('已删除', 'success'); // 文档或文件夹及其子项删除完成。
  } catch (err) { // 异常处理
    showMessage(deleted ? '已删除，但页面更新失败，请刷新' : '删除失败', 'error'); // 根据实际删除结果提示异常。
    console.error('删除失败:', err); // 打印日志
  } // 捕获结束
} // 删除结束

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
  const fullDoc = (await ensureDocContentLoaded(doc.id)) ?? doc; // M05：导出前确保获取完整正文
  downloadMarkdownFile(fullDoc.title, htmlToMarkdown(fullDoc.content, fullDoc.title)); // 转换并下载
} // 导出结束

/**
 * 导出当前打开的文档为 Markdown 文件
 */
function handleExportCurrentMarkdown(): void { // 定义导出当前文档函数
  if (activeDoc.value) void handleExportSpecificDoc(activeDoc.value); // 复用导出逻辑
} // 导出结束

/**
 * 导入本地 Markdown 文件到当前文档所在目录
 */
function handleImportMarkdown(event: Event): void { // 定义导入 Markdown 函数
  const input = event.target as HTMLInputElement; // 强转输入元素
  const file = input.files?.[0]; // 读取选中文件
  if (!file) return; // 未选退出

  const reader = new FileReader(); // 创建文件读取器
  reader.onload = async () => { // 读取完成回调
    const rawText = typeof reader.result === 'string' ? reader.result : ''; // 提取纯文本
    const { title, html } = markdownToHtml(rawText); // 解析为标题与 HTML
    const fallbackTitle = file.name.replace(/\.(md|markdown|txt)$/i, ''); // 文件名兜底
    try { // 写入 SQLite
      const created = await createDocumentApi({ // 新建文档
        title: title === '导入的文档' ? fallbackTitle : title, // 文档标题
        content: html, // 正文 HTML
        isFolder: false, // 文档节点
        parentId: activeDoc.value?.parentId ?? null, // 导入到当前所在目录
      }); // 创建结束
      documents.value = [created, ...documents.value]; // 插入列表
      activeDocId.value = created.id; // 切换打开
    } catch (err) { // 异常处理
      console.error('导入 Markdown 失败:', err); // 打印日志
    } // 捕获结束
  }; // onload 结束
  reader.readAsText(file, 'utf-8'); // 按 UTF-8 读取
  input.value = ''; // 重置选择框
} // 导入结束

/**
 * 点击右侧大纲条目平滑滚动定位至目标标题
 */
function handleJumpToHeading(pos: number): void { // 定义大纲跳转函数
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
 * 打开备份与恢复弹窗并加载本地备份清单（B02/B03）
 */
async function handleOpenBackupModal(): Promise<void> { // 定义打开备份弹窗函数
  backupModalOpen.value = true; // 打开弹窗
  backupBusy.value = true; // 开启加载态
  try { // 加载本地备份列表
    await refreshBackups(); // 打开窗口时同步定时状态。
  } catch (err) { // 异常处理
    showMessage(err instanceof Error ? err.message : '读取备份列表失败', 'error'); // 展示错误
  } finally { // 结束加载态
    backupBusy.value = false; // 关闭加载态
  } // finally 结束
} // 打开备份弹窗结束

/**
 * 一键创建包含 WAL 一致性快照、图片与清单的完整备份（B02）
 */
async function handleCreateBackup(): Promise<void> { // 定义一键备份函数
  if (backupBusy.value) return; // 防重复点击
  backupBusy.value = true; // 开启忙碌态
  try { // 先冲刷当前待保存内容再备份
    await saveManager.flushAll(); // 冲刷未落盘修改
    const manifest = await createBackupApi(); // 触发后端一致性热备份
    await refreshBackups(); // 手动备份完成后刷新清单。
    showMessage(`备份成功：${manifest.backupId}（文档 ${manifest.documentCount} 篇，文件夹 ${manifest.folderCount} 个，图片 ${manifest.uploadFileCount} 张）`, 'success'); // 成功提示
  } catch (err) { // 异常处理
    showMessage(err instanceof Error ? err.message : '创建备份失败', 'error'); // 展示错误
  } finally { // 结束忙碌态
    backupBusy.value = false; // 关闭忙碌态
  } // finally 结束
} // 一键备份结束

/**
 * 恢复指定备份：先调用只读校验展示文档数与缺失图片，二次确认后再安全恢复（B03）
 */
async function handleRestoreBackup(backupId: string): Promise<void> { // 定义备份恢复函数
  if (backupBusy.value) return; // 防重入
  backupBusy.value = true; // 开启忙碌态
  try { // 第一步：恢复前只读校验
    const check = await inspectBackupApi(backupId); // 请求后端校验
    if (!check.valid || !check.manifest) { // 损坏备份明确拒绝
      showMessage(`无法恢复该备份：${check.error || '备份文件已损坏'}`, 'error'); // 展示失败原因
      return; // 终止恢复
    } // 校验结束

    const missingText = check.manifest.missingUploads.length > 0 // 构造缺失图片告警文案
      ? `\n注意：检测到 ${check.manifest.missingUploads.length} 张引用图片缺失（${check.manifest.missingUploads.slice(0, 3).join('、')}）。` // 缺失告警
      : '\n所有引用图片均完整。'; // 图片完整提示
    const confirmMsg = `确定要从备份「${backupId}」恢复吗？\n校验通过：文档 ${check.manifest.documentCount} 篇、文件夹 ${check.manifest.folderCount} 个。${missingText}\n\n恢复前系统会自动为当前数据创建一份安全备份。`; // 二次确认文案
    if (!(await showConfirm(confirmMsg))) return; // 取消恢复

    const res = await restoreBackupApi(backupId); // 执行安全恢复
    syncServerVersions(res.docs); // 同步恢复后的文档版本号
    documents.value = res.docs; // 替换文档列表
    const editable = res.docs.filter((d) => !d.isFolder); // 筛选可编辑文档
    if (editable.length > 0) activeDocId.value = editable[0].id; // 切换到首篇文档
    await refreshTasksData(); // 备份恢复后同步刷新任务与清单列表
    await refreshBackups(); // 恢复后刷新清单，包括刚生成的安全备份。
    showMessage(`恢复成功！当前库已自动留存安全备份：${res.safetyBackup.backupId}`, 'success'); // 反馈成功
  } catch (err) { // 异常处理
    showMessage(err instanceof Error ? err.message : '恢复备份失败', 'error'); // 展示错误
  } finally { // 结束忙碌态
    backupBusy.value = false; // 关闭忙碌态
  } // finally 结束
} // 备份恢复结束

/**
 * 切换到回收站页面并拉取最新已删除节点列表（M01）
 */
async function handleOpenTrashPage(): Promise<void> { // 定义切换回收站页面函数
  if (activeView.value === 'editor' && activeDoc.value) { // 离开编辑页前先冲刷当前文档未落盘变更
    void saveManager.flush(activeDoc.value.id); // 触发冲刷保存
  } // 冲刷结束
  activeView.value = 'trash'; // 切换到回收站页面视图
  findBarOpen.value = false; // 关闭编辑器查找替换条
  failedPopoverOpen.value = false; // 关闭问题文档浮层
  trashBusy.value = true; // 开启加载态
  try { // 拉取回收站数据
    trashItems.value = await fetchTrashApi(); // 请求回收站列表
  } catch (err) { // 异常处理
    showMessage(err instanceof Error ? err.message : '读取回收站失败', 'error'); // 错误提示
  } finally { // 结束加载态
    trashBusy.value = false; // 关闭加载态
  } // finally 结束
} // 切换回收站页面结束

/**
 * 从回收站恢复单个或多个条目及整棵子树（支持原父目录缺失时指定新目标目录 M01）
 */
async function handleRestoreTrashItems(payload: { entries: TrashTopEntry[]; targetParentId?: string | null }): Promise<void> { // 定义批量/单条恢复函数
  if (trashBusy.value || payload.entries.length === 0) return; // 防重入与空校验
  trashBusy.value = true; // 开启忙碌态
  try { // 逐项执行恢复
    let totalRestored = 0; // 累计恢复节点总数
    for (const entry of payload.entries) { // 遍历待恢复条目
      const targetParentId = entry.originalParentExists // 决定恢复目标父目录
        ? undefined // 原父目录存在时直接恢复至原位置
        : (payload.targetParentId ?? null); // 原父目录缺失时采用用户所选目录（null 表示根目录）
      const res = await restoreTrashApi(entry.item.id, targetParentId); // 请求后端原子恢复
      syncServerVersions(res.docs); // 同步恢复后的文档版本号
      documents.value = res.docs; // 刷新正常文档树
      trashItems.value = res.trash; // 刷新回收站列表
      totalRestored += res.restoredIds.length; // 累加恢复项数
    } // 遍历结束
    if (payload.entries.length === 1) { // 单条恢复提示文案
      const firstTitle = payload.entries[0].item.title || '未命名文档'; // 标题兜底
      showMessage(`已恢复「${firstTitle}」（共恢复 ${totalRestored} 项）`, 'success'); // 单条成功提示
    } else { // 批量恢复提示文案
      showMessage(`已批量恢复 ${payload.entries.length} 个条目（共恢复 ${totalRestored} 项）`, 'success'); // 批量成功提示
    } // 提示分支结束
  } catch (err) { // 异常处理
    showMessage(err instanceof Error ? err.message : '恢复失败', 'error'); // 错误提示
  } finally { // 结束忙碌态
    trashBusy.value = false; // 关闭忙碌态
  } // finally 结束
} // 恢复函数结束

/**
 * 打开当前文档的全屏历史记录视图（先冲刷未落盘修改再拉取最新时间轴 M03）
 */
async function handleOpenHistoryViewer(): Promise<void> { // 定义打开历史记录函数
  const doc = activeDoc.value; // 当前文档
  if (!doc) return; // 无文档退出
  moreMenuOpen.value = false; // 关闭更多菜单
  historyOpen.value = true; // 打开全屏历史记录视图
  historyLoading.value = true; // 开启加载态
  try { // 先冲刷当前未保存修改，保证历史记录包含最新内容
    await saveManager.flush(doc.id); // 冲刷待保存修改
    historyVersions.value = await fetchDocVersionsApi(doc.id); // 拉取完整历史记录时间轴
  } catch (err) { // 异常处理
    console.error('加载历史记录失败:', err); // 打印日志
    historyVersions.value = []; // 兜底空数组
  } finally { // 结束加载态
    historyLoading.value = false; // 关闭加载态
  } // finally 结束
} // 打开历史记录结束

/**
 * 手动将当前文档另存为命名版本（M03）
 */
async function handleSaveManualVersion(): Promise<void> { // 定义另存为版本函数
  const doc = activeDoc.value; // 当前文档
  if (!doc) return; // 无文档退出
  moreMenuOpen.value = false; // 关闭更多菜单
  const defaultName = `版本 ${new Date().toLocaleString('zh-CN', { hour12: false })}`; // 默认建议版本名
  const name = await showPrompt('请输入版本名称（例如：初稿定稿、评审前备份）：', defaultName); // 弹出命名输入框
  if (name === null) return; // 取消退出
  try { // 先冲刷当前修改再打命名版本标签
    await saveManager.flush(doc.id); // 冲刷待保存修改
    const res = await createManualVersionApi(doc.id, name.trim() || defaultName); // 创建手动命名版本
    historyVersions.value = res.versions; // 刷新历史记录时间轴
    await showAlert(`已另存为版本「${res.version.versionName}」`); // 成功提示
  } catch (err) { // 异常处理
    await showAlert(err instanceof Error ? err.message : '另存为版本失败'); // 失败提示
  } // 捕获结束
} // 另存为版本结束

/**
 * 还原指定历史版本：恢复前后端自动保留当前版本快照，避免二次误操作（M03）
 */
async function handleRestoreHistoryVersion(version: DocVersionItem): Promise<void> { // 定义版本还原函数
  const doc = activeDoc.value; // 当前文档
  if (!doc || historyRestoring.value) return; // 防重入
  const label = version.versionName ? `命名版本「${version.versionName}」` : '该历史记录'; // 展示文案
  const confirmed = await showConfirm(`确定要将文档还原至${label}吗？\n\n系统会在还原前自动保存当前最新版本到历史记录中，随时可以再次找回。`); // 二次确认
  if (!confirmed) return; // 取消退出

  historyRestoring.value = true; // 开启还原态
  try { // 调用后端原子还原接口
    await saveManager.flush(doc.id); // 先确保当前最新状态落盘
    const res = await restoreDocVersionApi(doc.id, version.id); // 执行原子还原
    serverUpdatedAtMap.set(res.doc.id, res.doc.updatedAt); // 同步最新服务端版本号
    loadedContentIds.add(res.doc.id); // 标记正文已加载
    documents.value = documents.value.map((item) => (item.id === res.doc.id ? res.doc : item)); // 更新内存文档触发编辑器刷新
    historyVersions.value = res.versions; // 刷新时间轴（含刚自动保存的恢复前快照）
    historyOpen.value = false; // 返回文档编辑界面查看还原结果
  } catch (err) { // 异常处理
    await showAlert(err instanceof Error ? err.message : '还原历史记录失败'); // 报错提示
  } finally { // 结束还原态
    historyRestoring.value = false; // 关闭还原态
  } // finally 结束
} // 版本还原函数结束

/**
 * 彻底永久删除回收站中的单个或多个条目：先汇总查询受影响文档与文件夹数，二次确认后再移除（M02）
 */
async function handlePurgeTrashItems(items: DocItem[]): Promise<void> { // 定义批量/单条彻底删除函数
  if (trashBusy.value || items.length === 0) return; // 防重入与空校验
  trashBusy.value = true; // 开启忙碌态
  try { // 第一步：汇总查询全部待删项的影响范围
    const impacts = await Promise.all(items.map((item) => fetchTrashImpactApi(item.id))); // 并行查询受影响统计
    const totalDocs = impacts.reduce((sum, imp) => sum + imp.documentCount, 0); // 汇总文档数
    const totalFolders = impacts.reduce((sum, imp) => sum + imp.folderCount, 0); // 汇总文件夹数
    const totalCount = impacts.reduce((sum, imp) => sum + imp.total, 0); // 汇总总节点数

    const targetLabel = items.length === 1 // 构造确认弹窗目标名称
      ? `「${items[0].title || '未命名文档'}」` // 单个条目名称
      : `选中的 ${items.length} 个条目`; // 多个条目描述
    const confirmMsg = `确定要彻底删除${targetLabel}吗？\n\n本次操作将永久移除：${totalDocs} 篇文档、${totalFolders} 个文件夹（共 ${totalCount} 项），删除后无法恢复！`; // 二次确认文案
    if (!(await showConfirm(confirmMsg))) return; // 取消操作不改变任何数据

    showMessage('删除中...', 'loading'); // 二次确认后显示进度，沿用已有的彻底删除结果提示。
    let totalPurged = 0; // 累计彻底删除节点总数
    for (const item of items) { // 第二步：逐项执行永久物理删除
      const res = await purgeTrashApi(item.id); // 调用彻底删除接口
      trashItems.value = res.trash; // 刷新回收站列表
      totalPurged += res.purgedIds.length; // 累加删除项数
    } // 遍历结束
    showMessage(`已彻底删除 ${totalPurged} 项`, 'success'); // 成功提示
  } catch (err) { // 异常处理
    showMessage(err instanceof Error ? err.message : '彻底删除失败', 'error'); // 错误提示
  } finally { // 结束忙碌态
    trashBusy.value = false; // 关闭忙碌态
  } // finally 结束
} // 彻底删除函数结束

/**
 * 拉取最新任务与任务清单数据并同步刷新时间基准
 */
async function refreshTasksData(): Promise<void> { // 定义任务数据刷新函数
  try { // 请求任务数据
    const bundle = await fetchTasksBundleApi(); // 拉取全量任务与清单
    tasks.value = bundle.tasks; // 更新任务列表
    taskLists.value = bundle.lists; // 更新清单列表
    taskNowMs.value = Date.now(); // 同步时间基准
  } catch (err) { // 异常处理
    console.error('加载任务数据失败:', err); // 打印日志
  } // 捕获结束
} // 刷新任务结束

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

/**
 * 切换任务侧栏范围（同时重置局部筛选并返回列表）
 */
function handleSelectTaskScope(scope: TaskScopeKey): void { // 定义切换任务范围函数
  taskScope.value = scope; // 更新当前范围
  taskStatusFilter.value = 'all'; // 清除状态筛选
  taskSearchQuery.value = ''; // 清除关键词筛选
  taskSubTab.value = 'list'; // 返回列表页签
} // 切换范围结束

/**
 * 新建任务清单
 */
async function handleCreateTaskList(): Promise<void> { // 定义新建清单函数
  const name = await showPrompt('请输入新任务清单名称：', ''); // 弹出输入框
  if (name === null) return; // 取消退出
  const trimmed = name.trim(); // 清洗名称
  if (!trimmed) { // 空名称提示
    showMessage('清单名称不能为空', 'error'); // 提示错误
    return; // 终止
  } // 空校验结束
  const color = TASK_LIST_COLOR_PALETTE[taskLists.value.length % TASK_LIST_COLOR_PALETTE.length]; // 轮换分配默认颜色
  try { // 提交新建
    const created = await createTaskListApi({ name: trimmed, color }); // 写入 SQLite
    taskLists.value = [...taskLists.value, created]; // 追加到清单列表
    taskScope.value = `list:${created.id}`; // 选中新清单
    showMessage(`已新建清单「${created.name}」`, 'success'); // 成功提示
  } catch (err) { // 异常处理
    showMessage(err instanceof Error ? err.message : '新建清单失败', 'error'); // 错误提示
  } // 捕获结束
} // 新建清单结束

/**
 * 重命名任务清单
 */
async function handleRenameTaskList(list: TaskListItem): Promise<void> { // 定义重命名清单函数
  const nextName = await showPrompt('请输入新的清单名称：', list.name); // 弹出输入框
  if (nextName === null) return; // 取消退出
  const trimmed = nextName.trim(); // 清洗名称
  if (!trimmed || trimmed === list.name) return; // 未变更退出
  try { // 提交更新
    const updated = await updateTaskListApi(list.id, { name: trimmed }); // 持久化更新
    taskLists.value = taskLists.value.map((item) => (item.id === updated.id ? updated : item)); // 更新本地列表
    showMessage('清单名称已更新', 'success'); // 成功提示
  } catch (err) { // 异常处理
    showMessage(err instanceof Error ? err.message : '重命名清单失败', 'error'); // 错误提示
  } // 捕获结束
} // 重命名清单结束

/**
 * 归档或取消归档指定任务清单
 */
async function handleArchiveTaskList(payload: { list: TaskListItem; archived: boolean }): Promise<void> { // 定义归档清单函数
  try { // 提交更新
    const updated = await updateTaskListApi(payload.list.id, { archived: payload.archived }); // 持久化归档状态
    taskLists.value = taskLists.value.map((item) => (item.id === updated.id ? updated : item)); // 更新本地列表
    showMessage(payload.archived ? `已归档清单「${updated.name}」` : `已取消归档「${updated.name}」`, 'success'); // 成功提示
  } catch (err) { // 异常处理
    showMessage(err instanceof Error ? err.message : '更新归档状态失败', 'error'); // 错误提示
  } // 捕获结束
} // 归档清单结束

/**
 * 删除非默认任务清单（其下任务自动迁移至默认清单）
 */
async function handleDeleteTaskList(list: TaskListItem): Promise<void> { // 定义删除清单函数
  if (list.isDefault) return; // 默认清单不可删除
  const confirmed = await showConfirm(`确定要删除清单「${list.name}」吗？\n该清单下的所有任务将自动移至默认清单。`); // 二次确认
  if (!confirmed) return; // 取消退出
  try { // 提交删除与迁移
    const res = await deleteTaskListApi(list.id); // 事务删除并迁移
    taskLists.value = res.lists; // 刷新清单列表
    tasks.value = res.tasks; // 刷新任务归属
    if (taskScope.value === `list:${list.id}`) taskScope.value = 'mine'; // 若当前正查看该清单则切回我负责的
    showMessage(`已删除清单「${list.name}」，${res.movedCount} 项任务已移至默认清单`, 'success'); // 成功提示
  } catch (err) { // 异常处理
    showMessage(err instanceof Error ? err.message : '删除清单失败', 'error'); // 错误提示
  } // 捕获结束
} // 删除清单结束

/**
 * 列表底部回车快捷创建任务
 */
async function handleQuickCreateTask(title: string): Promise<void> { // 定义快捷建任务函数
  try { // 写入 SQLite
    const created = await createTaskApi({ // 新建默认无时间无提醒任务
      title, // 标题
      listId: defaultTaskListId.value, // 继承当前清单或默认清单
      isAllDay: false, // 默认无日期
      reminderPreset: 'none', // 默认不提醒
    }); // 请求结束
    tasks.value = [created, ...tasks.value]; // 插入任务列表
    if (!matchesTaskScope(created, taskScope.value, taskNowMs.value)) { // 避免新任务被当前筛选范围隐藏
      taskScope.value = 'mine'; // 切回我负责的展示结果
    } // 范围兜底结束
    showMessage('已新建任务', 'success'); // 成功提示
  } catch (err) { // 异常处理
    showMessage(err instanceof Error ? err.message : '新建任务失败', 'error'); // 错误提示
  } // 捕获结束
} // 快捷建任务结束

/**
 * 行内直接更新任务的标题、起止时间、提醒计划或所属清单（无弹窗）
 */
async function handleInlineUpdateTask(payload: { taskId: string; data: TaskSavePayload }): Promise<void> { // 定义行内更新任务函数
  try { // 提交局部更新
    const updated = await updateTaskApi(payload.taskId, payload.data); // 写入 SQLite
    tasks.value = tasks.value.map((item) => (item.id === updated.id ? updated : item)); // 更新本地列表
    taskNowMs.value = Date.now(); // 同步时间基准
  } catch (err) { // 异常处理
    showMessage(err instanceof Error ? err.message : '更新任务失败', 'error'); // 展示校验或网络错误
  } // 捕获结束
} // 行内更新结束

/**
 * 在所属清单单元格浮层中新建清单并立即将该任务归入新清单
 */
async function handleCreateAndAssignList(payload: { taskId: string; name: string }): Promise<void> { // 定义新建并分配清单函数
  const color = TASK_LIST_COLOR_PALETTE[taskLists.value.length % TASK_LIST_COLOR_PALETTE.length]; // 轮换分配颜色
  try { // 先建清单再更新任务归属
    const createdList = await createTaskListApi({ name: payload.name, color }); // 写入新清单
    taskLists.value = [...taskLists.value, createdList]; // 追加到清单列表
    const updatedTask = await updateTaskApi(payload.taskId, { listId: createdList.id }); // 更新任务归属
    tasks.value = tasks.value.map((item) => (item.id === updatedTask.id ? updatedTask : item)); // 刷新任务列表
    showMessage(`已新建清单「${createdList.name}」并移动任务`, 'success'); // 成功提示
  } catch (err) { // 异常处理
    showMessage(err instanceof Error ? err.message : '新建并分配清单失败', 'error'); // 错误提示
  } // 捕获结束
} // 新建并分配结束

/**
 * 删除任务并取消关联提醒计划
 */
async function handleDeleteTask(taskId: string): Promise<void> { // 定义删除任务函数
  const target = tasks.value.find((t) => t.id === taskId); // 查找任务
  const confirmed = await showConfirm(`确定要删除任务「${target?.title || '未命名任务'}」吗？删除后关联的提醒计划也会同步取消。`); // 二次确认
  if (!confirmed) return; // 取消退出
  try { // 执行删除
    await deleteTaskApi(taskId); // 调用删除接口
    tasks.value = tasks.value.filter((t) => t.id !== taskId); // 移除本地任务
    reminderInbox.value = reminderInbox.value.filter((r) => r.taskId !== taskId); // 清理相关提醒记录
    if (activeToast.value?.taskId === taskId) activeToast.value = null; // 关闭对应弹窗
    showMessage('任务已删除', 'success'); // 成功提示
  } catch (err) { // 异常处理
    showMessage(err instanceof Error ? err.message : '删除任务失败', 'error'); // 错误提示
  } // 捕获结束
} // 删除任务结束

/**
 * 勾选完成或重新打开任务
 */
async function handleToggleTaskComplete(payload: { task: TaskItem; completed: boolean }): Promise<void> { // 定义完成状态切换函数
  try { // 提交状态变更
    const updated = await updateTaskApi(payload.task.id, { completed: payload.completed }); // 持久化到 SQLite
    tasks.value = tasks.value.map((item) => (item.id === updated.id ? updated : item)); // 更新本地状态
    if (payload.completed && activeToast.value?.taskId === payload.task.id) { // 完成任务时收起对应提醒弹窗
      activeToast.value = null; // 隐藏弹窗
    } // 收起结束
    taskNowMs.value = Date.now(); // 同步时间基准
  } catch (err) { // 异常处理
    showMessage(err instanceof Error ? err.message : '更新任务状态失败', 'error'); // 错误提示
  } // 捕获结束
} // 切换完成结束

/**
 * 处理工作区调度器原子领取到的到期提醒（多条错过提醒聚合为一条，单条直接弹出右下角卡片）
 */
function handleClaimedReminders(items: ClaimedTaskReminderItem[]): void { // 定义领取提醒处理函数
  const now = Date.now(); // 当前到达时刻
  for (const item of items) { // 写入提醒中心记录（按 taskId:planVersion 去重）
    const key = `${item.taskId}:${item.planVersion}`; // 构造唯一键
    if (!reminderInbox.value.some((entry) => entry.key === key)) { // 去重插入顶部
      reminderInbox.value = [ // 前置最新提醒
        {
          key, // 唯一键
          taskId: item.taskId, // 任务 ID
          planVersion: item.planVersion, // 计划版本
          taskTitle: item.taskTitle, // 标题
          isAllDay: item.isAllDay, // 全天标记
          dueAt: item.dueAt, // 具体截止时刻
          dueDate: item.dueDate, // 全天截止日
          triggeredAt: now, // 触发时刻
          read: false, // 初始未读
        },
        ...reminderInbox.value, // 保留历史记录
      ]; // 数组更新结束
    } // 去重结束
  } // 遍历结束

  if (items.length === 1) { // 单条提醒展示完整操作卡片
    const first = items[0]; // 取出单条
    const dueLabel = formatTaskScheduleCell({ isAllDay: first.isAllDay, ms: first.dueAt, dateStr: first.dueDate }, now); // 格式化截止时间
    activeToast.value = { // 显示右下角弹窗
      kind: 'single', // 单条模式
      title: '任务提醒', // 弹窗标题
      body: `${first.taskTitle} · ${dueLabel} 截止`, // 正文
      taskId: first.taskId, // 关联任务 ID
      planVersion: first.planVersion, // 关联版本
    }; // 状态更新结束
  } else if (items.length > 1) { // 启动或唤醒补查到多条错过提醒时聚合为一条
    const previewNames = items.slice(0, 3).map((i) => i.taskTitle).join('、'); // 预览前三条
    activeToast.value = { // 显示聚合弹窗
      kind: 'batch', // 聚合模式
      title: `你有 ${items.length} 条错过的任务提醒`, // 聚合标题
      body: `${previewNames}${items.length > 3 ? ' 等' : ''}，可在提醒中心逐项处理`, // 聚合摘要
    }; // 状态更新结束
  } // 单条/多条判断结束
  void refreshTasksData(); // 同步刷新任务与提醒计划状态
} // 领取提醒处理结束

/**
 * 将指定任务提醒标记为已读并同步到服务端
 */
function markReminderReadLocal(taskId: string, planVersion?: number): void { // 定义已读标记函数
  reminderInbox.value = reminderInbox.value.map((entry) => // 更新本地已读态
    entry.taskId === taskId && (planVersion === undefined || entry.planVersion === planVersion)
      ? { ...entry, read: true } // 标为已读
      : entry, // 保持不变
  ); // 映射结束
  if (planVersion !== undefined) { // 通知服务端记录 read_at
    void markTaskReminderReadApi(taskId, planVersion); // 异步上报已读
  } // 上报结束
} // 已读标记结束

/**
 * 点击提醒定位并高亮对应任务行（切入任务模块列表并标记已读，不弹详情模态框）
 */
async function handleOpenReminderTask(taskId: string, planVersion?: number): Promise<void> { // 定义打开提醒任务函数
  markReminderReadLocal(taskId, planVersion); // 标记已读
  activeToast.value = null; // 收起弹窗
  reminderCenterOpen.value = false; // 关闭提醒中心
  await handleSwitchAppModule('tasks'); // 安全切入任务模块
  if (activeView.value !== 'tasks') return; // 保存失败时停留文档页
  taskScope.value = 'mine'; // 确保该任务在当前范围内可见
  taskStatusFilter.value = 'all'; // 清除状态过滤
  taskSearchQuery.value = ''; // 清除关键词过滤
  taskSubTab.value = 'list'; // 切到列表页签
  await tasksWorkspaceRef.value?.focusTaskRow(taskId); // 滚动定位并高亮对应任务行
} // 打开提醒任务结束

/**
 * 在提醒卡片或提醒中心直接完成对应任务
 */
async function handleCompleteTaskFromReminder(taskId: string, planVersion?: number): Promise<void> { // 定义提醒直接完成函数
  markReminderReadLocal(taskId, planVersion); // 标记已读
  try { // 提交完成
    const updated = await updateTaskApi(taskId, { completed: true }); // 标记完成并取消提醒
    tasks.value = tasks.value.map((item) => (item.id === updated.id ? updated : item)); // 更新任务列表
    if (activeToast.value?.taskId === taskId) activeToast.value = null; // 关闭弹窗
    showMessage(`已完成任务「${updated.title}」`, 'success'); // 成功提示
  } catch (err) { // 异常处理
    showMessage(err instanceof Error ? err.message : '完成任务失败', 'error'); // 错误提示
  } // 捕获结束
} // 提醒完成结束

/**
 * 在提醒卡片或提醒中心点击“10 分钟后再提醒”（只移动下一次通知，不改截止时间）
 */
async function handleSnoozeTaskFromReminder(taskId: string, planVersion?: number): Promise<void> { // 定义 10 分钟后再提醒函数
  markReminderReadLocal(taskId, planVersion); // 标记旧版本已读
  try { // 调用后端稍后提醒接口
    const updated = await snoozeTaskApi(taskId, 10); // 顺延 10 分钟
    tasks.value = tasks.value.map((item) => (item.id === updated.id ? updated : item)); // 刷新本地任务
    if (activeToast.value?.taskId === taskId) activeToast.value = null; // 收起当前弹窗
    showMessage('已设为 10 分钟后再提醒（截止时间不变）', 'success'); // 成功提示
  } catch (err) { // 异常处理
    showMessage(err instanceof Error ? err.message : '设置稍后提醒失败', 'error'); // 错误提示
  } // 捕获结束
} // 稍后提醒结束

/**
 * 用户在提醒中心主动点击开启浏览器桌面通知权限
 */
async function handleEnableDesktopNotification(): Promise<void> { // 定义开启桌面通知函数
  const perm = await requestDesktopNotificationPermission(); // 申请权限
  desktopNotifPermission.value = perm; // 更新界面状态
  if (perm === 'granted') { // 授权成功
    showMessage('已开启浏览器桌面通知', 'success'); // 成功提示
  } else if (perm === 'denied') { // 被拒绝时降级站内提醒
    showMessage('桌面通知未获授权，将继续通过站内弹窗提醒', 'info'); // 友好说明
  } // 状态分支结束
} // 开启桌面通知结束

/**
 * 在提醒中心点击预览右下角提醒弹窗
 */
function handlePreviewReminderToast(): void { // 定义预览提醒弹窗函数
  reminderCenterOpen.value = false; // 关闭提醒中心
  const candidate = tasks.value.find((t) => t.completedAt === null); // 优先取一条未完成任务演示
  if (candidate) { // 存在真实任务时绑定其操作
    const dueLabel = formatTaskScheduleCell({ isAllDay: candidate.isAllDay, ms: candidate.dueAt, dateStr: candidate.dueDate }, taskNowMs.value); // 格式化截止
    activeToast.value = { // 显示预览弹窗
      kind: 'single', // 单条模式
      title: '任务提醒（预览）', // 标明预览
      body: `${candidate.title} · ${dueLabel === '—' ? '未设置截止时间' : `${dueLabel} 截止`}`, // 正文
      taskId: candidate.id, // 任务 ID
      planVersion: candidate.reminder?.planVersion, // 版本
    }; // 状态更新结束
  } else { // 无任务时展示纯示例文案
    activeToast.value = { // 显示示例弹窗
      kind: 'batch', // 纯提示
      title: '任务提醒（预览）', // 标题
      body: '暂无待办任务，创建任务并设置提醒后将在此处弹出通知', // 正文
    }; // 状态更新结束
  } // 分支结束
} // 预览弹窗结束
</script>

<template>
  <div v-if="isLoading" class="lark-status-screen">
    <Database :size="28" />
    <span>正在连接本地 SQLite 数据库...</span>
  </div>

  <div v-else-if="loadError || !activeDoc" class="lark-status-screen is-error">
    <Database :size="28" />
    <span>{{ loadError || '未能加载文档数据' }}</span>
    <button type="button" class="topbar-action-btn" @click="handleReloadPage">重新连接</button>
  </div>

  <div v-else class="lark-app-shell" @click="moreMenuOpen = false">
    <!-- 最左侧一级应用栏：收起模块目录时仍常驻保留 -->
    <AppRail
      :active-module="activeView === 'tasks' ? 'tasks' : 'docs'"
      :active-doc-id="activeView === 'editor' ? activeDoc.id : ''"
      :is-task-stats-active="activeView === 'tasks' && taskSubTab === 'dashboard' && taskScope === 'mine'"
      :compact="railCompact"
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
      :is-open="sidebarOpen"
      :is-trash-active="activeView === 'trash'"
      @select-doc="handleSelectDoc"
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
        @toggle-sidebar="sidebarOpen = !sidebarOpen"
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
        @toggle-sidebar="sidebarOpen = !sidebarOpen"
        @toggle-theme="theme = theme === 'light' ? 'dark' : 'light'"
        @restore-items="handleRestoreTrashItems"
        @purge-items="handlePurgeTrashItems"

      />

      <template v-else>
      <header class="lark-topbar">
        <div class="topbar-left">
          <button
            type="button"
            :class="['topbar-icon-btn', { 'is-active': sidebarOpen }]"
            :title="sidebarOpen ? '收起侧边栏' : '展开侧边栏'"
            @click="sidebarOpen = !sidebarOpen"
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
            style="display: none"
            @change="handleImportMarkdown"
          />
          <button
            type="button"
            class="topbar-action-btn"
            title="全局搜索文档 (Ctrl+Shift+F / Ctrl+K)"
            @click="globalSearchOpen = true"
          >
            <Search :size="14" />
            <span>搜索</span>
          </button>

          <button type="button" class="topbar-action-btn" title="导入本地 Markdown 文件到 SQLite" @click="fileInputRef?.click()">
            <Upload :size="14" />
            <span>导入 MD</span>
          </button>

          <button type="button" class="topbar-action-btn" title="导出为 Markdown 文件" @click="handleExportCurrentMarkdown">
            <Download :size="14" />
            <span>导出 MD</span>
          </button>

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
            :class="['topbar-icon-btn', { 'is-active': outlineOpen }]"
            :title="outlineOpen ? '隐藏大纲' : '显示大纲'"
            @click="outlineOpen = !outlineOpen"
          >
            <ListTree :size="16" />
          </button>

          <div class="topbar-more-wrap">
            <button
              type="button"
              :class="['topbar-icon-btn', { 'is-active': moreMenuOpen }]"
              title="更多文档操作（另存为版本、历史记录等）"
              @click.stop="moreMenuOpen = !moreMenuOpen"
            >
              <MoreHorizontal :size="16" />
            </button>

            <div v-if="moreMenuOpen" class="topbar-more-menu" @click.stop>
              <button
                type="button"
                class="topbar-more-item"
                @click="moreMenuOpen = false; findBarFocusReplace = false; findBarOpen = true"
              >
                <Search :size="14" />
                <span>查找和替换</span>
              </button>
              <div class="topbar-more-divider" />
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
          <button
            type="button"
            class="topbar-action-btn"
            :disabled="isRetryingMigration"
            @click="handleRetryLegacyMigration"
          >
            {{ isRetryingMigration ? '重试中...' : '重试迁移' }}
          </button>
          <button type="button" class="topbar-action-btn" @click="migrationIssue = null">稍后处理</button>
        </div>
      </div>

      <div v-if="draftCandidates.length > 0 && !draftModalOpen" class="lark-alert-banner is-info">
        <span>检测到 {{ draftCandidates.length }} 篇文档有未提交的本地草稿，可预览并决定是否恢复。</span>
        <div class="alert-banner-actions">
          <button type="button" class="topbar-action-btn" @click="draftModalOpen = true">预览并恢复</button>
        </div>
      </div>

      <div class="lark-content-stage" style="position: relative">
        <FindReplaceBar
          :editor="editorRef"
          :is-open="findBarOpen"
          :focus-replace="findBarFocusReplace"
          @close="findBarOpen = false"
        />
        <!-- 按文档 ID 隔离编辑器及撤销栈，避免撤销时把上一篇正文写入当前文档。 -->
        <LarkEditor
          :key="activeDoc.id"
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
          :is-open="outlineOpen"
          @jump="handleJumpToHeading"
        />
      </div>
      </template>
    </div>

    <div v-if="draftModalOpen && draftCandidates.length > 0" class="lark-modal-backdrop" @click.self="draftModalOpen = false">
      <div class="lark-modal-card" role="dialog" aria-modal="true" aria-label="恢复未提交的本地草稿">
        <div class="lark-modal-header">
          <h3>发现未提交的本地草稿（{{ draftCandidates.length }} 篇）</h3>
          <button type="button" class="topbar-action-btn" @click="draftModalOpen = false">稍后处理</button>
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
              <button type="button" class="topbar-action-btn" @click="handleSelectDoc(item.docId); draftModalOpen = false">
                查看服务端版本
              </button>
              <button type="button" class="topbar-action-btn is-primary" @click="handleRestoreDraft(item)">
                恢复此草稿
              </button>
              <button type="button" class="topbar-action-btn is-danger" @click="handleDiscardDraft(item.docId)">
                丢弃草稿
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div v-if="conflictContext" class="lark-modal-backdrop" @click.self="conflictModalDocId = null">
      <div class="lark-modal-card" role="dialog" aria-modal="true" aria-label="多窗口编辑冲突处理">
        <div class="lark-modal-header">
          <h3>检测到多窗口编辑冲突</h3>
          <button type="button" class="topbar-action-btn" @click="conflictModalDocId = null">稍后处理</button>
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
          <button type="button" class="topbar-action-btn" @click="handleConflictUseServer">
            采用服务端版本
          </button>
          <button type="button" class="topbar-action-btn is-primary" @click="handleConflictSaveAsCopy">
            另存为副本
          </button>
          <button type="button" class="topbar-action-btn is-danger" @click="handleConflictForceOverwrite">
            确认覆盖服务端
          </button>
        </div>
      </div>
    </div>

    <div v-if="backupModalOpen" class="lark-modal-backdrop" @click.self="backupModalOpen = false">
      <div class="lark-modal-card" role="dialog" aria-modal="true" aria-label="本地数据库备份与恢复">
        <div class="lark-modal-header">
          <h3>本地数据库备份与恢复</h3>
          <button type="button" class="topbar-action-btn" @click="backupModalOpen = false">关闭</button>
        </div>
        <p class="lark-modal-desc">
          一键备份会使用 SQLite 在线快照机制导出完整数据库、图片及版本清单；恢复前会自动校验完整性并为当前数据创建安全备份，损坏的备份不会被允许覆盖现有数据。
        </p>
        <!-- 打开时展示定时备份结果，长目录自动换行。 -->
        <p v-if="scheduleStatus" class="lark-modal-desc" role="status" style="overflow-wrap: anywhere">{{ scheduleStatus }}</p>
        <div class="draft-candidate-actions" style="justify-content: flex-start; margin-bottom: 12px">
          <button type="button" class="topbar-action-btn is-primary" :disabled="backupBusy" @click="handleCreateBackup">
            {{ backupBusy ? '处理中...' : '立即创建完整备份' }}
          </button>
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
              <button
                type="button"
                class="topbar-action-btn"
                :disabled="backupBusy || !item.valid"
                @click="handleRestoreBackup(item.backupId)"
              >
                校验并恢复
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <HistoryViewer
      v-if="historyOpen"
      :versions="historyVersions"
      :is-loading="historyLoading"
      :is-restoring="historyRestoring"
      @close="historyOpen = false"
      @restore="handleRestoreHistoryVersion"
      @save-manual-version="handleSaveManualVersion"
    />

    <GlobalSearchModal
      :is-open="globalSearchOpen"
      :documents="documents"
      :recent-docs="recentBrowseDocs"
      @close="globalSearchOpen = false"
      @select-doc="handleSelectSearchHit"
    />

    <DocRefModal
      :is-open="docRefModalOpen"
      :documents="documents"
      @close="docRefModalOpen = false"
      @insert="handleInsertDocRef"
    />

    <ReminderCenterModal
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
