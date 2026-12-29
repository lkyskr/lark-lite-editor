<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'; // 引入 Vue 组合式 API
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
  ChevronRight, // 面包屑层级分隔箭头
} from 'lucide-vue-next'; // 引入 Lucide Vue 3 图标库
import Sidebar from './components/Sidebar.vue'; // 引入多层级目录树侧边栏
import OutlinePanel from './components/OutlinePanel.vue'; // 引入右侧大纲面板
import LarkEditor from './components/LarkEditor.vue'; // 引入核心文档画布
import type { DocItem, OutlineHeading } from './types/document'; // 引入类型定义
import { loadActiveDocId, loadTheme, saveActiveDocId, saveTheme } from './utils/storage'; // 引入界面偏好工具
import {
  createDocumentApi, // SQLite 新建文件夹/文档
  deleteDocumentApi, // SQLite 级联删除
  fetchDocumentsApi, // SQLite 加载全量节点
  migrateLocalDocsApi, // 旧版 localStorage 自动迁移
  updateDocumentApi, // SQLite 更新节点
} from './utils/api'; // 引入 SQLite API 客户端
import { downloadMarkdownFile, htmlToMarkdown, markdownToHtml } from './utils/markdown'; // 引入 Markdown 转换工具
import { DocumentSaveManager, type DocPatch, type DocSaveSnapshot } from './utils/saveManager'; // 引入按文档隔离的串行保存队列管理器

const LEGACY_DOCS_KEY = 'lark_lite_documents_v1'; // 旧版浏览器本地文档键名
const MIGRATED_FLAG_KEY = 'lark_lite_migrated_to_sqlite_v1'; // 旧数据迁移完成标记

const documents = ref<DocItem[]>([]); // 全量文件夹与文档节点数组
const activeDocId = ref(''); // 当前激活文档 ID
const isLoading = ref(true); // 首屏连接 SQLite 加载状态
const loadError = ref<string | null>(null); // 连接错误提示

const sidebarOpen = ref(true); // 左侧目录树展开状态
const outlineOpen = ref(true); // 右侧大纲面板展开状态
const theme = ref<'light' | 'dark'>(loadTheme()); // 浅色/暗黑主题状态
const headings = ref<OutlineHeading[]>([]); // 当前文档大纲标题列表
const wordCount = ref(0); // 当前文档字数统计
const saveSnapshots = ref<Record<string, DocSaveSnapshot>>({}); // 按文档 ID 存储的保存状态快照映射（S03/S07）
const failedPopoverOpen = ref(false); // 控制其他失败文档定位浮层开关（S07）

const editorRef = ref<Editor | null>(null); // 编辑器实例引用
const fileInputRef = ref<HTMLInputElement | null>(null); // 隐藏 Markdown 文件选择器引用

/**
 * 实例化按文档隔离的串行保存队列管理器（S01/S02/S03/S06/S07）
 */
const saveManager = new DocumentSaveManager({ // 创建保存管理器实例
  debounceMs: 600, // 保持 600ms 防抖间隔
  persist: (docId, patch) => updateDocumentApi(docId, patch), // 绑定 SQLite PUT 更新接口
  onSaved: (docId, savedDoc) => { // 服务端保存成功时同步更新本地元数据时间戳
    documents.value = documents.value.map((item) => // 仅同步服务端时间戳，避免覆盖期间新输入的本地文本
      item.id === docId ? { ...item, updatedAt: savedDoc.updatedAt } : item, // 更新 updatedAt
    ); // 映射结束
  }, // onSaved 结束
  onStateChange: (snapshots) => { // 任意文档保存状态变化时刷新响应式快照
    saveSnapshots.value = snapshots; // 更新全量快照字典
  }, // onStateChange 结束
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

const activeSaveLabel = computed<string>(() => { // 根据五种状态生成可辨识中文提示文案（S07）
  const snap = activeSaveSnapshot.value; // 读取当前文档状态
  if (snap.status === 'unsaved') return '未保存'; // 等待防抖或尚未提交
  if (snap.status === 'saving') return '保存中...'; // 正在请求后端
  if (snap.status === 'error') return snap.lastError ? `保存失败：${snap.lastError}` : '保存失败'; // 失败及原因
  if (snap.status === 'local-draft') return '仅存本地草稿'; // 仅存在本地草稿尚未同步
  return '已同步到 SQLite'; // 已安全落盘
}); // activeSaveLabel 结束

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

watch( // 记住当前激活文档 ID 供刷新恢复
  () => activeDoc.value?.id, // 监听当前文档 ID
  (id) => { if (id) saveActiveDocId(id); }, // 写入偏好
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

onMounted(async () => { // 首屏加载 SQLite 数据并绑定关闭前保存保护
  window.addEventListener('beforeunload', handleBeforeUnload); // 注册卸载保护
  try { // 捕获连接异常
    let docs = await fetchDocumentsApi(); // 拉取 SQLite 全量节点

    const alreadyMigrated = localStorage.getItem(MIGRATED_FLAG_KEY) === 'true'; // 检查旧数据迁移标记
    const legacyRaw = localStorage.getItem(LEGACY_DOCS_KEY); // 读取旧版 localStorage
    if (!alreadyMigrated && legacyRaw) { // 自动迁移旧文档
      try { // 捕获解析错误
        const legacyDocs = JSON.parse(legacyRaw) as DocItem[]; // 反序列化
        if (Array.isArray(legacyDocs) && legacyDocs.length > 0) { // 校验非空
          docs = await migrateLocalDocsApi(legacyDocs); // 批量导入 SQLite
        } // 校验结束
        localStorage.setItem(MIGRATED_FLAG_KEY, 'true'); // 标记已迁移
      } catch { // 损坏忽略
        localStorage.setItem(MIGRATED_FLAG_KEY, 'true'); // 标记跳过
      } // 异常结束
    } // 迁移判断结束

    let editableDocs = docs.filter((item) => !item.isFolder); // 筛选可编辑文档
    if (editableDocs.length === 0) { // 无文档时自动补建一篇
      const created = await createDocumentApi({ title: '无标题文档', isFolder: false, parentId: null }); // 新建兜底文档
      docs = [created, ...docs]; // 加入列表
      editableDocs = [created]; // 更新文档数组
    } // 兜底结束

    documents.value = docs; // 写入状态
    const lastId = loadActiveDocId(); // 尝试恢复上次文档
    const matched = lastId && editableDocs.some((d) => d.id === lastId); // 校验存在
    activeDocId.value = matched ? lastId : editableDocs[0].id; // 设定当前激活 ID
    loadError.value = null; // 清除错误
  } catch (err) { // 连接失败处理
    console.error('连接 SQLite 后端失败:', err); // 打印日志
    loadError.value = '无法连接到本地 SQLite 服务（请确认已通过 npm run dev 启动前后端）'; // 友好报错
  } finally { // 结束加载状态
    isLoading.value = false; // 关闭加载画面
  } // finally 结束
}); // onMounted 结束

onBeforeUnmount(() => { // 卸载时清理监听与保存队列定时器
  window.removeEventListener('beforeunload', handleBeforeUnload); // 解绑卸载钩子
  saveManager.dispose(); // 清理防抖定时器
}); // onBeforeUnmount 结束

/**
 * 切换当前打开文档（独立冲刷上一篇文档，不阻塞新文档也不串状态 S03）
 */
function handleSelectDoc(nextId: string): void { // 定义切换文档函数
  if (nextId === activeDocId.value) return; // 相同文档忽略
  const prevId = activeDocId.value; // 记录切换前文档 ID
  if (prevId) void saveManager.flush(prevId); // 独立冲刷上一篇文档，失败不会影响新文档
  activeDocId.value = nextId; // 立即切换激活 ID
  failedPopoverOpen.value = false; // 关闭问题文档浮层
} // 切换函数结束

/**
 * 乐观更新界面并通过按文档隔离的串行保存队列落盘到 SQLite（S01/S02/S03）
 */
function updateActiveDoc(patch: DocPatch): void { // 定义防抖保存函数
  const targetId = activeDoc.value?.id; // 读取当前真实激活文档 ID
  if (!targetId) return; // 无激活文档退出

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
 * 在指定父目录（或根目录）下新建空白文档（不阻塞或丢弃其他文档的未保存状态 S03）
 */
async function handleCreateDoc(parentId: string | null = null): Promise<void> { // 定义新建文档函数
  const prevId = activeDoc.value?.id; // 记录当前文档 ID
  if (prevId) void saveManager.flush(prevId); // 触发旧文档后台冲刷（失败时旧文档保留脏数据不阻断新建）
  try { // 调用后端新建接口
    const created = await createDocumentApi({ title: '无标题文档', isFolder: false, parentId }); // 写入 SQLite
    documents.value = [created, ...documents.value]; // 插入列表
    activeDocId.value = created.id; // 立即打开
  } catch (err) { // 异常处理
    console.error('新建文档失败:', err); // 打印日志
  } // 捕获结束
} // 新建文档结束

/**
 * 在指定父目录（或根目录）下新建文件夹
 */
async function handleCreateFolder(parentId: string | null = null): Promise<void> { // 定义新建文件夹函数
  const folderName = window.prompt('请输入新建文件夹名称：', '新建文件夹'); // 弹出名称输入框
  if (folderName === null) return; // 取消退出
  const trimmed = folderName.trim() || '新建文件夹'; // 兜底默认名
  try { // 持久化到 SQLite
    const created = await createDocumentApi({ title: trimmed, isFolder: true, parentId }); // 创建目录节点
    documents.value = [created, ...documents.value]; // 更新目录树
  } catch (err) { // 异常处理
    console.error('新建文件夹失败:', err); // 打印日志
  } // 捕获结束
} // 新建文件夹结束

/**
 * 重命名文件夹或文档并通过保存队列同步到 SQLite
 */
async function handleRenameNode({ id, title }: { id: string; title: string }): Promise<void> { // 定义重命名函数
  documents.value = documents.value.map((item) => (item.id === id ? { ...item, title, updatedAt: Date.now() } : item)); // 乐观更新
  saveManager.enqueue(id, { title }); // 纳入按文档串行保存队列防止与正文保存冲突
  await saveManager.flush(id); // 立即冲刷落盘
} // 重命名结束

/**
 * 在同级目录下复制指定文档的完整副本（保留原文档隔离状态 S03）
 */
async function handleDuplicateDoc(source: DocItem): Promise<void> { // 定义创建副本函数
  const prevId = activeDoc.value?.id; // 记录当前文档 ID
  if (prevId) void saveManager.flush(prevId); // 触发旧文档冲刷，不因旧文档失败阻断复制
  const latestSource = documents.value.find((d) => d.id === source.id) ?? source; // 读取内存最新内容
  try { // 写入副本
    const copy = await createDocumentApi({ // 拷贝源文档数据
      title: `${latestSource.title || '无标题文档'}（副本）`, // 副本标题
      icon: latestSource.icon, // 复用图标
      content: latestSource.content, // 完整拷贝正文
      isFolder: false, // 文档类型
      parentId: latestSource.parentId, // 保留相同父目录
    }); // 创建结束
    documents.value = [copy, ...documents.value]; // 加入列表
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
    window.alert(err instanceof Error ? err.message : '移动失败'); // 弹出提醒
  } // 捕获结束
} // 移动结束

/**
 * 删除指定文档或级联删除文件夹及其内部全部子项（协调取消在途与待发保存请求 S06）
 */
async function handleDeleteDoc(id: string): Promise<void> { // 定义删除函数
  const target = documents.value.find((d) => d.id === id); // 查找目标节点
  const confirmMsg = target?.isFolder // 区分文件夹与文档提示文案
    ? `确定要删除文件夹「${target.title}」及其内部所有子文件夹和文档吗？将从 SQLite 永久移除。` // 文件夹提示
    : `确定要删除文档「${target?.title || '无标题文档'}」吗？将从 SQLite 数据库永久移除。`; // 文档提示
  if (!window.confirm(confirmMsg)) return; // 取消退出

  const subtreeIds = collectSubtreeIds(id); // 预先收集将要被级联删除的全部节点 ID
  saveManager.markDeleted(subtreeIds); // S06：删除前先取消这些节点的待发定时器并屏蔽在途保存响应

  try { // 执行级联删除
    const deletedIds = await deleteDocumentApi(id); // 获取服务端实际删除的全部 ID
    saveManager.markDeleted(deletedIds); // 二次确认清理服务端返回的全部被删节点状态
    const deletedSet = new Set(deletedIds); // 转为集合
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
  } catch (err) { // 异常处理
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
 * 导出指定文档为 Markdown 文件
 */
function handleExportSpecificDoc(doc: DocItem): void { // 定义导出指定文档函数
  downloadMarkdownFile(doc.title, htmlToMarkdown(doc.content, doc.title)); // 转换并下载
} // 导出结束

/**
 * 导出当前打开的文档为 Markdown 文件
 */
function handleExportCurrentMarkdown(): void { // 定义导出当前文档函数
  if (activeDoc.value) handleExportSpecificDoc(activeDoc.value); // 复用导出逻辑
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
 * 刷新重连本地 SQLite 服务
 */
function handleReloadPage(): void { // 定义重连刷新函数
  window.location.reload(); // 刷新页面重新连接
} // 重连函数结束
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

  <div v-else class="lark-app-shell">
    <Sidebar
      :documents="documents"
      :active-doc-id="activeDoc.id"
      :is-open="sidebarOpen"
      @select-doc="handleSelectDoc"
      @create-doc="handleCreateDoc"
      @create-folder="handleCreateFolder"
      @rename-node="handleRenameNode"
      @duplicate-doc="handleDuplicateDoc"
      @export-doc="handleExportSpecificDoc"
      @move-node="handleMoveNode"
      @delete-doc="handleDeleteDoc"
      @toggle-pin="handleTogglePin"
    />

    <div class="lark-main-workspace">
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
              v-if="activeSaveSnapshot.status === 'error' || activeSaveSnapshot.status === 'local-draft' || activeSaveSnapshot.status === 'unsaved'"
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
        </div>
      </header>

      <div class="lark-content-stage">
        <LarkEditor
          :doc="activeDoc"
          @change-title="updateActiveDoc({ title: $event })"
          @change-icon="updateActiveDoc({ icon: $event })"
          @change-content="updateActiveDoc({ content: $event })"
          @outline-change="headings = $event"
          @word-count-change="wordCount = $event"
          @editor-ready="editorRef = $event"
        />
        <OutlinePanel
          :headings="headings"
          :is-open="outlineOpen"
          @jump="handleJumpToHeading"
        />
      </div>
    </div>
  </div>
</template>
