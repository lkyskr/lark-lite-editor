<script setup lang="ts">
/** K12-K14 导出反馈条、下载确认弹窗与右下角下载任务面板组件。 */
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'; // 管理确认弹窗焦点圈定与卸载清理。
import {
  CheckCircle2, // 全部下载成功绿色对勾图标。
  ChevronDown, // 任务面板折叠图标。
  ChevronUp, // 任务面板展开图标。
  FileCode2, // Markdown 格式图标。
  FileText, // Word / PDF 格式图标。
  FolderOpen, // 打开所在目录图标。
  Loader2, // 顶部导出加载动画图标。
  X, // 关闭按钮图标。
} from 'lucide-vue-next'; // 复用项目现有图标库。
import { formatByteSize, type DocumentExportFormat, type useDocumentExport } from '../../features/documents/useDocumentExport'; // 消费导出状态控制器。
import ActionButton from '../common/ActionButton.vue'; // 复用统一按钮与键盘焦点样式。

/** 接收工作区注入的导出控制器实例。 */
const props = defineProps<{
  state: ReturnType<typeof useDocumentExport>; // 仅通过公开状态与方法交互。
}>();

const {
  exportLoading, // 顶部「正在导出文档」加载态。
  exportError, // 顶部导出失败原因。
  confirmVisible, // 下载确认弹窗可见性。
  pendingDownload, // 待下载文件元数据。
  downloadSubmitting, // 文件写入进行中锁。
  taskList, // 下载任务列表。
  panelVisible, // 右下角任务面板可见性。
  panelCollapsed, // 右下角任务面板折叠态。
  directoryPickerSupported, // 当前浏览器是否支持自定义目录。
  directoryLabel, // 当前显示的目标目录名。
  totalTaskBytes, // 所有任务总字节数。
  finishedTaskCount, // 已完成或已发起的任务数。
  allDirectSuccess, // 是否全部明确写入成功。
} = props.state;

const confirmDialogRef = ref<HTMLDialogElement | null>(null); // 原生模态下载确认弹窗引用。
let previousFocus: HTMLElement | null = null; // 记录打开确认弹窗前的焦点元素以便关闭后恢复。

/** 将导出格式枚举映射为中文简短标签。 */
function getFormatBadge(format: DocumentExportFormat): string {
  if (format === 'docx') { // Word 文档。
    return 'Word'; // 返回 Word 标签。
  }
  if (format === 'pdf') { // PDF 文档。
    return 'PDF'; // 返回 PDF 标签。
  }
  return 'MD'; // Markdown 标签。
}

/** 监听确认弹窗显示状态，自动托管 showModal 与焦点恢复。 */
watch(confirmVisible, async (visible) => {
  if (visible) { // 打开弹窗前记录原焦点。
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null; // 缓存触发源。
    await nextTick(); // 等待 DOM 渲染完毕。
    if (confirmVisible.value && !confirmDialogRef.value?.open) { // 防止重复调用 showModal。
      confirmDialogRef.value?.showModal(); // 开启原生模态与焦点陷阱。
    }
  } else { // 关闭弹窗并恢复原焦点。
    confirmDialogRef.value?.close(); // 退出模态状态。
    if (previousFocus?.isConnected) { // 原元素仍在文档树中时归还焦点。
      previousFocus.focus(); // 恢复焦点位置。
    }
    previousFocus = null; // 清空引用。
  }
});

/** 无参卸载清理，释放原生 dialog 模态状态。 */
onBeforeUnmount(() => {
  confirmDialogRef.value?.close(); // 关闭模态层。
  previousFocus = null; // 释放元素引用。
});
</script>

<template>
  <!-- K12 顶部导出反馈条：加载中展示动画与「正在导出文档」，失败时展示原因与重试按钮。 -->
  <div
    v-if="exportLoading || exportError"
    class="export-feedback-banner"
    :class="{ 'is-error': Boolean(exportError) }"
    role="status"
    aria-live="polite"
  >
    <template v-if="exportLoading">
      <Loader2 :size="15" class="export-spinner" />
      <span>正在导出文档</span>
    </template>
    <template v-else>
      <span class="export-error-text">{{ exportError }}</span>
      <ActionButton type="button" @click="props.state.retryLastExport()">
        重试
      </ActionButton>
      <button
        type="button"
        class="export-icon-close"
        aria-label="关闭导出错误提示"
        @click="props.state.clearExportError()"
      >
        <X :size="14" />
      </button>
    </template>
  </div>

  <!-- K13 下载确认弹窗：展示「下载 1 个文件」、目标目录、更换目录与取消/下载按钮。 -->
  <dialog
    ref="confirmDialogRef"
    class="app-dialog export-confirm-dialog"
    aria-labelledby="export-confirm-title"
    @cancel.prevent="props.state.cancelDownloadConfirm()"
  >
    <h2 id="export-confirm-title">下载 1 个文件</h2>
    <div v-if="pendingDownload" class="export-confirm-card">
      <div class="export-confirm-file">
        <span class="export-format-badge">{{ getFormatBadge(pendingDownload.format) }}</span>
        <strong class="export-confirm-name">{{ pendingDownload.fileName }}</strong>
        <span class="export-confirm-size">{{ formatByteSize(pendingDownload.sizeBytes) }}</span>
      </div>
      <div class="export-confirm-dir">
        <span class="export-confirm-label">下载到</span>
        <span class="export-confirm-path">{{ directoryLabel }}</span>
        <ActionButton
          v-if="directoryPickerSupported"
          type="button"
          :disabled="downloadSubmitting"
          @click="props.state.chooseDownloadDirectory()"
        >
          更换目录
        </ActionButton>
      </div>
      <p v-if="!directoryPickerSupported" class="export-confirm-note">
        当前浏览器将交由浏览器下载管理器保存，完成后提示「已发起下载」。
      </p>
      <ul v-if="pendingDownload.warningList.length" class="export-confirm-warnings">
        <li v-for="(warning, index) in pendingDownload.warningList" :key="index">
          {{ warning }}
        </li>
      </ul>
    </div>
    <div class="app-dialog-actions">
      <ActionButton
        type="button"
        :disabled="downloadSubmitting"
        @click="props.state.cancelDownloadConfirm()"
      >
        取消
      </ActionButton>
      <ActionButton
        type="button"
        class="is-primary"
        :disabled="downloadSubmitting || !pendingDownload"
        @click="props.state.confirmDownload()"
      >
        {{ downloadSubmitting ? '正在保存…' : '下载' }}
      </ActionButton>
    </div>
  </dialog>

  <!-- K14 右下角下载任务面板：展示任务数、总大小、逐项进度与折叠/关闭操作。 -->
  <aside
    v-if="panelVisible && taskList.length"
    class="export-task-panel"
    aria-label="下载任务面板"
  >
    <header class="export-task-header">
      <div class="export-task-summary">
        <CheckCircle2 v-if="allDirectSuccess" :size="16" class="export-success-icon" />
        <strong class="export-task-title">
          {{ allDirectSuccess ? '全部下载成功' : '已发起下载' }}
        </strong>
        <span class="export-task-meta">
          {{ finishedTaskCount }}/{{ taskList.length }} 项 · {{ formatByteSize(totalTaskBytes) }}
        </span>
      </div>
      <div class="export-task-controls">
        <button
          type="button"
          class="export-icon-close"
          :aria-label="panelCollapsed ? '展开下载任务面板' : '折叠下载任务面板'"
          @click="props.state.togglePanelCollapsed()"
        >
          <ChevronUp v-if="panelCollapsed" :size="15" />
          <ChevronDown v-else :size="15" />
        </button>
        <button
          type="button"
          class="export-icon-close"
          aria-label="关闭下载任务面板"
          @click="props.state.closePanel()"
        >
          <X :size="15" />
        </button>
      </div>
    </header>

    <ul v-if="!panelCollapsed" class="export-task-list">
      <li v-for="task in taskList" :key="task.id" class="export-task-item">
        <div class="export-task-icon">
          <FileCode2 v-if="task.format === 'markdown'" :size="16" />
          <FileText v-else :size="16" />
        </div>
        <div class="export-task-info">
          <div class="export-task-name" :title="task.fileName">
            {{ task.fileName }}
          </div>
          <div class="export-task-sub">
            <span v-if="task.status === 'error'" class="export-task-error">{{ task.errorMessage }}</span>
            <span v-else-if="task.totalBytes > 0">
              {{ formatByteSize(task.downloadedBytes) }} / {{ formatByteSize(task.totalBytes) }}
            </span>
            <span v-else>{{ task.directoryLabel }}</span>
            <span class="export-task-status">
              {{ task.status === 'success' ? '已保存' : task.status === 'initiated' ? '已发起下载' : task.status === 'error' ? '失败' : '下载中…' }}
            </span>
          </div>
        </div>
        <button
          type="button"
          class="export-icon-close"
          title="打开文件所在目录"
          aria-label="打开文件所在目录"
          @click="props.state.handleOpenTaskDirectory(task)"
        >
          <FolderOpen :size="14" />
        </button>
      </li>
    </ul>
  </aside>
</template>

<style scoped>
.export-feedback-banner { /* K12 顶部居中悬浮导出进度条。 */
  position: fixed; /* 固定在页面顶部不随正文滚动。 */
  top: 14px; /* 距视口顶部留出安全距离。 */
  left: 50%; /* 水平居中定位。 */
  transform: translateX(-50%); /* 精确居中偏移。 */
  z-index: 1200; /* 位于工具栏之上。 */
  display: inline-flex; /* 紧凑横向排布图标与文字。 */
  align-items: center; /* 垂直居中。 */
  gap: 8px; /* 元素间距。 */
  padding: 8px 14px; /* 胶囊内边距。 */
  border-radius: 999px; /* 胶囊圆角。 */
  border: 1px solid var(--border-color); /* 主题边框。 */
  background: var(--bg-surface); /* 主题浮层底色。 */
  color: var(--text-primary); /* 主题主文字色。 */
  box-shadow: var(--shadow-popup); /* 主题柔和阴影。 */
  font-size: 13px; /* 清晰提示字号。 */
}

.export-feedback-banner.is-error { /* 失败态边框突出提示。 */
  border-color: var(--danger-color); /* 主题警示边框色。 */
}

.export-error-text { /* 失败原因文字。 */
  color: var(--danger-color); /* 使用主题警示色。 */
}

.export-spinner { /* 旋转加载动画图标。 */
  color: var(--brand-primary); /* 使用品牌主色。 */
  animation: export-spin 0.9s linear infinite; /* 持续旋转提示进行中。 */
}

@keyframes export-spin { /* 360 度线性旋转关键帧。 */
  from {
    transform: rotate(0deg); /* 起始角度。 */
  }
  to {
    transform: rotate(360deg); /* 结束角度。 */
  }
}

.export-icon-close { /* 轻量图标按钮样式。 */
  display: inline-flex; /* 居中对齐图标。 */
  align-items: center; /* 垂直居中。 */
  justify-content: center; /* 水平居中。 */
  width: 24px; /* 固定宽度。 */
  height: 24px; /* 固定高度。 */
  border: none; /* 无边框。 */
  border-radius: var(--action-radius); /* 统一圆角。 */
  background: transparent; /* 透明底色。 */
  color: var(--text-secondary); /* 次要图标色。 */
  cursor: pointer; /* 指针反馈。 */
}

.export-icon-close:hover { /* 悬停高亮。 */
  background: var(--bg-hover); /* 主题悬停色。 */
  color: var(--text-primary); /* 主文字色。 */
}

.export-confirm-dialog { /* K13 下载确认弹窗宽度。 */
  width: min(480px, calc(100vw - 32px)); /* 适配桌面与窄屏。 */
}

.export-confirm-dialog h2 { /* 弹窗标题样式。 */
  margin: 0 0 12px 0; /* 底部留白。 */
  font-size: 18px; /* 统一弹窗标题字号。 */
}

.export-confirm-card { /* 文件与目标目录信息卡片。 */
  display: flex; /* 纵向排布。 */
  flex-direction: column; /* 垂直排列。 */
  gap: 10px; /* 行间距。 */
  margin-bottom: 16px; /* 与底部按钮分隔。 */
}

.export-confirm-file { /* 文件名与大小行。 */
  display: flex; /* 横向排布。 */
  align-items: center; /* 垂直居中。 */
  gap: 8px; /* 间距。 */
  padding: 10px 12px; /* 内部留白。 */
  border-radius: var(--action-radius); /* 统一圆角。 */
  background: var(--bg-code); /* 浅层卡片底色。 */
}

.export-format-badge { /* 格式简短标签。 */
  padding: 2px 6px; /* 紧凑内边距。 */
  border-radius: 4px; /* 小圆角。 */
  background: var(--bg-active); /* 品牌淡蓝底色。 */
  color: var(--brand-primary); /* 品牌主色。 */
  font-size: 11px; /* 标签字号。 */
  font-weight: 600; /* 加粗易读。 */
}

.export-confirm-name { /* 文件名支持截断防溢出。 */
  flex: 1; /* 占满中间空间。 */
  min-width: 0; /* 允许文本省略。 */
  overflow: hidden; /* 隐藏溢出。 */
  text-overflow: ellipsis; /* 省略号。 */
  white-space: nowrap; /* 单行展示。 */
  font-size: 13px; /* 正文字号。 */
}

.export-confirm-size { /* 文件大小弱化展示。 */
  font-size: 12px; /* 辅助字号。 */
  color: var(--text-secondary); /* 次要文字色。 */
  flex-shrink: 0; /* 不压缩大小文本。 */
}

.export-confirm-dir { /* 下载目标目录行。 */
  display: flex; /* 横向排布。 */
  align-items: center; /* 垂直居中。 */
  gap: 8px; /* 间距。 */
  font-size: 13px; /* 常规字号。 */
}

.export-confirm-label { /* 「下载到」标签。 */
  color: var(--text-secondary); /* 次要文字色。 */
  flex-shrink: 0; /* 保持标签宽度。 */
}

.export-confirm-path { /* 目录名显示。 */
  flex: 1; /* 占满中间空间。 */
  min-width: 0; /* 允许省略。 */
  overflow: hidden; /* 隐藏溢出。 */
  text-overflow: ellipsis; /* 省略号。 */
  white-space: nowrap; /* 单行显示。 */
  color: var(--text-primary); /* 主文字色。 */
}

.export-confirm-note { /* 浏览器降级说明文案。 */
  margin: 0; /* 清除默认外边距。 */
  font-size: 12px; /* 辅助字号。 */
  color: var(--text-secondary); /* 次要文字色。 */
}

.export-confirm-warnings { /* 格式降级提示列表。 */
  margin: 0; /* 清除默认外边距。 */
  padding-left: 18px; /* 列表缩进。 */
  font-size: 12px; /* 辅助字号。 */
  color: var(--text-secondary); /* 次要文字色。 */
  line-height: 1.5; /* 可读行高。 */
}

.export-task-panel { /* K14 右下角悬浮下载任务面板。 */
  position: fixed; /* 固定在视口右下角。 */
  right: 18px; /* 右侧安全边距。 */
  bottom: 18px; /* 底部安全边距。 */
  z-index: 1150; /* 位于主内容之上。 */
  width: min(360px, calc(100vw - 32px)); /* 适配窄屏。 */
  border: 1px solid var(--border-color); /* 主题边框色。 */
  border-radius: 10px; /* 卡片圆角。 */
  background: var(--bg-surface); /* 主题浮层底色。 */
  box-shadow: var(--shadow-popup); /* 主题浮层阴影。 */
  overflow: hidden; /* 裁切内部圆角。 */
}

.export-task-header { /* 任务面板顶栏。 */
  display: flex; /* 两端排布摘要与折叠关闭按钮。 */
  align-items: center; /* 垂直居中。 */
  justify-content: space-between; /* 左右分布。 */
  gap: 8px; /* 最小间距。 */
  padding: 10px 12px; /* 内部留白。 */
  border-bottom: 1px solid var(--border-color); /* 底部分割线。 */
  background: var(--bg-sidebar); /* 轻微区分顶栏底色。 */
}

.export-task-summary { /* 图标、状态文案与总大小摘要。 */
  display: flex; /* 横向排布。 */
  align-items: center; /* 垂直居中。 */
  gap: 6px; /* 紧凑间距。 */
  min-width: 0; /* 允许文本收缩。 */
}

.export-success-icon { /* 全部下载成功绿色对勾图标。 */
  color: var(--success-color); /* 使用主题成功绿色突出完成状态。 */
  flex-shrink: 0; /* 固定图标尺寸。 */
}

.export-task-title { /* 面板状态标题。 */
  font-size: 13px; /* 紧凑标题字号。 */
  color: var(--text-primary); /* 主题主文字色。 */
}

.export-task-meta { /* 任务数与总大小。 */
  font-size: 12px; /* 辅助字号。 */
  color: var(--text-secondary); /* 次要文字色。 */
}

.export-task-controls { /* 折叠与关闭按钮组。 */
  display: flex; /* 横向排布。 */
  align-items: center; /* 垂直居中。 */
  gap: 2px; /* 紧凑间距。 */
}

.export-task-list { /* 任务列表容器。 */
  list-style: none; /* 移除默认圆点。 */
  margin: 0; /* 清除默认外边距。 */
  padding: 6px 0; /* 上下内边距。 */
  max-height: 220px; /* 超出时内部滚动。 */
  overflow-y: auto; /* 纵向滚动。 */
}

.export-task-item { /* 单条下载任务行。 */
  display: flex; /* 横向排布图标、信息与目录按钮。 */
  align-items: center; /* 垂直居中。 */
  gap: 10px; /* 列间距。 */
  padding: 8px 12px; /* 行内边距。 */
}

.export-task-item:hover { /* 悬停高亮。 */
  background: var(--bg-hover); /* 主题悬停色。 */
}

.export-task-icon { /* 格式图标占位。 */
  display: inline-flex; /* 居中图标。 */
  align-items: center; /* 垂直居中。 */
  justify-content: center; /* 水平居中。 */
  width: 28px; /* 固定图标框宽度。 */
  height: 28px; /* 固定图标框高度。 */
  border-radius: 6px; /* 圆角。 */
  background: var(--bg-active); /* 浅蓝图标底色。 */
  color: var(--brand-primary); /* 品牌主色。 */
  flex-shrink: 0; /* 不压缩。 */
}

.export-task-info { /* 文件名与进度文字区。 */
  flex: 1; /* 占满剩余宽度。 */
  min-width: 0; /* 允许文件名省略。 */
}

.export-task-name { /* 下载文件名。 */
  font-size: 13px; /* 正文字号。 */
  color: var(--text-primary); /* 主文字色。 */
  overflow: hidden; /* 隐藏溢出。 */
  text-overflow: ellipsis; /* 省略号。 */
  white-space: nowrap; /* 单行展示。 */
}

.export-task-sub { /* 大小与状态辅助行。 */
  display: flex; /* 横向排布。 */
  align-items: center; /* 垂直居中。 */
  justify-content: space-between; /* 两端对齐。 */
  gap: 6px; /* 间距。 */
  margin-top: 2px; /* 与文件名微距分隔。 */
  font-size: 11px; /* 辅助字号。 */
  color: var(--text-secondary); /* 次要文字色。 */
}

.export-task-status { /* 状态文字。 */
  flex-shrink: 0; /* 保持状态可见。 */
}

.export-task-error { /* 失败原因文字。 */
  color: var(--danger-color); /* 主题警示色。 */
}
</style>
