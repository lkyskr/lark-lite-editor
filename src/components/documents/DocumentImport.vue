<script setup lang="ts">
/** 全局拖入提示与导入确认界面，业务队列由工作区 Hook 提供。 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'; // 弹窗焦点和展示派生值留在组件。
import ActionButton from '../common/ActionButton.vue'; // 复用禁用态与键盘焦点样式。
import type { DocItem } from '../../types/document'; // 显示目标目录的结构信息。
import type { useDocumentImport } from '../../features/documents/useDocumentImport'; // 组件只消费公开状态和方法。

const props = defineProps<{
  state: ReturnType<typeof useDocumentImport>; // 工作区独享的导入控制器，不直接修改内部状态。
  documentList: DocItem[]; // 最新未删除目录节点，不需要批量读取正文。
}>();
const emit = defineEmits<{
  (event: 'open-document', id: string): void; // 用户从成功结果主动打开文档。
}>();
const { itemList, importVisible, dropVisible, importLoading, selectedParentId, errorMessage,
  completedCount, processedCount, pendingCount } = props.state; // 只读展示，通过控制器公开方法更新。
const dialogRef = ref<HTMLDialogElement | null>(null); // 原生 dialog 提供焦点圈定、Esc 和背景隔离。
let previousFocus: HTMLElement | null = null; // 关闭后恢复到进入导入前的操作位置。

/** 目录选项沿父链显示完整路径，遇到损坏关系时停止，避免无限循环。 */
const folderOptions = computed(() => {
  const nodeMap = new Map(props.documentList.map((item) => [item.id, item])); // 一次构建目录索引。
  return props.documentList.filter((item) => item.isFolder && !item.deletedAt).map((folder) => {
    const pathList = [folder.title]; // 当前目录作为路径尾部。
    const visited = new Set([folder.id]); // 防止异常循环路径卡住界面。
    let parentId = folder.parentId; // 沿父节点向根回溯。
    while (parentId && !visited.has(parentId)) {
      visited.add(parentId);
      const parent = nodeMap.get(parentId); // 缺失父节点时仍允许显示当前目录名称。
      if (!parent) {
        break;
      }
      pathList.unshift(parent.title);
      parentId = parent.parentId;
    }
    return { value: folder.id, label: pathList.join(' / ') }; // value 使用稳定 ID，不依赖重名标题。
  });
});

/** event 为原生选择器变更，统一将根目录空值交给 Hook 转为 null。 */
function handleParentChange(event: Event): void {
  props.state.setSelectedParentId((event.target as HTMLSelectElement).value);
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
    <strong>松开以导入文档</strong>
    <span>支持 Markdown、TXT；松开后确认导入位置</span>
  </div>
  <!-- dialog 常驻，打开时再由浏览器管理焦点，避免首次拖入丢失模态引用。 -->
  <dialog ref="dialogRef" class="document-import-dialog" aria-labelledby="document-import-title" @cancel.prevent="handleClose">
    <h2 id="document-import-title">导入文档</h2>
    <p>支持 UTF-8 编码的 .md、.markdown、.txt；每批最多 50 个文件，单个 5 MiB，合计 20 MiB。</p>
    <label for="document-import-parent">导入到</label>
    <select
      id="document-import-parent"
      :value="selectedParentId ?? ''"
      :disabled="importLoading"
      @change="handleParentChange"
    >
      <option value="">根目录</option>
      <option
        v-if="selectedParentId && !folderOptions.some((option) => option.value === selectedParentId)"
        :value="selectedParentId"
        disabled
      >目标目录已失效，请重新选择</option>
      <option v-for="option in folderOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
    </select>
    <p v-if="errorMessage" role="alert" class="document-import-error">{{ errorMessage }}</p>
    <ul class="document-import-list" aria-label="导入文件列表">
      <li v-for="item in itemList" :key="item.id">
        <strong>{{ item.file.name }}</strong>
        <span>{{ item.file.size.toLocaleString() }} 字节</span>
        <span v-if="item.status === 'ready'">等待导入</span>
        <span v-else-if="item.status === 'importing'">正在导入…</span>
        <span v-else-if="item.status === 'success'">已导入：{{ item.created?.title }}</span>
        <span v-else class="document-import-error">{{ item.status === 'invalid' ? '无法导入' : '导入失败' }}</span>
        <p v-if="item.message">{{ item.message }}</p>
        <ActionButton v-if="item.created" type="button" :disabled="importLoading" @click="handleOpenDocument(item.created.id)">
          打开文档
        </ActionButton>
      </li>
    </ul>
    <p role="status" aria-live="polite">
      已处理 {{ processedCount }} / {{ itemList.length }} 个文件，成功 {{ completedCount }} 个，
      失败 {{ itemList.filter((item) => item.status === 'error').length }} 个，
      无法导入 {{ itemList.filter((item) => item.status === 'invalid').length }} 个
    </p>
    <footer>
      <ActionButton type="button" :disabled="importLoading" @click="handleClose">
        {{ completedCount ? '关闭' : '取消' }}
      </ActionButton>
      <ActionButton type="button" :disabled="importLoading || !pendingCount" @click="handleSubmit">
        {{ importLoading ? '正在导入…' : itemList.some((item) => item.status === 'error') ? '重试失败项' : '导入' }}
      </ActionButton>
    </footer>
  </dialog>
</template>
