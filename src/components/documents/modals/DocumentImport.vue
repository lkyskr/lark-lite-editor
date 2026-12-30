<script setup lang="ts">
import { getFolderOptions } from '@/features/documents/folderOptions'; // 生成目标目录路径选项。
import { getImportRelativePath } from '@/features/documents/droppedFolder'; // 统一读取文件夹选择器或拖入文件夹的相对路径。
/** 全局拖入提示与导入确认界面，业务队列由工作区 Hook 提供。 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'; // 弹窗焦点和展示派生值留在组件。
import {
  AlertCircle, // 批次与文件异常提示图标。
  CheckCircle2, // 导入成功状态图标。
  FileText, // 待导入文档图标。
  FileWarning, // 无法导入或失败文件图标。
  Folder, // 目标目录图标。
  Loader2, // 正在导入加载动画图标。
  Upload, // 弹窗标题上传图标。
  X, // 顶栏关闭图标。
} from 'lucide-vue-next'; // 复用项目统一图标库。
import ActionButton from '@/components/common/ActionButton.vue'; // 复用禁用态与键盘焦点样式。
import { formatByteSize } from '@/features/documents/useDocumentExport'; // 复用人性化文件体积格式化工具。
import type { DocItem } from '@/types/document'; // 显示目标目录的结构信息。
import type { useDocumentImport } from '@/features/documents/useDocumentImport'; // 组件只消费公开状态和方法。

const props = defineProps<{
  state: ReturnType<typeof useDocumentImport>; // 工作区独享的导入控制器，不直接修改内部状态。
  documentList: DocItem[]; // 最新未删除目录节点，不需要批量读取正文。
}>();
const emit = defineEmits<{
  (event: 'open-document', id: string): void; // 用户从成功结果主动打开文档。
}>();
const { itemList, importVisible, dropVisible, importLoading, selectedParentId, importMode, errorMessage,
  completedCount, processedCount, pendingCount } = props.state; // 只读展示，通过控制器公开方法更新。
const dialogRef = ref<HTMLDialogElement | null>(null); // 原生 dialog 提供焦点圈定、Esc 和背景隔离。
let previousFocus: HTMLElement | null = null; // 关闭后恢复到进入导入前的操作位置。

/** 无参返回当前可导入目录的完整路径选项，不读取正文。 */
const folderOptions = computed(() => {
  return getFolderOptions(props.documentList); // 根据最新目录编号和祖先名称生成选项。
});

/** event 为原生选择器变更，统一将根目录空值交给 Hook 转为 null。 */
function handleParentChange(event: Event): void {
  props.state.setSelectedParentId((event.target as HTMLSelectElement).value);
}

/** event 为原生导入格式选择器变更，切换 Markdown 解析或纯文本模式（DOC-06）。 */
function handleImportModeChange(event: Event): void {
  const mode = (event.target as HTMLSelectElement).value === 'plain' ? 'plain' : 'markdown'; // 收窄为合法导入模式。
  props.state.setImportMode(mode); // 交由 Hook 更新当前批次导入模式。
}

/** 无参关闭操作；处理中由 Hook 拒绝，原生 Esc 也遵守同一规则。 */
function handleClose(): void {
  props.state.close();
}

/** 无参确认导入或重试失败项；队列负责捕获错误和解除加载状态。 */
function handleSubmit(): void {
  void props.state.submit();
}

/** id 为成功创建的文档 ID，用户主动选择时通过工作区公开入口切换。 */
function handleOpenDocument(id: string): void {
  emit('open-document', id);
}

watch(importVisible, async (visible) => {
  if (visible) {
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null; // 记录真实焦点。
    await nextTick(); // 等 dialog 挂载并更新列表后再进入模态状态。
    if (importVisible.value && !dialogRef.value?.open) {
      dialogRef.value?.showModal(); // 不重复打开，使用原生焦点陷阱。
    }
  } else {
    dialogRef.value?.close(); // 恢复背景页面交互。
    if (previousFocus?.isConnected) {
      previousFocus.focus(); // 被导入成功切换卸载的编辑器不会再被聚焦。
    }
    previousFocus = null;
  }
});

onBeforeUnmount(() => {
  dialogRef.value?.close(); // 组件拥有 dialog 资源，卸载时释放模态状态。
  previousFocus = null;
});
</script>

<template>
  <!-- 提示层不接收鼠标事件，保证子元素进出不会触发额外拖拽抖动。 -->
  <div v-if="dropVisible" class="document-drop-overlay" role="status" aria-live="polite">
    <div class="document-drop-card">
      <span class="document-drop-icon">
        <Upload :size="28" />
      </span>
      <strong>松开以导入文档或文件夹</strong>
      <span>支持 Markdown（.md / .markdown）、TXT 及本地文件夹，松开后确认导入位置</span>
    </div>
  </div>
  <!-- dialog 常驻，打开时再由浏览器管理焦点，避免首次拖入丢失模态引用。 -->
  <dialog ref="dialogRef" class="document-import-dialog" aria-labelledby="document-import-title" @cancel.prevent="handleClose">
    <div class="document-import-shell">
      <header class="document-import-header">
        <div class="document-import-title-group">
          <span class="document-import-title-icon">
            <Upload :size="18" />
          </span>
          <div>
            <h2 id="document-import-title">导入文档</h2>
            <p class="document-import-subtitle">
              {{
                itemList[0] && getImportRelativePath(itemList[0].file)
                  ? '保留目录结构，仅上传文档中独立成行的相对路径图片；重名会自动追加序号。'
                  : '支持 UTF-8 编码的 .md、.markdown、.txt；每批最多 50 个文件，不限文件大小。'
              }}
            </p>
          </div>
        </div>
        <button
          type="button"
          class="document-import-close"
          :disabled="importLoading"
          aria-label="关闭导入文档窗口"
          @click="handleClose"
        >
          <X :size="16" />
        </button>
      </header>

      <div class="document-import-body">
        <div class="document-import-target">
          <label for="document-import-parent" class="document-import-label">
            <Folder :size="15" />
            <span>导入到</span>
          </label>
          <select
            id="document-import-parent"
            class="document-import-select"
            :value="selectedParentId ?? ''"
            :disabled="importLoading"
            @change="handleParentChange"
          >
            <option value="">根目录</option>
            <option
              v-if="selectedParentId && !folderOptions.some((option) => option.value === selectedParentId)"
              :value="selectedParentId"
              disabled
            >
              目标目录已失效，请重新选择
            </option>
            <option v-for="option in folderOptions" :key="option.value" :value="option.value">
              {{ option.label }}
            </option>
          </select>
        </div>

        <div class="document-import-target">
          <label for="document-import-mode" class="document-import-label">
            <FileText :size="15" />
            <span>导入格式</span>
          </label>
          <select
            id="document-import-mode"
            class="document-import-select"
            :value="importMode"
            :disabled="importLoading"
            @change="handleImportModeChange"
          >
            <option value="markdown">解析 Markdown（.txt 保持纯文本）</option>
            <option value="plain">全部按纯文本导入（保留字面符号与 HTML 标签）</option>
          </select>
        </div>

        <div v-if="errorMessage" role="alert" class="document-import-alert">
          <AlertCircle :size="15" class="document-import-alert-icon" />
          <span>{{ errorMessage }}</span>
        </div>

        <ul class="document-import-list" aria-label="导入文件列表">
          <li
            v-for="item in itemList"
            :key="item.id"
            :class="['document-import-item', `is-${item.status}`]"
          >
            <span class="document-import-file-icon">
              <CheckCircle2 v-if="item.status === 'success'" :size="16" />
              <Loader2 v-else-if="item.status === 'importing'" :size="16" class="is-spin" />
              <FileWarning v-else-if="item.status === 'invalid' || item.status === 'error'" :size="16" />
              <FileText v-else :size="16" />
            </span>

            <div class="document-import-file-main">
              <div class="document-import-file-top">
                <strong class="document-import-file-name" :title="getImportRelativePath(item.file) || item.file.name">
                  {{ getImportRelativePath(item.file) || item.file.name }}
                </strong>
                <span class="document-import-file-size">{{ formatByteSize(item.file.size) }}</span>
              </div>
              <p v-if="item.message" class="document-import-file-msg">{{ item.message }}</p>
            </div>

            <div class="document-import-file-right">
              <span v-if="item.status === 'ready'" class="document-import-badge is-ready">等待导入</span>
              <span v-else-if="item.status === 'importing'" class="document-import-badge is-importing">正在导入…</span>
              <span v-else-if="item.status === 'success'" class="document-import-badge is-success">
                已导入：{{ item.created?.title }}
              </span>
              <span v-else class="document-import-badge is-error">
                {{ item.status === 'invalid' ? '无法导入' : '导入失败' }}
              </span>
              <ActionButton
                v-if="item.created"
                type="button"
                :disabled="importLoading"
                @click="handleOpenDocument(item.created.id)"
              >
                打开文档
              </ActionButton>
            </div>
          </li>
        </ul>
      </div>

      <footer class="document-import-footer">
        <p class="document-import-summary" role="status" aria-live="polite">
          已处理 {{ processedCount }} / {{ itemList.length }} 个文件，成功 {{ completedCount }} 个，
          失败 {{ itemList.filter((item) => item.status === 'error').length }} 个，
          无法导入 {{ itemList.filter((item) => item.status === 'invalid').length }} 个
        </p>
        <div class="document-import-actions">
          <ActionButton type="button" :disabled="importLoading" @click="handleClose">
            {{ completedCount ? '关闭' : '取消' }}
          </ActionButton>
          <ActionButton
            type="button"
            class="is-primary"
            :disabled="importLoading || !pendingCount"
            @click="handleSubmit"
          >
            {{ importLoading ? '正在导入…' : itemList.some((item) => item.status === 'error') ? '重试失败项' : '导入' }}
          </ActionButton>
        </div>
      </footer>
    </div>
  </dialog>
</template>
