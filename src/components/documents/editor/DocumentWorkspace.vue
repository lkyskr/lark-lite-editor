<script setup lang="ts">
import { computed, defineAsyncComponent, ref, shallowRef } from 'vue'; // 引入组合式 API 与异步组件工具。
import type { Editor } from '@tiptap/vue-3'; // 引入 TipTap 编辑器实例类型。
import ActionButton from '@/components/common/ActionButton.vue'; // 引入统一操作按钮组件。
import DocumentTopbar, { type IssueDocEntry } from './DocumentTopbar.vue'; // 引入文档顶栏子组件及问题条目类型。
import FindReplaceBar from './FindReplaceBar.vue'; // 引入文档内查找替换条组件。
import LarkEditor from './LarkEditor.vue'; // 引入核心文档编辑器组件。
import OutlinePanel from './OutlinePanel.vue'; // 引入右侧文档大纲面板组件。
import type { DocItem, OutlineHeading } from '@/types/document'; // 引入文档与大纲标题类型。
import type { DocumentExportFormat } from '@/features/documents/useDocumentExport'; // 引入 K11 导出格式类型。
import type { DocPatch, DocSaveSnapshot } from '@/features/documents/saveManager'; // 引入补丁与保存快照类型。
import type { LegacyMigrationResult } from '@/features/documents/legacyMigration'; // 引入旧数据迁移结果类型。
import type { ParsedDocRef } from '@/features/documents/docRef'; // 引入内部引用解析类型。
import { showMessage } from '@/utils/ui/message'; // 引入统一轻量消息提示工具。

// 反向链接弹窗按需加载，关闭后自动释放后台轮询与监听。
const BacklinksModal = defineAsyncComponent(() => {
  return import('@/components/documents/modals/BacklinksModal.vue'); // 首次打开反向链接时加载组件。
});

/** 旧版数据迁移异常状态类型。 */
type MigrationIssueState = Extract<LegacyMigrationResult, { status: 'parse-error' | 'request-error' }> | null; // 仅保留失败态或空值。

/**
 * 文档编辑主工作区入参。
 */
interface DocumentWorkspaceProps {
  /** 当前正在编辑的文档对象。 */
  activeDoc: DocItem; // 提供编辑器与顶栏所需文档信息。
  /** 当前文档的祖先目录路径列表。 */
  breadcrumbFolderList: DocItem[]; // 传递给顶栏渲染面包屑。
  /** 当前文档的保存状态快照。 */
  activeSaveSnapshot: DocSaveSnapshot; // 传递给顶栏展示保存状态。
  /** 当前保存状态对应的中文文案。 */
  activeSaveLabel: string; // 传递给顶栏展示状态说明。
  /** 除当前文档外存在待同步或失败的文档列表。 */
  otherIssueDocList: IssueDocEntry[]; // 传递给顶栏展示待同步角标。
  /** 全量文档修订签名，用于反向链接弹窗按需刷新。 */
  documentRevision: string; // 目录或保存变更时触发来源更新。
  /** 左侧目录栏当前是否可见。 */
  sidebarVisible: boolean; // 同步顶栏侧栏开关按钮状态。
  /** 右侧大纲面板当前是否可见。 */
  outlineVisible: boolean; // 控制大纲面板及顶栏开关状态。
  /** 是否启用宽版正文阅读模式。 */
  wideReading: boolean; // 仅作用于当前文档画布容器。
  /** 是否启用大号正文字号模式。 */
  largeReading: boolean; // 仅作用于当前文档画布容器。
  /** 当前全局界面主题。 */
  theme: 'light' | 'dark'; // 同步顶栏主题切换图标。
  /** 是否正在执行备份或恢复任务。 */
  backupBusy: boolean; // 禁用与备份冲突的顶栏操作。
  /** 是否正在执行外部文件导入。 */
  importLoading: boolean; // 禁用与导入冲突的批量入口。
  /** 当前文档正文是否已完成加载。 */
  contentLoaded: boolean; // 未加载时显示重新加载占位按钮。
  /** 旧版数据迁移异常信息。 */
  migrationIssue: MigrationIssueState; // 非空时渲染顶部告警横幅。
  /** 是否正在重试旧版数据迁移。 */
  retryingMigration: boolean; // 重试期间禁用迁移按钮。
  /** 启动时检测到的未提交本地草稿数量。 */
  draftCandidateCount: number; // 大于 0 且未开弹窗时渲染草稿提示横幅。
  /** 本地草稿恢复弹窗当前是否打开。 */
  draftModalVisible: boolean; // 弹窗打开时隐藏重复的提示横幅。
  /** 其他待同步文档浮层显隐状态。 */
  failedPopoverVisible: boolean; // 支持父级切换文档或模块时收起。
  /** 更多操作下拉菜单显隐状态。 */
  moreMenuVisible: boolean; // 支持父级点击外层空白处收起。
}

/**
 * 文档编辑主工作区事件定义。
 */
interface DocumentWorkspaceEmits {
  /** 更新待同步文档浮层显隐状态事件。 */
  (event: 'update:failedPopoverVisible', value: boolean): void; // 同步浮层显隐。
  /** 更新更多操作菜单显隐状态事件。 */
  (event: 'update:moreMenuVisible', value: boolean): void; // 同步更多菜单显隐。
  /** 关闭窄屏临时抽屉事件。 */
  (event: 'close-drawer'): void; // 聚焦正文或点击大纲后收起抽屉。
  /** 切换左侧目录栏事件。 */
  (event: 'toggle-sidebar'): void; // 向上透传侧栏切换。
  /** 切换右侧大纲面板事件。 */
  (event: 'toggle-outline'): void; // 向上透传大纲切换。
  /** 切换宽版正文模式事件。 */
  (event: 'toggle-wide'): void; // 向上透传宽版阅读切换。
  /** 切换大号正文字号事件。 */
  (event: 'toggle-large'): void; // 向上透传大字号切换。
  /** 切换明暗主题事件。 */
  (event: 'toggle-theme'): void; // 向上透传主题切换。
  /** 打开多窗口冲突弹窗事件。 */
  (event: 'open-conflict', docId: string): void; // 向上透传冲突文档编号。
  /** 手动重试保存事件。 */
  (event: 'retry-save', docId: string): void; // 向上透传重试保存目标。
  /** 定位到其他异常文档事件。 */
  (event: 'locate-issue-doc', docId: string): void; // 向上透传定位目标文档。
  /** 打开全局搜索弹窗事件。 */
  (event: 'open-global-search'): void; // 向上透传打开全局搜索。
  /** 触发多文件导入事件。 */
  (event: 'import-files', fileList: File[]): void; // 向上透传导入文件列表。
  /** 触发文件夹导入事件。 */
  (event: 'import-folder', fileList: File[]): void; // 向上透传导入文件夹文件列表。
  /** 导出当前文档为 Markdown 事件。 */
  (event: 'export-markdown'): void; // 向上透传导出操作。
  /** 通过「下载为」二级菜单导出指定格式事件。 */
  (event: 'download-as', format: DocumentExportFormat): void; // 向上透传格式导出操作。
  /** 打开文件夹导出窗口事件。 */
  (event: 'open-folder-export'): void; // 向上透传文件夹导出入口。
  /** 打开批量管理窗口事件。 */
  (event: 'open-batch'): void; // 向上透传批量管理入口。
  /** 打开标签与筛选窗口事件。 */
  (event: 'open-tags'): void; // 向上透传标签窗口入口。
  /** 打开模板库窗口事件。 */
  (event: 'open-templates'): void; // 向上透传模板库入口。
  /** 另存为命名版本事件。 */
  (event: 'save-manual-version'): void; // 向上透传手动版本创建。
  /** 打开历史记录视图事件。 */
  (event: 'open-history'): void; // 向上透传历史查看器入口。
  /** 打开本地备份与恢复弹窗事件。 */
  (event: 'open-backup'): void; // 向上透传备份弹窗入口。
  /** 打开回收站页面事件。 */
  (event: 'open-trash'): void; // 向上透传回收站页面入口。
  /** 重试旧版数据迁移事件。 */
  (event: 'retry-migration'): void; // 向上透传迁移重试动作。
  /** 暂缓处理旧版数据迁移事件。 */
  (event: 'dismiss-migration'): void; // 向上透传关闭迁移横幅。
  /** 打开本地草稿恢复弹窗事件。 */
  (event: 'open-draft-modal'): void; // 向上透传打开草稿恢复弹窗。
  /** 重新加载当前文档正文事件。 */
  (event: 'reload-content', docId: string): void; // 正文加载失败时手动重试。
  /** 提交当前文档标题、图标或正文变更补丁事件。 */
  (event: 'update-doc', patch: DocPatch): void; // 交由文档保存队列持久化。
  /** 打开正文内部文档或章节引用事件。 */
  (event: 'open-doc-ref', target: ParsedDocRef): void; // 由父级解析并跨文档跳转。
  /** 请求打开文档引用选择器弹窗事件。 */
  (event: 'request-insert-doc-ref'): void; // 打开引用选择弹窗。
  /** 从反向链接弹窗跳转到来源文档事件。 */
  (event: 'open-backlink-source', docId: string): void; // 复用父级文档切换流程。
}

// 接收父级传入的文档工作区状态。
defineProps<DocumentWorkspaceProps>(); // 声明只读属性契约。

// 声明文档工作区向外派发的业务事件。
const emit = defineEmits<DocumentWorkspaceEmits>(); // 声明事件契约。

// 顶栏子组件实例引用，用于获取更多按钮以恢复弹窗焦点。
const topbarRef = ref<InstanceType<typeof DocumentTopbar> | null>(null); // 持有顶栏组件实例。

// TipTap 编辑器浅层引用，避免 Vue 深层代理第三方编辑器对象。
const editorRef = shallowRef<Editor | null>(null); // 保存当前挂载的编辑器实例。

// 当前文档右侧大纲标题列表。
const headingList = ref<OutlineHeading[]>([]); // 由编辑器实时上报标题结构。

// 当前文档正文字数统计。
const wordCount = ref(0); // 由编辑器实时上报字数。

// 文档内查找替换条显隐状态。
const findBarVisible = ref(false); // 控制页内查找替换条挂载。

// 打开查找替换条时是否直接聚焦替换输入框。
const findBarFocusReplace = ref(false); // 区分 Ctrl+F 与 Ctrl+H 入口。

// 反向链接弹窗显隐状态，按需挂载。
const backlinksVisible = ref(false); // 关闭时卸载组件释放轮询。

// 反向链接弹窗关闭后用于恢复焦点的稳定触发按钮。
const backlinksReturnFocus = computed<HTMLButtonElement | null>(() => {
  return topbarRef.value?.getMoreButtonEl() ?? null; // 读取顶栏更多按钮节点。
});

/**
 * 打开文档内查找替换条，并按需决定是否聚焦替换输入框。
 * @param focusReplace 是否直接聚焦替换输入框。
 */
function openFindReplace(focusReplace = false): void {
  findBarFocusReplace.value = focusReplace; // 设置默认聚焦目标。
  findBarVisible.value = true; // 展开查找替换条。
}

/**
 * 关闭文档内查找替换条，并在编辑器仍可用时恢复键盘焦点。
 */
function handleCloseFindBar(): void {
  findBarVisible.value = false; // 收起查找替换条释放正文空间。
  const editor = editorRef.value; // 读取当前编辑器实例。
  if (editor && !editor.isDestroyed) { // 避免向已销毁的实例发送聚焦命令。
    editor.commands.focus(); // 沿用当前选区继续编辑。
  }
}

/**
 * 收起工作区内的局部浮层（用于切换至任务或回收站前清理界面）。
 */
function closeEditorOverlays(): void {
  findBarVisible.value = false; // 关闭页内查找替换条。
  backlinksVisible.value = false; // 关闭反向链接弹窗。
}

/**
 * 打开当前文档的反向链接弹窗。
 */
function handleOpenBacklinks(): void {
  backlinksVisible.value = true; // 按需挂载反向链接弹窗。
}

/**
 * 关闭当前文档的反向链接弹窗。
 */
function handleCloseBacklinks(): void {
  backlinksVisible.value = false; // 卸载反向链接弹窗释放轮询。
}

/**
 * 从反向链接弹窗打开来源文档。
 * @param docId 来源文档编号。
 */
function handleOpenBacklinkSource(docId: string): void {
  backlinksVisible.value = false; // 先关闭弹窗再切换文档。
  emit('open-backlink-source', docId); // 交由父级走标准文档切换与保存隔离逻辑。
}

/**
 * 点击大纲条目平滑滚动并聚焦至目标标题。
 * @param pos ProseMirror 文档中的标题节点起始位置。
 */
function handleJumpToHeading(pos: number): void {
  emit('close-drawer'); // 窄屏下收起大纲抽屉露出正文。
  const instance = editorRef.value; // 读取当前编辑器实例。
  if (!instance) { // 编辑器未就绪时忽略跳转。
    return; // 防御性退出。
  }
  instance.chain().focus().setTextSelection(pos + 1).run(); // 聚焦并定位到目标标题内部。
  const domResult = instance.view.domAtPos(pos + 1); // 查找标题对应的真实 DOM 节点。
  const targetNode = domResult.node instanceof HTMLElement ? domResult.node : domResult.node.parentElement; // 获取可滚动元素。
  targetNode?.scrollIntoView({ behavior: 'smooth', block: 'center' }); // 平滑滚动至视口中央。
}

/**
 * 在当前编辑器光标处插入文档或章节内部链接。
 * @param payload 内部链接地址与显示文案。
 */
function insertDocRef(payload: { href: string; label: string }): void {
  const instance = editorRef.value; // 读取当前编辑器实例。
  if (!instance) { // 编辑器未就绪时忽略插入。
    return; // 防御性退出。
  }
  instance // 插入带 lark-doc:// 标记的链接文本并补一个尾随空格方便继续输入。
    .chain()
    .focus()
    .insertContent([
      { type: 'text', text: payload.label, marks: [{ type: 'link', attrs: { href: payload.href } }] },
      { type: 'text', text: ' ' },
    ])
    .run(); // 提交插入事务。
}

/**
 * 在当前文档正文中查找首个匹配关键词并选中滚动至视口中央。
 * @param keyword 搜索命中的关键词文本。
 */
function locateKeyword(keyword: string): void {
  const instance = editorRef.value; // 读取当前编辑器实例。
  const normalizedKeyword = keyword.trim().toLowerCase(); // 标准化待查找短语。
  if (!instance || !normalizedKeyword) { // 编辑器未就绪或关键词为空时退出。
    return; // 无需定位。
  }

  let foundFrom = -1; // 记录首个命中的起始偏移量。
  let foundTo = -1; // 记录首个命中的结束偏移量。
  instance.state.doc.descendants((node, pos) => { // 遍历 ProseMirror 文本节点寻找首次命中。
    if (foundFrom >= 0) { // 已找到首个命中后提前停止遍历。
      return false; // 终止子树遍历。
    }
    if (!node.isText || !node.text) { // 仅检查非空文本节点。
      return true; // 继续扫描后续节点。
    }
    const matchIndex = node.text.toLowerCase().indexOf(normalizedKeyword); // 大小写不敏感匹配短语。
    if (matchIndex >= 0) { // 命中目标短语时计算精确区间。
      foundFrom = pos + matchIndex; // 计算起始偏移。
      foundTo = foundFrom + normalizedKeyword.length; // 计算结束偏移。
      return false; // 找到后停止遍历。
    }
    return true; // 未命中则继续遍历。
  });

  if (foundFrom >= 0) { // 存在命中区间时选中并平滑居中滚动。
    instance.chain().focus().setTextSelection({ from: foundFrom, to: foundTo }).run(); // 选中命中文本。
    const domResult = instance.view.domAtPos(foundFrom); // 定位真实 DOM 节点。
    const targetEl = domResult.node instanceof HTMLElement ? domResult.node : domResult.node.parentElement; // 获取可滚动元素。
    targetEl?.scrollIntoView({ behavior: 'smooth', block: 'center' }); // 平滑滚动至视口中央。
  }
}

/**
 * 在当前文档中查找并跳转到指定标题文本，未找到时给出温和提示。
 * @param headingText 目标章节标题纯文本。
 * @param docTitle 目标文档标题，用于未命中时的提示文案。
 */
function locateHeading(headingText: string, docTitle: string): void {
  const instance = editorRef.value; // 读取当前编辑器实例。
  if (!instance) { // 编辑器未就绪时退出。
    return; // 防御性返回。
  }
  let matchedPos: number | null = null; // 记录命中的标题节点起始位置。
  instance.state.doc.descendants((node, pos) => { // 遍历文档中的标题节点。
    if (matchedPos !== null) { // 命中首条后停止遍历。
      return false; // 终止扫描。
    }
    if (node.type.name === 'heading' && node.textContent.trim() === headingText) { // 精确匹配标题纯文本。
      matchedPos = pos; // 记录标题起始偏移。
      return false; // 停止遍历。
    }
    return true; // 继续遍历其他节点。
  });

  if (matchedPos !== null) { // 命中目标标题时平滑滚动定位。
    handleJumpToHeading(matchedPos); // 复用大纲跳转逻辑。
  } else { // 原标题被删除或改名时温和提示并保留当前文档。
    showMessage(`已打开文档「${docTitle || '无标题文档'}」，但原引用章节「${headingText}」已不存在`, 'info'); // 友好提示用户。
  }
}

/**
 * 将焦点恢复至顶栏更多操作按钮。
 */
function focusMoreButton(): void {
  topbarRef.value?.focusMoreButton(); // 委托顶栏组件恢复焦点。
}

// 仅向根装配组件暴露必要的命令接口。
defineExpose({
  openFindReplace, // 供全局快捷键打开查找或替换。
  closeEditorOverlays, // 供切换视图时关闭局部浮层。
  insertDocRef, // 供引用弹窗插入内部链接。
  locateKeyword, // 供全局搜索命中后定位关键词。
  locateHeading, // 供内部引用跳转后定位章节。
  focusMoreButton, // 供外部弹窗关闭后恢复焦点。
});
</script>

<template>
  <BacklinksModal
    v-if="backlinksVisible"
    :doc-id="activeDoc.id"
    :title="activeDoc.title"
    :revision="documentRevision"
    :return-focus="backlinksReturnFocus"
    @close="handleCloseBacklinks"
    @open-document="handleOpenBacklinkSource"
  />

  <DocumentTopbar
    ref="topbarRef"
    :active-doc="activeDoc"
    :breadcrumb-folder-list="breadcrumbFolderList"
    :active-save-snapshot="activeSaveSnapshot"
    :active-save-label="activeSaveLabel"
    :other-issue-doc-list="otherIssueDocList"
    :word-count="wordCount"
    :sidebar-visible="sidebarVisible"
    :outline-visible="outlineVisible"
    :wide-reading="wideReading"
    :large-reading="largeReading"
    :theme="theme"
    :backup-busy="backupBusy"
    :import-loading="importLoading"
    :content-loaded="contentLoaded"
    :failed-popover-visible="failedPopoverVisible"
    :more-menu-visible="moreMenuVisible"
    @update:failed-popover-visible="emit('update:failedPopoverVisible', $event)"
    @update:more-menu-visible="emit('update:moreMenuVisible', $event)"
    @toggle-sidebar="emit('toggle-sidebar')"
    @toggle-outline="emit('toggle-outline')"
    @toggle-wide="emit('toggle-wide')"
    @toggle-large="emit('toggle-large')"
    @toggle-theme="emit('toggle-theme')"
    @open-conflict="emit('open-conflict', $event)"
    @retry-save="emit('retry-save', $event)"
    @locate-issue-doc="emit('locate-issue-doc', $event)"
    @open-global-search="emit('open-global-search')"
    @import-files="emit('import-files', $event)"
    @import-folder="emit('import-folder', $event)"
    @export-markdown="emit('export-markdown')"
    @download-as="emit('download-as', $event)"
    @open-folder-export="emit('open-folder-export')"
    @open-batch="emit('open-batch')"
    @open-tags="emit('open-tags')"
    @open-templates="emit('open-templates')"
    @open-find-replace="openFindReplace(false)"
    @open-backlinks="handleOpenBacklinks"
    @save-manual-version="emit('save-manual-version')"
    @open-history="emit('open-history')"
    @open-backup="emit('open-backup')"
    @open-trash="emit('open-trash')"
  />

  <div
    v-if="migrationIssue"
    class="lark-alert-banner is-warning"
  >
    <span>
      <strong>
        旧版数据迁移未完成（{{ migrationIssue.status === 'parse-error' ? '数据解析失败' : '同步请求失败' }}）：
      </strong>
      {{ migrationIssue.error }}
    </span>
    <div class="alert-banner-actions">
      <ActionButton
        type="button"
        :disabled="retryingMigration"
        @click="emit('retry-migration')"
      >
        {{ retryingMigration ? '重试中...' : '重试迁移' }}
      </ActionButton>
      <ActionButton
        type="button"
        @click="emit('dismiss-migration')"
      >
        稍后处理
      </ActionButton>
    </div>
  </div>

  <div
    v-if="draftCandidateCount > 0 && !draftModalVisible"
    class="lark-alert-banner is-info"
  >
    <span>检测到 {{ draftCandidateCount }} 篇文档有未提交的本地草稿，可预览并决定是否恢复。</span>
    <div class="alert-banner-actions">
      <ActionButton
        type="button"
        @click="emit('open-draft-modal')"
      >
        预览并恢复
      </ActionButton>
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
      :is-open="findBarVisible"
      :focus-replace="findBarFocusReplace"
      @close="handleCloseFindBar"
    />
    <!-- 按文档 ID 隔离编辑器及撤销栈，避免撤销时把上一篇正文写入当前文档。 -->
    <!-- 元数据占位时禁止编辑空正文，失败仍可重新加载。 -->
    <ActionButton
      v-if="!contentLoaded"
      @click="emit('reload-content', activeDoc.id)"
    >
      加载正文
    </ActionButton>
    <LarkEditor
      v-else
      :key="activeDoc.id"
      :doc="activeDoc"
      @focusin="emit('close-drawer')"
      @pointerdown="emit('close-drawer')"
      @change-title="emit('update-doc', { title: $event })"
      @change-icon="emit('update-doc', { icon: $event })"
      @change-content="emit('update-doc', { content: $event })"
      @outline-change="headingList = $event"
      @word-count-change="wordCount = $event"
      @editor-ready="editorRef = $event"
      @open-doc-ref="emit('open-doc-ref', $event)"
      @request-insert-doc-ref="emit('request-insert-doc-ref')"
    />
    <OutlinePanel
      :headings="headingList"
      :is-open="outlineVisible"
      @jump="handleJumpToHeading"
    />
  </div>
</template>
