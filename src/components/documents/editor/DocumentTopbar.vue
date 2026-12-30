<script setup lang="ts">
import { ref } from 'vue'; // 引入响应式引用工具。
import {
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  ChevronRight,
  Clock,
  Download,
  FileWarning,
  HardDrive,
  History,
  Link2,
  ListChecks,
  ListTree,
  Loader2,
  Moon,
  MoreHorizontal,
  MoveHorizontal,
  PanelLeft,
  Search,
  Sun,
  Tags,
  Trash2,
  Type,
  Upload,
} from 'lucide-vue-next'; // 引入顶栏与更多菜单所需图标。
import ActionButton from '@/components/common/ActionButton.vue'; // 引入统一操作按钮组件。
import type { DocItem } from '@/types/document'; // 引入文档实体类型。
import type { DocumentExportFormat } from '@/features/documents/useDocumentExport'; // 引入 K11 导出格式类型。
import type { DocSaveSnapshot } from '@/features/documents/saveManager'; // 引入保存状态快照类型。
import { isImeKey } from '@/utils/ui/keyboard'; // 引入输入法组合键识别工具。

/**
 * 待同步或保存失败的文档条目结构。
 */
export interface IssueDocEntry {
  /** 存在同步异常或草稿的文档对象。 */
  doc: DocItem; // 提供图标与标题展示。
  /** 该文档对应的保存状态快照。 */
  snapshot: DocSaveSnapshot; // 提供错误状态与重试依据。
}

/**
 * 文档编辑顶栏入参。
 */
interface DocumentTopbarProps {
  /** 当前正在编辑的文档对象。 */
  activeDoc: DocItem; // 展示当前图标、标题与保存操作目标。
  /** 当前文档的祖先目录面包屑列表。 */
  breadcrumbFolderList: DocItem[]; // 从根目录到直接父目录的有序路径。
  /** 当前激活文档的保存状态快照。 */
  activeSaveSnapshot: DocSaveSnapshot; // 决定保存图标、提示文案及操作按钮。
  /** 当前保存状态对应的中文提示文案。 */
  activeSaveLabel: string; // 展示给用户的可读同步状态。
  /** 除当前文档外存在待同步或失败的文档列表。 */
  otherIssueDocList: IssueDocEntry[]; // 渲染顶部待同步角标与定位浮层。
  /** 当前文档正文字数统计。 */
  wordCount: number; // 在顶栏右侧展示字数。
  /** 左侧目录栏当前是否可见。 */
  sidebarVisible: boolean; // 同步侧栏按钮激活与展开态。
  /** 右侧大纲面板当前是否可见。 */
  outlineVisible: boolean; // 同步大纲按钮激活与展开态。
  /** 是否启用宽版正文阅读模式。 */
  wideReading: boolean; // 同步更多菜单中的宽版开关状态。
  /** 是否启用大号正文字号模式。 */
  largeReading: boolean; // 同步更多菜单中的大字号开关状态。
  /** 当前界面主题模式。 */
  theme: 'light' | 'dark'; // 决定明暗模式图标与提示文案。
  /** 是否正在执行备份或恢复任务。 */
  backupBusy: boolean; // 备份恢复期间禁用冲突入口。
  /** 是否正在执行外部文档导入任务。 */
  importLoading: boolean; // 导入期间禁用批量管理入口。
  /** 当前文档正文是否已完成按需加载。 */
  contentLoaded: boolean; // 未加载完整正文时禁用模板库入口。
  /** 其他待同步文档浮层显隐状态。 */
  failedPopoverVisible: boolean; // 支持父级在切换文档或模块时收起。
  /** 更多操作下拉菜单显隐状态。 */
  moreMenuVisible: boolean; // 支持外层点击空白处收起菜单。
}

/**
 * 文档编辑顶栏事件定义。
 */
interface DocumentTopbarEmits {
  /** 更新待同步文档浮层显隐状态事件。 */
  (event: 'update:failedPopoverVisible', value: boolean): void; // 同步浮层开关。
  /** 更新更多操作菜单显隐状态事件。 */
  (event: 'update:moreMenuVisible', value: boolean): void; // 同步更多菜单开关。
  /** 切换左侧目录栏显隐事件。 */
  (event: 'toggle-sidebar'): void; // 触发侧栏或窄屏抽屉切换。
  /** 切换右侧大纲面板显隐事件。 */
  (event: 'toggle-outline'): void; // 触发大纲或窄屏抽屉切换。
  /** 切换宽版正文阅读模式事件。 */
  (event: 'toggle-wide'): void; // 切换并持久化宽版阅读设置。
  /** 切换大号正文字号模式事件。 */
  (event: 'toggle-large'): void; // 切换并持久化大字号设置。
  /** 切换浅色与暗黑主题事件。 */
  (event: 'toggle-theme'): void; // 切换全局主题。
  /** 打开多窗口冲突对比弹窗事件。 */
  (event: 'open-conflict', docId: string): void; // 传入冲突文档编号。
  /** 手动重试或立即保存指定文档事件。 */
  (event: 'retry-save', docId: string): void; // 传入待保存文档编号。
  /** 定位并切换到指定待同步文档事件。 */
  (event: 'locate-issue-doc', docId: string): void; // 切换到异常文档并收起浮层。
  /** 打开全局搜索弹窗事件。 */
  (event: 'open-global-search'): void; // 唤出全局文档搜索框。
  /** 选择本地单文件或多文件导入事件。 */
  (event: 'import-files', fileList: File[]): void; // 提交待导入文件列表。
  /** 选择本地文件夹导入事件。 */
  (event: 'import-folder', fileList: File[]): void; // 提交带相对路径的文件夹文件列表。
  /** 导出当前文档为 Markdown 文件事件。 */
  (event: 'export-markdown'): void; // 触发当前文档导出。
  /** K11 通过「下载为」二级菜单导出当前文档事件。 */
  (event: 'download-as', format: DocumentExportFormat): void; // 依次支持 docx、pdf、markdown。
  /** 打开文件夹导出窗口事件。 */
  (event: 'open-folder-export'): void; // 打开预选当前目录的批量导出弹窗。
  /** 打开批量管理窗口事件。 */
  (event: 'open-batch'): void; // 打开文档批量移动与回收弹窗。
  /** 打开标签与筛选窗口事件。 */
  (event: 'open-tags'): void; // 打开文档标签管理弹窗。
  /** 打开模板库窗口事件。 */
  (event: 'open-templates'): void; // 打开模板库弹窗。
  /** 打开文档内查找与替换栏事件。 */
  (event: 'open-find-replace'): void; // 展开页内查找替换条。
  /** 打开当前文档反向链接弹窗事件。 */
  (event: 'open-backlinks'): void; // 展开反向链接来源列表。
  /** 将当前文档另存为命名版本事件。 */
  (event: 'save-manual-version'): void; // 触发手动命名快照创建。
  /** 打开当前文档历史记录视图事件。 */
  (event: 'open-history'): void; // 展开历史版本时间轴。
  /** 打开本地备份与恢复弹窗事件。 */
  (event: 'open-backup'): void; // 展开数据库备份管理弹窗。
  /** 切换到回收站页面事件。 */
  (event: 'open-trash'): void; // 切入回收站视图。
}

// 接收父级传入的顶栏状态数据。
const props = defineProps<DocumentTopbarProps>(); // 声明只读属性契约。

// 声明顶栏向外派发的全部交互事件。
const emit = defineEmits<DocumentTopbarEmits>(); // 声明事件契约。

// 隐藏的 Markdown/TXT 单文件选择器 DOM 引用。
const fileInputRef = ref<HTMLInputElement | null>(null); // 用于编程触发文件选择。

// 隐藏的文件夹选择器 DOM 引用。
const folderInputRef = ref<HTMLInputElement | null>(null); // 用于编程触发目录选择。

// 顶栏右侧“更多操作”按钮引用，用于弹窗关闭后恢复键盘焦点。
const moreButtonRef = ref<HTMLButtonElement | null>(null); // 稳定存在的触发按钮引用。

/**
 * 处理单文件导入控件的变更事件，读取文件列表并清空控件值以便重复选择。
 * @param event 文件输入框变更事件。
 */
function handleImportFilesChange(event: Event): void {
  const input = event.target as HTMLInputElement; // 转换事件目标为文件输入元素。
  if (input.files && input.files.length > 0) { // 用户实际选择了至少一个文件时提交。
    emit('import-files', Array.from(input.files)); // 向父级派发文件数组。
  }
  input.value = ''; // 清空值确保再次选择同名文件仍可触发事件。
}

/**
 * 处理文件夹导入控件的变更事件，读取带相对路径的文件列表并清空控件值。
 * @param event 目录输入框变更事件。
 */
function handleImportFolderChange(event: Event): void {
  const input = event.target as HTMLInputElement; // 转换事件目标为目录输入元素。
  if (input.files && input.files.length > 0) { // 用户确认选择文件夹且包含文件时提交。
    emit('import-folder', Array.from(input.files)); // 向父级派发文件夹文件数组。
  }
  input.value = ''; // 清空值确保再次选择同一文件夹仍可触发事件。
}

/**
 * 点击“导入文档”按钮时触发隐藏文件选择框。
 */
function handleTriggerFileInput(): void {
  fileInputRef.value?.click(); // 沿用用户点击触发原生文件选择授权。
}

/**
 * 点击更多菜单中的“导入文件夹”时收起菜单并触发隐藏目录选择框。
 */
function handleChooseFolder(): void {
  emit('update:moreMenuVisible', false); // 收起更多菜单避免选择器关闭后残留。
  folderInputRef.value?.click(); // 触发原生文件夹选择授权。
}

/**
 * 处理更多菜单容器内的 Escape 按键，关闭菜单并将焦点恢复到触发按钮。
 * @param event 键盘事件对象。
 */
function handleMoreEscape(event: KeyboardEvent): void {
  if (!props.moreMenuVisible || isImeKey(event)) { // 菜单未展开或输入法选词期间不拦截。
    return; // 保留默认行为。
  }
  event.stopPropagation(); // 阻止冒泡影响外层退出逻辑。
  emit('update:moreMenuVisible', false); // 收起更多菜单。
  moreButtonRef.value?.focus(); // 将键盘焦点恢复至稳定的更多按钮。
}

/**
 * 处理更多菜单容器的焦点离开事件，仅在焦点移至容器外部时收起菜单。
 * @param event 失焦事件对象。
 */
function handleMoreFocusOut(event: FocusEvent): void {
  const container = event.currentTarget as HTMLElement; // 当前菜单容器包含按钮与所有菜单项。
  const target = event.relatedTarget; // 即将获得焦点的目标节点。
  if (target instanceof Node && !container.contains(target)) { // 焦点明确移出容器外时收起菜单。
    emit('update:moreMenuVisible', false); // 不强行抢回外部目标的焦点。
  }
}

/**
 * 切换更多操作菜单的展开与收起状态。
 */
function handleToggleMoreMenu(): void {
  emit('update:moreMenuVisible', !props.moreMenuVisible); // 反转更多菜单可见性。
}

/**
 * 切换其他待同步文档定位浮层的展开与收起状态。
 */
function handleToggleFailedPopover(): void {
  emit('update:failedPopoverVisible', !props.failedPopoverVisible); // 反转待同步浮层可见性。
}

/**
 * 点击菜单项“查找和替换”后收起菜单并打开页内查找栏。
 */
function handleClickFindReplace(): void {
  emit('update:moreMenuVisible', false); // 收起更多菜单。
  emit('open-find-replace'); // 通知工作区打开查找替换条。
}

/**
 * 点击菜单项“反向链接”后收起菜单并打开反向链接弹窗。
 */
function handleClickBacklinks(): void {
  emit('update:moreMenuVisible', false); // 收起更多菜单。
  emit('open-backlinks'); // 通知工作区打开反向链接弹窗。
}

/**
 * 点击菜单项“备份与恢复”后收起菜单并打开备份弹窗。
 */
function handleClickBackup(): void {
  emit('update:moreMenuVisible', false); // 收起更多菜单。
  emit('open-backup'); // 通知父级打开备份与恢复弹窗。
}

/**
 * 点击菜单项“回收站”后收起菜单并进入回收站页面。
 */
function handleClickTrash(): void {
  emit('update:moreMenuVisible', false); // 收起更多菜单。
  emit('open-trash'); // 通知父级切换到回收站视图。
}

const downloadSubmenuOpen = ref(false); // 控制 K11「下载为」二级菜单展开状态。

/**
 * 切换「下载为」二级菜单展开状态，支持鼠标点击与键盘 Enter 展开。
 */
function handleToggleDownloadSubmenu(): void {
  downloadSubmenuOpen.value = !downloadSubmenuOpen.value; // 翻转二级菜单可见性。
}

/**
 * 选择具体导出格式后收起菜单、固定焦点返回点并通知父级开始导出。
 */
function handleSelectDownloadFormat(format: DocumentExportFormat): void {
  downloadSubmenuOpen.value = false; // 收起二级菜单。
  emit('update:moreMenuVisible', false); // 收起外层更多菜单。
  moreButtonRef.value?.focus(); // 保留弹窗关闭后返回的焦点目标。
  emit('download-as', format); // 触发 K11-K14 统一导出流程。
}

/**
 * 点击菜单项“导出文件夹”后收起菜单、固定焦点返回点并打开导出窗口。
 */
function handleClickFolderExport(): void {
  emit('update:moreMenuVisible', false); // 收起更多菜单。
  moreButtonRef.value?.focus(); // 保留弹窗关闭后返回的焦点目标。
  emit('open-folder-export'); // 通知父级打开预选当前目录的批量窗口。
}

/**
 * 点击菜单项“批量管理”后收起菜单、固定焦点返回点并打开批量窗口。
 */
function handleClickBatch(): void {
  emit('update:moreMenuVisible', false); // 收起更多菜单。
  moreButtonRef.value?.focus(); // 保留弹窗关闭后返回的焦点目标。
  emit('open-batch'); // 通知父级打开批量管理弹窗。
}

/**
 * 点击菜单项“标签与筛选”后收起菜单、固定焦点返回点并打开标签窗口。
 */
function handleClickTags(): void {
  emit('update:moreMenuVisible', false); // 收起更多菜单。
  moreButtonRef.value?.focus(); // 保留弹窗关闭后返回的焦点目标。
  emit('open-tags'); // 通知父级打开标签与筛选弹窗。
}

/**
 * 点击菜单项“模板库”后收起菜单、固定焦点返回点并打开模板库窗口。
 */
function handleClickTemplates(): void {
  emit('update:moreMenuVisible', false); // 收起更多菜单。
  moreButtonRef.value?.focus(); // 保留弹窗关闭后返回的焦点目标。
  emit('open-templates'); // 通知父级打开模板库弹窗。
}

/**
 * 获取更多操作按钮 DOM 元素，供子弹窗关闭后恢复焦点。
 * @returns 更多按钮 DOM 节点或空值。
 */
function getMoreButtonEl(): HTMLButtonElement | null {
  return moreButtonRef.value; // 返回当前挂载的触发按钮。
}

/**
 * 主动将焦点恢复到更多操作按钮。
 */
function focusMoreButton(): void {
  moreButtonRef.value?.focus(); // 聚焦更多操作按钮。
}

// 仅暴露焦点恢复所需的极简接口。
defineExpose({
  getMoreButtonEl, // 获取更多按钮引用。
  focusMoreButton, // 聚焦更多按钮方法。
});
</script>

<template>
  <header class="lark-topbar">
    <div class="topbar-left">
      <button
        type="button"
        :class="['topbar-icon-btn', { 'is-active': sidebarVisible }]"
        :title="sidebarVisible ? '收起侧边栏' : '展开侧边栏'"
        :aria-expanded="sidebarVisible"
        @click="emit('toggle-sidebar')"
      >
        <PanelLeft :size="16" />
      </button>

      <div class="topbar-breadcrumb">
        <template
          v-for="folder in breadcrumbFolderList"
          :key="folder.id"
        >
          <span class="breadcrumb-folder">{{ folder.title }}</span>
          <ChevronRight
            :size="13"
            class="breadcrumb-sep"
          />
        </template>
        <span class="breadcrumb-icon">{{ activeDoc.icon || '📄' }}</span>
        <span class="breadcrumb-title">{{ activeDoc.title || '无标题文档' }}</span>
      </div>

      <span
        :class="['topbar-save-status', `is-${activeSaveSnapshot.status}`]"
        :title="activeSaveSnapshot.lastError || activeSaveLabel"
      >
        <CheckCircle2
          v-if="activeSaveSnapshot.status === 'saved'"
          :size="13"
        />
        <Clock
          v-else-if="activeSaveSnapshot.status === 'unsaved'"
          :size="13"
        />
        <Loader2
          v-else-if="activeSaveSnapshot.status === 'saving'"
          :size="13"
          class="spin-icon"
        />
        <AlertTriangle
          v-else-if="activeSaveSnapshot.status === 'error'"
          :size="13"
        />
        <FileWarning
          v-else
          :size="13"
        />
        <span>{{ activeSaveLabel }}</span>
        <button
          v-if="activeSaveSnapshot.isConflict"
          type="button"
          class="save-status-action-btn"
          @click="emit('open-conflict', activeDoc.id)"
        >
          查看冲突
        </button>
        <button
          v-else-if="
            activeSaveSnapshot.status === 'error'
              || activeSaveSnapshot.status === 'local-draft'
              || activeSaveSnapshot.status === 'unsaved'
          "
          type="button"
          class="save-status-action-btn"
          @click="emit('retry-save', activeDoc.id)"
        >
          {{ activeSaveSnapshot.status === 'error' ? '重试' : '立即保存' }}
        </button>
      </span>

      <div
        v-if="otherIssueDocList.length > 0"
        class="topbar-failed-badge"
        @click="handleToggleFailedPopover"
      >
        <AlertTriangle :size="13" />
        <span>{{ otherIssueDocList.length }} 篇待同步</span>
        <div
          v-if="failedPopoverVisible"
          class="failed-docs-popover"
          @click.stop
        >
          <div
            v-for="entry in otherIssueDocList"
            :key="entry.doc.id"
            class="failed-doc-row"
          >
            <button
              type="button"
              class="failed-doc-link"
              @click="emit('locate-issue-doc', entry.doc.id)"
            >
              {{ entry.doc.icon || '📄' }} {{ entry.doc.title || '无标题文档' }}
            </button>
            <button
              type="button"
              class="save-status-action-btn"
              @click="emit('retry-save', entry.doc.id)"
            >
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
        @change="handleImportFilesChange"
      />
      <ActionButton
        type="button"
        title="全局搜索文档 (Ctrl+Shift+F / Ctrl+K)"
        @click="emit('open-global-search')"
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
        @change="handleImportFolderChange"
      />
      <ActionButton
        type="button"
        title="导入 Markdown 或 TXT 文档"
        @click="handleTriggerFileInput"
      >
        <Upload :size="14" />
        <span>导入文档</span>
      </ActionButton>

      <ActionButton
        type="button"
        title="导出为 Markdown 文件"
        @click="emit('export-markdown')"
      >
        <Download :size="14" />
        <span>导出 MD</span>
      </ActionButton>

      <button
        type="button"
        class="topbar-icon-btn"
        :title="theme === 'light' ? '切换到暗黑模式' : '切换到浅色模式'"
        @click="emit('toggle-theme')"
      >
        <Moon
          v-if="theme === 'light'"
          :size="16"
        />
        <Sun
          v-else
          :size="16"
        />
      </button>

      <button
        type="button"
        :class="['topbar-icon-btn', { 'is-active': outlineVisible }]"
        :title="outlineVisible ? '隐藏大纲' : '显示大纲'"
        :aria-expanded="outlineVisible"
        @click="emit('toggle-outline')"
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
          :aria-expanded="moreMenuVisible"
          aria-label="更多文档操作"
          type="button"
          :class="['topbar-icon-btn', { 'is-active': moreMenuVisible }]"
          title="更多文档操作（另存为版本、历史记录等）"
          @click.stop="handleToggleMoreMenu"
        >
          <MoreHorizontal :size="16" />
        </button>

        <div
          v-if="moreMenuVisible"
          class="topbar-more-menu"
          @click.stop
        >
          <!-- 切换正文宽度并保留菜单，方便连续调整字号；按下状态同步给辅助技术。 -->
          <button
            type="button"
            class="topbar-more-item"
            :aria-pressed="wideReading"
            @click="emit('toggle-wide')"
          >
            <MoveHorizontal :size="14" />
            <span>正文宽度 · {{ wideReading ? '宽版' : '标准' }}</span>
          </button>
          <!-- 独立切换基础字号，不向编辑器写入字体标记。 -->
          <button
            type="button"
            class="topbar-more-item"
            :aria-pressed="largeReading"
            @click="emit('toggle-large')"
          >
            <Type :size="14" />
            <span>正文字号 · {{ largeReading ? '大号' : '标准' }}</span>
          </button>
          <div class="topbar-more-divider" />
          <!-- K11「下载为」二级菜单：依次列出 Word (.docx)、PDF (.pdf)、Markdown (.md)。 -->
          <div class="topbar-submenu-group">
            <button
              type="button"
              class="topbar-more-item topbar-submenu-trigger"
              :aria-expanded="downloadSubmenuOpen"
              :disabled="!contentLoaded"
              @click="handleToggleDownloadSubmenu"
            >
              <Download :size="14" />
              <span class="topbar-submenu-label">下载为</span>
              <ChevronRight :size="13" :class="['topbar-submenu-arrow', { 'is-open': downloadSubmenuOpen }]" />
            </button>
            <div v-if="downloadSubmenuOpen" class="topbar-submenu-list" role="menu" aria-label="下载格式列表">
              <button
                type="button"
                class="topbar-more-item topbar-submenu-item"
                role="menuitem"
                @click="handleSelectDownloadFormat('docx')"
              >
                <span>Word（.docx）</span>
              </button>
              <button
                type="button"
                class="topbar-more-item topbar-submenu-item"
                role="menuitem"
                @click="handleSelectDownloadFormat('pdf')"
              >
                <span>PDF（.pdf）</span>
              </button>
              <button
                type="button"
                class="topbar-more-item topbar-submenu-item"
                role="menuitem"
                @click="handleSelectDownloadFormat('markdown')"
              >
                <span>Markdown（.md）</span>
              </button>
            </div>
          </div>
          <!-- 目录导入由用户显式选择文件夹，不扫描工作区之外的其他路径。 -->
          <button
            type="button"
            class="topbar-more-item"
            @click="handleChooseFolder"
          >
            <Upload :size="14" />
            <span>导入文件夹</span>
          </button>
          <!-- 目录导出复用批量管理窗口，支持保持相对路径与图片资源的 ZIP 导出。 -->
          <button
            type="button"
            class="topbar-more-item"
            :disabled="backupBusy"
            @click="handleClickFolderExport"
          >
            <Download :size="14" />
            <span>导出文件夹</span>
          </button>
          <!-- 备份恢复和目录导入期间不允许批量写入。 -->
          <button
            type="button"
            class="topbar-more-item"
            :disabled="backupBusy || importLoading"
            @click="handleClickBatch"
          >
            <ListChecks :size="14" />
            <span>批量管理</span>
          </button>
          <!-- 备份和恢复期间避免同时修改标签。 -->
          <button
            type="button"
            class="topbar-more-item"
            :disabled="backupBusy"
            @click="handleClickTags"
          >
            <Tags :size="14" />
            <span>标签与筛选</span>
          </button>
          <!-- 模板保存要求当前正文完整，并避免在备份恢复期间创建文档。 -->
          <button
            type="button"
            class="topbar-more-item"
            :disabled="!contentLoaded || backupBusy"
            @click="handleClickTemplates"
          >
            <BookmarkPlus :size="14" />
            <span>模板库</span>
          </button>
          <button
            type="button"
            class="topbar-more-item"
            @click="handleClickFindReplace"
          >
            <Search :size="14" />
            <span>查找和替换</span>
          </button>
          <div class="topbar-more-divider" />
          <button
            type="button"
            class="topbar-more-item"
            @click="handleClickBacklinks"
          >
            <Link2 :size="14" />
            <span>反向链接</span>
          </button>
          <button
            type="button"
            class="topbar-more-item"
            @click="emit('save-manual-version')"
          >
            <BookmarkPlus :size="14" />
            <span>另存为版本</span>
          </button>
          <button
            type="button"
            class="topbar-more-item"
            @click="emit('open-history')"
          >
            <History :size="14" />
            <span>历史记录</span>
          </button>
          <div class="topbar-more-divider" />
          <button
            type="button"
            class="topbar-more-item"
            @click="handleClickBackup"
          >
            <HardDrive :size="14" />
            <span>备份与恢复</span>
          </button>
          <button
            type="button"
            class="topbar-more-item"
            @click="handleClickTrash"
          >
            <Trash2 :size="14" />
            <span>回收站</span>
          </button>
        </div>
      </div>
    </div>
  </header>
</template>

<style scoped>
.topbar-submenu-group { /* 二级菜单分组容器。 */
  display: flex; /* 纵向排列触发项与子菜单项。 */
  flex-direction: column; /* 垂直展开避免窄屏横向溢出。 */
}

.topbar-submenu-trigger { /* 二级菜单触发按钮。 */
  justify-content: flex-start; /* 图标与文案左对齐。 */
}

.topbar-submenu-label { /* 「下载为」文字撑满中间宽度，将箭头推至右侧。 */
  flex: 1; /* 占据剩余空间。 */
  text-align: left; /* 左对齐标签文本。 */
}

.topbar-submenu-arrow { /* 展开指示箭头。 */
  color: var(--text-muted); /* 弱化辅助色。 */
  transition: transform 0.15s ease; /* 平滑旋转反馈。 */
}

.topbar-submenu-arrow.is-open { /* 展开后向下旋转 90 度。 */
  transform: rotate(90deg); /* 指示子项已展开。 */
}

.topbar-submenu-list { /* 二级格式选项列表。 */
  display: flex; /* 纵向排布格式项。 */
  flex-direction: column; /* 垂直列表。 */
  padding-left: 20px; /* 缩进体现二级层级。 */
  border-left: 1px solid var(--border-color); /* 细竖线视觉引导。 */
  margin: 2px 0 4px 12px; /* 与上下菜单项留白。 */
}

.topbar-submenu-item { /* 二级菜单子项样式。 */
  font-size: 12px; /* 略紧凑区分主菜单层级。 */
}
</style>
