<script setup lang="ts">
/** 云文档拖入上传的非模态列表：只展示真实队列，暂停、继续和关闭均调用控制器，不伪造进度。 */
import { computed, ref, watch } from 'vue'; // 只持有面板折叠状态，其余均从队列派生。
import { CheckCircle2, ChevronDown, ChevronUp, Circle, ExternalLink, LoaderCircle, X } from 'lucide-vue-next'; // 复用状态和操作图标。
import { formatByteSize } from '@/features/documents/useDocumentExport'; // 沿用全项目文件大小单位。
import type { useDocumentImport } from '@/features/documents/useDocumentImport'; // 消费同一个导入队列。
import type { DocumentImportItem } from '@/types/document'; // 明确进度项的共享契约。

/** 工作区持有的上传状态，不在面板内创建或复制任务。 */
const props = defineProps<{
  state: ReturnType<typeof useDocumentImport>; // 队列及暂停、继续、关闭操作。
}>();
/** 打开文档沿用工作区现有保存校验和导航入口。 */
const emit = defineEmits<{
  (event: 'open-document', id: string): void; // 成功上传的真实文档编号。
}>();
const collapsed = ref(false); // 当前列表是否折叠，仅影响展示，不暂停后台上传。
const allSuccess = computed(() => props.state.itemList.value.length > 0 && props.state.completedCount.value === props.state.itemList.value.length); // 服务端逐项确认后才显示全部成功。
const totalBytes = computed(() => props.state.itemList.value.reduce((total, item) => total + item.file.size, 0)); // total 为累计源字节，item 为当前队列文件。
const hasErrors = computed(() => Boolean(props.state.errorMessage.value) || props.state.itemList.value.some((item) => item.status === 'error' || item.status === 'invalid')); // item 为可能需要重试或不支持的条目。

/** item 为真实队列项；返回显示百分比，100% 的网络进度不能替代成功响应。 */
function percent(item: DocumentImportItem): number {
  return item.file.size > 0 ? Math.min(100, Math.round((item.uploadedBytes ?? 0) * 100 / item.file.size)) : 0; // 按当前请求上传比例折算，不使用动画计时。
}

/** visible 为上传列表的显示状态；新的批次或重新打开时展开列表，不修改业务队列。 */
watch(() => props.state.uploadVisible.value, (visible) => {
  if (visible) { // 新上传应展示具体文件，避免沿用旧折叠状态。
    collapsed.value = false; // 恢复完整面板。
  }
});
</script>

<template>
  <!-- 列表可以随页面切换继续展示；只有云文档区域能发起这类上传。 -->
  <aside v-if="state.uploadVisible.value" class="document-upload-panel" aria-label="文档上传任务">
    <header class="document-upload-header">
      <CheckCircle2 v-if="allSuccess" :size="28" class="document-upload-success" />
      <LoaderCircle v-else-if="state.importLoading.value && !state.uploadPaused.value" :size="28" class="document-upload-spin" />
      <Circle v-else :size="28" class="document-upload-pending" />
      <strong v-if="allSuccess">全部上传成功</strong>
      <strong v-else-if="state.uploadPaused.value">已暂停 {{ state.completedCount.value }}/{{ state.itemList.value.length }}</strong>
      <strong v-else-if="hasErrors && !state.importLoading.value">部分上传失败</strong>
      <strong v-else>上传中 {{ state.completedCount.value }}/{{ state.itemList.value.length }}</strong>
      <div class="document-upload-controls">
        <button type="button" :aria-label="collapsed ? '展开上传列表' : '折叠上传列表'" @click="collapsed = !collapsed">
          <ChevronUp v-if="collapsed" :size="22" />
          <ChevronDown v-else :size="22" />
        </button>
        <button type="button" aria-label="关闭上传列表" @click="state.closeUploadPanel()">
          <X :size="22" />
        </button>
      </div>
    </header>
    <template v-if="!collapsed">
      <div class="document-upload-summary" role="status" aria-live="polite">
        <span v-if="allSuccess">已上传 {{ state.completedCount.value }} 个任务，共 {{ formatByteSize(totalBytes) }}</span>
        <span v-else>速度: {{ formatByteSize(state.uploadSpeed.value) }}/s</span>
        <button v-if="state.uploadPaused.value" type="button" :disabled="state.importLoading.value" @click="state.resumeUploads()">全部继续</button>
        <button v-else-if="state.importLoading.value" type="button" @click="state.pauseUploads()">全部暂停</button>
        <button v-else-if="state.pendingCount.value" type="button" @click="state.resumeUploads()">重试失败项</button>
      </div>
      <p v-if="state.errorMessage.value" class="document-upload-error">{{ state.errorMessage.value }}</p>
      <ul class="document-upload-list">
        <!-- item 为真实文件队列项，上传失败或不支持时保留具体原因。 -->
        <li v-for="item in state.itemList.value" :key="item.id" class="document-upload-item">
          <span class="document-upload-file-icon">
            <!-- 实心蓝色纸张、深蓝折角与反白类型标记，对齐参考图。 -->
            <svg width="22" height="26" viewBox="0 0 48 56" aria-hidden="true">
              <path d="M6 0h25l14 14v36a6 6 0 0 1-6 6H6a6 6 0 0 1-6-6V6a6 6 0 0 1 6-6Z" class="document-upload-paper" />
              <path d="M30 0v10a5 5 0 0 0 5 5h10Z" class="document-upload-fold" />
              <text x="23" y="39" text-anchor="middle">{{ /\.(md|markdown)$/i.test(item.file.name) ? '&lt;/&gt;' : /\.txt$/i.test(item.file.name) ? 'T' : 'F' }}</text>
            </svg>
          </span>
          <div class="document-upload-file-main">
            <div class="document-upload-name" :title="item.file.name">{{ item.file.name }}</div>
            <div v-if="item.status === 'error' || item.status === 'invalid'" class="document-upload-error">{{ item.message }}</div>
            <div v-else class="document-upload-size">{{ formatByteSize(item.uploadedBytes ?? 0) }} / {{ formatByteSize(item.file.size) }}</div>
          </div>
          <button v-if="item.created" type="button" class="document-upload-open" aria-label="打开上传的文档" @click="emit('open-document', item.created.id)">
            <ExternalLink :size="18" />
          </button>
          <template v-else>
            <span class="document-upload-percent">{{ percent(item) }}%</span>
            <LoaderCircle v-if="item.status === 'importing' && !state.uploadPaused.value" :size="18" class="document-upload-spin" />
            <Circle v-else :size="18" class="document-upload-pending" />
          </template>
        </li>
      </ul>
    </template>
  </aside>
</template>

<style scoped>
.document-upload-panel { /* 参考图右下角的浮动任务列表。 */
  position: fixed; /* 切换工作区或滚动列表时位置保持稳定。 */
  right: 32px; /* 对齐截图的右侧留白。 */
  bottom: 36px; /* 不贴住系统任务栏。 */
  z-index: 1100; /* 位于正文之上，低于原生模态框。 */
  width: min(420px, calc(100vw - 32px)); /* 参考图比例及窄窗口适配。 */
  border: 1px solid var(--border-color); /* 浅灰细边框。 */
  border-radius: 8px; /* 与截图一致的紧凑圆角。 */
  background: var(--bg-surface); /* 跟随主题的白色或暗色卡片。 */
  color: var(--text-primary); /* 使用正文色。 */
  box-shadow: var(--shadow-popup); /* 保留轻量浮层阴影。 */
  overflow: hidden; /* 汇总条和列表裁切到圆角内。 */
}
.document-upload-header { /* 图标、标题和两个控制按钮。 */
  display: flex; /* 横向排列。 */
  align-items: center; /* 垂直居中。 */
  gap: 16px; /* 图标和标题保持截图中的距离。 */
  min-height: 68px; /* 参考图顶部标题区高度。 */
  padding: 16px 20px; /* 左右留白。 */
}
.document-upload-header strong { /* 标题使用明显的较大粗体。 */
  flex: 1; /* 控制按钮靠右。 */
  min-width: 0; /* 窄屏时允许标题收缩。 */
  font-size: 22px; /* 对齐截图标题比例。 */
  line-height: 28px; /* 保持行高稳定。 */
  font-weight: 600; /* 成功和上传标题使用同一字重。 */
}
.document-upload-controls { /* 折叠和关闭入口。 */
  display: flex; /* 控件横排。 */
  gap: 18px; /* 保留截图中的按钮间距。 */
}
.document-upload-controls button,
.document-upload-open { /* 无底色的灰色图标按钮。 */
  display: grid; /* 图标居中。 */
  place-items: center; /* 居中点击区域。 */
  width: 24px; /* 足够的图标按钮宽度。 */
  height: 24px; /* 与图标对齐。 */
  padding: 0; /* 不添加原生留白。 */
  border: 0; /* 去除按钮边框。 */
  background: transparent; /* 与卡片底色一致。 */
  color: var(--text-secondary); /* 次要图标灰色。 */
  cursor: pointer; /* 提示可操作。 */
}
.document-upload-summary { /* 截图中浅灰色的速度或结果汇总条。 */
  display: flex; /* 左侧状态、右侧暂停或继续操作。 */
  align-items: center; /* 文字垂直居中。 */
  justify-content: space-between; /* 保持左右对齐。 */
  gap: 12px; /* 避免窄屏文字与操作重叠。 */
  padding: 10px 24px; /* 保持约四十像素条高。 */
  background: var(--bg-sidebar); /* 与参考图一致的弱灰底色。 */
  font-size: 14px; /* 汇总文字比例。 */
  line-height: 20px; /* 稳定汇总条高度。 */
}
.document-upload-summary button { /* 全部暂停、继续和重试使用文字入口。 */
  padding: 0; /* 不显示多余按钮留白。 */
  border: 0; /* 无描边。 */
  background: transparent; /* 保留汇总条底色。 */
  color: var(--text-primary); /* 参考图操作文字为深色。 */
  font: inherit; /* 沿用汇总文字样式。 */
  white-space: nowrap; /* 操作文案不拆行。 */
  cursor: pointer; /* 显示点击反馈。 */
}
.document-upload-summary button:disabled { /* 请求正在结束时禁止启动并行继续。 */
  opacity: 0.5; /* 反映暂不可操作。 */
  cursor: wait; /* 表示正在等待取消完成。 */
}
.document-upload-list { /* 多任务列表只在卡片内部滚动。 */
  max-height: min(320px, 50vh); /* 不超出可见窗口。 */
  overflow-y: auto; /* 多项逐条滚动。 */
  margin: 0; /* 去除原生 ul 外边距。 */
  padding: 0; /* 行内单独控制留白。 */
  list-style: none; /* 不显示项目符号。 */
}
.document-upload-item { /* 文件图标、名称、体积和状态。 */
  display: flex; /* 所有项目横向排列。 */
  align-items: center; /* 两行文字与图标居中。 */
  gap: 12px; /* 保留文件摘要间距。 */
  min-height: 64px; /* 与截图中的单文件行比例一致。 */
  padding: 12px 24px; /* 与汇总条左右对齐。 */
}
.document-upload-file-icon { /* 蓝色文件类型徽标。 */
  display: grid; /* 文件图标居中。 */
  place-items: center; /* 图标不偏离行高。 */
  flex: 0 0 28px; /* 文件类型固定宽度。 */
  color: var(--brand-primary); /* 与参考图文件蓝色一致。 */
}
.document-upload-file-main { /* 文件摘要占据中间可用空间。 */
  flex: 1; /* 将打开按钮或进度推到右侧。 */
  min-width: 0; /* 长文件名可以省略。 */
}
.document-upload-paper { /* 文件徽标的实心蓝色主体。 */
  fill: var(--icon-document); /* 与聊天文件预览保持同一语义色。 */
}
.document-upload-fold { /* 文件徽标折角。 */
  fill: var(--icon-document-fold); /* 深蓝折角区分纸张轮廓。 */
}
.document-upload-file-icon text { /* 反白的类型标记。 */
  fill: var(--text-on-brand); /* 保持可读对比。 */
  font-size: 23px; /* 编码标记和 T 均不溢出纸张。 */
  font-family: inherit; /* 与页面使用相同字体。 */
}
.document-upload-name { /* 文件名保持单行。 */
  overflow: hidden; /* 不撑宽卡片。 */
  text-overflow: ellipsis; /* 完整名称通过 title 查看。 */
  white-space: nowrap; /* 与截图一样保持一行。 */
  font-size: 15px; /* 文件名称字号。 */
  line-height: 22px; /* 文件名行高。 */
}
.document-upload-size,
.document-upload-percent { /* 次要体积和百分比信息。 */
  color: var(--text-muted); /* 灰色弱化元数据。 */
  font-size: 12px; /* 与截图体积文字比例一致。 */
  line-height: 18px; /* 两行摘要间距。 */
}
.document-upload-error { /* 错误不混入成功汇总。 */
  margin: 0; /* 行内与批次错误使用同一留白策略。 */
  color: var(--danger-color); /* 统一错误语义色。 */
  font-size: 12px; /* 保持错误信息紧凑。 */
  overflow-wrap: anywhere; /* 错误中的长文件名允许换行。 */
}
.document-upload-success { /* 全部成功后的绿色对勾。 */
  color: var(--success-color); /* 只在响应确认后显示。 */
}
.document-upload-pending,
.document-upload-spin { /* 等待和上传中的蓝色状态。 */
  color: var(--action-emphasis); /* 使用截图中的强调蓝。 */
  flex-shrink: 0; /* 不被长文件名挤扁。 */
}
.document-upload-spin { /* 仅上传中的实际请求显示旋转图标。 */
  animation: document-upload-spin 1s linear infinite; /* 旋转不改变实际进度值。 */
}
@keyframes document-upload-spin { /* 状态图标的轻量旋转动画。 */
  to { /* 一轮旋转结束位置。 */
    transform: rotate(360deg); /* 不影响列表布局。 */
  }
}
</style>
