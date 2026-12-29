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
const saveNotice = ref('已同步到 SQLite'); // 顶部实时保存提示文案

const editorRef = ref<Editor | null>(null); // 编辑器实例引用
const fileInputRef = ref<HTMLInputElement | null>(null); // 隐藏 Markdown 文件选择器引用
let pendingPatch: { id: string; patch: Partial<DocItem> } | null = null; // 暂存防抖待写入补丁
let saveTimer: number | null = null; // 600ms 防抖定时器句柄

const activeDoc = computed<DocItem | undefined>(() => { // 计算当前打开的普通文档对象
  const onlyDocs = documents.value.filter((item) => !item.isFolder); // 排除文件夹
  return onlyDocs.find((item) => item.id === activeDocId.value) ?? onlyDocs[0]; // 兜底返回首篇文档
}); // activeDoc 结束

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
 * 立即将防抖队列中未写入的文档修改冲刷到 SQLite
 */
async function flushPendingSave(): Promise<void> { // 定义立即冲刷函数
  if (saveTimer !== null) { // 清除尚未触发的定时器
    window.clearTimeout(saveTimer); // 清除定时器
    saveTimer = null; // 置空
  } // 清理结束
  const current = pendingPatch; // 取出待写补丁
  if (!current) return; // 无待写内容退出
  pendingPatch = null; // 清空队列防重复提交
  try { // 执行数据库写入
    await updateDocumentApi(current.id, current.patch); // 调用 PUT 接口落盘
    saveNotice.value = '已同步到 SQLite'; // 更新成功提示
  } catch (err) { // 异常处理
    console.error('写入 SQLite 失败:', err); // 打印日志
    saveNotice.value = '保存失败（请检查本地服务）'; // 顶部错误提示
  } // 捕获结束
} // 冲刷函数结束

/**
 * 页面关闭前及时冲刷未落盘的修改
 */
function handleBeforeUnload(): void { // 定义卸载前钩子
  if (pendingPatch) void flushPendingSave(); // 冲刷保存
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

onBeforeUnmount(() => { // 卸载时清理监听
  window.removeEventListener('beforeunload', handleBeforeUnload); // 解绑卸载钩子
}); // onBeforeUnmount 结束

/**
 * 切换当前打开文档（先冲刷上一篇未保存变更）
 */
function handleSelectDoc(nextId: string): void { // 定义切换文档函数
  if (nextId === activeDocId.value) return; // 相同文档忽略
  void flushPendingSave(); // 冲刷旧文档保存队列
  activeDocId.value = nextId; // 切换激活 ID
} // 切换函数结束

/**
 * 乐观更新界面并通过 600ms 防抖写入 SQLite
 */
function updateActiveDoc(patch: Partial<DocItem>): void { // 定义防抖保存函数
  if (!activeDocId.value) return; // 无激活文档退出
  saveNotice.value = '保存中...'; // 显示保存中状态

  documents.value = documents.value.map((item) => // 乐观更新内存状态保证打字零延迟
    item.id === activeDocId.value ? { ...item, ...patch, updatedAt: Date.now() } : item, // 合并变更
  ); // 映射结束

  if (pendingPatch && pendingPatch.id === activeDocId.value) { // 合并同文档补丁
    pendingPatch.patch = { ...pendingPatch.patch, ...patch }; // 合并字段
  } else { // 换文档时先冲刷旧补丁
    if (pendingPatch) void flushPendingSave(); // 冲刷旧队列
    pendingPatch = { id: activeDocId.value, patch }; // 登记新补丁
  } // 合并结束

  if (saveTimer !== null) window.clearTimeout(saveTimer); // 重置防抖计时器
  saveTimer = window.setTimeout(() => { void flushPendingSave(); }, 600); // 600ms 后落盘
} // 防抖保存结束

/**
 * 在指定父目录（或根目录）下新建空白文档
 */
async function handleCreateDoc(parentId: string | null = null): Promise<void> { // 定义新建文档函数
  await flushPendingSave(); // 先保存当前文档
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
 * 重命名文件夹或文档并同步到 SQLite
 */
async function handleRenameNode({ id, title }: { id: string; title: string }): Promise<void> { // 定义重命名函数
  documents.value = documents.value.map((item) => (item.id === id ? { ...item, title, updatedAt: Date.now() } : item)); // 乐观更新
  try { // 提交 SQLite
    await updateDocumentApi(id, { title }); // 保存新名称
    saveNotice.value = '已同步到 SQLite'; // 更新提示
  } catch (err) { // 异常处理
    console.error('重命名失败:', err); // 打印日志
  } // 捕获结束
} // 重命名结束

/**
 * 在同级目录下复制指定文档的完整副本
 */
async function handleDuplicateDoc(source: DocItem): Promise<void> { // 定义创建副本函数
  await flushPendingSave(); // 先保存当前修改
  try { // 写入副本
    const copy = await createDocumentApi({ // 拷贝源文档数据
      title: `${source.title || '无标题文档'}（副本）`, // 副本标题
      icon: source.icon, // 复用图标
      content: source.content, // 完整拷贝正文
      isFolder: false, // 文档类型
      parentId: source.parentId, // 保留相同父目录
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
    saveNotice.value = '已同步到 SQLite'; // 更新提示
  } catch (err) { // 非法循环移动提示
    window.alert(err instanceof Error ? err.message : '移动失败'); // 弹出提醒
  } // 捕获结束
} // 移动结束

/**
 * 删除指定文档或级联删除文件夹及其内部全部子项
 */
async function handleDeleteDoc(id: string): Promise<void> { // 定义删除函数
  const target = documents.value.find((d) => d.id === id); // 查找目标节点
  const confirmMsg = target?.isFolder // 区分文件夹与文档提示文案
    ? `确定要删除文件夹「${target.title}」及其内部所有子文件夹和文档吗？将从 SQLite 永久移除。` // 文件夹提示
    : `确定要删除文档「${target?.title || '无标题文档'}」吗？将从 SQLite 数据库永久移除。`; // 文档提示
  if (!window.confirm(confirmMsg)) return; // 取消退出

  try { // 执行级联删除
    const deletedIds = await deleteDocumentApi(id); // 获取全部被删 ID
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
  try { // 同步 SQLite
    await updateDocumentApi(id, { pinned: nextPinned }); // 提交
  } catch (err) { // 异常处理
    console.error('切换置顶失败:', err); // 打印日志
  } // 捕获结束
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

          <span class="topbar-save-status">
            <CheckCircle2 :size="13" />
            <span>{{ saveNotice }}</span>
          </span>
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
