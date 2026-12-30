<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'; // 按当前窗口生命周期管理选择范围。
import type { DocItem } from '../../../types/document'; // 目录节点和完整导出文档。
import type { DocumentBatchReqParams } from '../../../features/documents/types'; // 复用批量移动和回收契约。
import { getFolderOptions } from '../../../features/documents/folderOptions'; // 复用完整目录路径。
import {
  exportFolderPackage, // 执行保留相对路径与图片资源的目录打包。
  type FolderExportFailureItem, // 失败清单单条明细类型。
  type FolderExportResult, // 目录打包结果类型。
} from '../../../features/documents/folderExport'; // 引入 K06 文件夹导出实现。
import { downloadMarkdownFile, htmlToMarkdown } from '../../../features/documents/editor/markdown'; // 复用现有转换和文件下载。
import { showConfirm } from '../../../utils/ui/dialog'; // 真实写入前确认影响范围。
import { showMessage } from '../../../utils/ui/message'; // 导出完成后反馈文档与图片统计。
import ActionButton from '../../common/ActionButton.vue'; // 沿用统一键盘和禁用行为。

/** 工作区提供目录、完整文档读取及协调保存队列的提交入口。 */
const props = defineProps<{
  documentList: DocItem[]; // 当前未删除的文档和目录，不直接修改。
  defaultSelectedId?: string | null; // 可选默认勾选节点编号，供「导出文件夹」入口预选目录。
  onLoad: (id: string) => Promise<DocItem>; // 按编号读取完整文档，失败时拒绝导出。
  onSubmit: (params: DocumentBatchReqParams) => Promise<void>; // 事务成功后由工作区关闭，失败抛出供重试。
}>();

/** 用户退出操作时通知父组件卸载。 */
const emit = defineEmits<{
  (event: 'close'): void; // 关闭不提交，事件无返回值。
}>();

const dialogRef = ref<HTMLDialogElement | null>(null); // 当前模态窗口，提供焦点圈定和键盘关闭。
const submitLoading = ref(false); // 在确认、写入或导出打包时锁定本次范围。
const errorMessage = ref(''); // 操作失败时保留选择并显示具体原因。
const exportFailureList = ref<FolderExportFailureItem[]>([]); // 目录导出时的文档或图片失败明细清单。
const pendingZipResult = ref<FolderExportResult | null>(null); // 存在部分失败时暂存的已成功压缩包结果。
let exportController: AbortController | null = null; // 窗口关闭或卸载时中止在途图片下载。
const batchForm = ref({ // 仅在本次打开期间保留选择与移动目标。
  selectedIdList: new Set<string>(), // 用户直接勾选的节点，子节点随父目录自动包含。
  selectedParentId: '' as string | null, // 空字符串表示尚未选择，null 表示根目录。
});

/** 无参生成目录编号到完整路径的映射，用于显示同名节点的位置。 */
const folderPaths = computed(() => {
  const paths = new Map<string, string>(); // 编号映射只存目录，不加载正文。
  for (const option of getFolderOptions(props.documentList)) { // option 包含文件夹的编号和完整路径。
    paths.set(option.value, option.label); // 后续按节点父编号查找路径。
  }
  return paths; // 模板和目标选择框共享路径。
});

/** 无参计算所有被选中的节点编号，沿子树迭代展开，用集合消除父子重复并阻止循环。 */
const affectedIds = computed(() => {
  const children = new Map<string, string[]>(); // 一个父目录对应所有直接子节点编号。
  for (const item of props.documentList) { // item 为一条有效目录记录。
    if (item.parentId) { // 根节点没有上级，不加入子节点索引。
      const childList = children.get(item.parentId) ?? []; // 当前父目录下已登记的子项。
      childList.push(item.id); // 登记当前编号。
      children.set(item.parentId, childList); // 缓存同级节点。
    }
  }
  const ids = new Set(batchForm.value.selectedIdList); // 复制直接选择，不污染用户的勾选集合。
  for (const parentId of ids) { // 集合迭代会继续访问后续加入的子目录。
    for (const childId of children.get(parentId) ?? []) { // childId 为被选目录的直接子节点。
      ids.add(childId); // 每个节点只处理一次。
    }
  }
  return ids; // 预览、写入和导出共用同一范围。
});

/** 无参返回当前选择中的普通文档，保持目录列表顺序，不含文件夹。 */
const exportList = computed(() => {
  /** item 为目录记录，返回是否需要导出其正文。 */
  return props.documentList.filter((item) => {
    return !item.isFolder && affectedIds.value.has(item.id); // 排除未选中项及目录本身。
  });
});

/** 触发浏览器下载 ZIP 压缩包并释放临时地址，无返回值。 */
function downloadZipBlob(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob); // 生成临时内存下载地址。
  const anchor = document.createElement('a'); // 创建临时下载链接。
  anchor.href = objectUrl; // 指向压缩包内容。
  anchor.download = fileName; // 指定导出文件名。
  anchor.click(); // 发起浏览器下载。
  URL.revokeObjectURL(objectUrl); // 立即释放临时地址避免内存泄漏。
}

/** 清空上一次目录导出残留的失败清单与待下载结果，无返回值。 */
function clearExportReport(): void {
  exportFailureList.value = []; // 清空失败条目。
  pendingZipResult.value = null; // 释放暂存压缩包引用。
}

/** 切换用户直接勾选的 id，保留此前独立选择的子项，移动目标失效时重置，无返回值。 */
function handleSelect(id: string): void {
  const form = batchForm.value; // 取本轮操作的选择和目标。
  clearExportReport(); // 选择范围变动后清除旧的导出失败清单。
  if (form.selectedIdList.has(id)) { // 取消该项的直接勾选。
    form.selectedIdList.delete(id); // 自动包含的子项由派生集合重新计算。
  } else { // 直接选入当前节点。
    form.selectedIdList.add(id); // 父子同选的去重交由影响范围处理。
  }
  if (form.selectedParentId && affectedIds.value.has(form.selectedParentId)) { // 不能移动到所选子树内部。
    form.selectedParentId = ''; // 重新要求用户明确目标。
  }
}

/** 在目录导出存在部分失败时，由用户主动确认下载已成功打包的部分压缩包，无返回值。 */
function handleDownloadPartialZip(): void {
  const result = pendingZipResult.value; // 读取已暂存的导出结果。
  if (!result?.blob) { // 无可下载内容时直接返回。
    return; // 防御空点击。
  }
  downloadZipBlob(result.blob, result.fileName); // 触发浏览器下载已打包部分。
  showMessage(`已导出 ${result.documentCount} 篇文档、${result.imageCount} 张图片（另有 ${result.failureList.length} 项失败）`, 'success'); // 提示实际导出规模。
}

/** 根据 operation 执行移动、回收、合并导出或目录 ZIP 导出，返回完成承诺，异常保留当前选择和错误提示。 */
async function handleAction(operation: DocumentBatchReqParams['operation'] | 'export' | 'export-folder'): Promise<void> {
  if (submitLoading.value || !affectedIds.value.size) { // 避免并发提交和空操作。
    return; // 等待有效选择。
  }
  submitLoading.value = true; // 固定用户可见的选择范围。
  errorMessage.value = ''; // 开始重试前清除旧提示。
  clearExportReport(); // 每次发起新操作前清空上次失败清单。
  try { // 文件读取或目录提交失败时留在当前窗口。
    if (operation === 'export-folder') { // 保留目录层级与相对路径图片的 ZIP 导出。
      exportController?.abort(); // 若存在旧控制器先中止。
      exportController = new AbortController(); // 为本次打包创建独立取消控制器。
      const result = await exportFolderPackage({ // 执行目录结构与图片资源打包。
        documentList: props.documentList, // 传入全部未删除节点维持原顺序。
        selectedIds: affectedIds.value, // 传入已展开后代的完整范围。
        onLoadDocument: props.onLoad, // 按需加载完整文档正文。
        convertHtml: htmlToMarkdown, // 注入浏览器环境下的 HTML 转 Markdown 转换器。
        signal: exportController.signal, // 窗口关闭时可取消在途图片拉取。
      });
      if (result.failureList.length > 0) { // 存在部分或全部失败时留在窗口展示失败清单。
        exportFailureList.value = result.failureList; // 展示逐项失败明细。
        pendingZipResult.value = result.blob ? result : null; // 仍有成功项时保留下载入口。
        if (!result.blob) { // 全部失败时不提供空压缩包下载。
          errorMessage.value = '目录导出失败，请查看下方失败清单后重试'; // 提示检查失败原因。
        }
        return; // 保留弹窗供用户核对失败清单或下载成功部分。
      }
      if (!result.blob) { // 无任何可导出内容。
        errorMessage.value = '当前所选范围没有可导出的目录或文档'; // 提示空结果。
        return; // 不触发下载。
      }
      if (result.warningList.length > 0) { // 存在格式降级时先请用户确认。
        const confirmed = await showConfirm(result.warningList.join('\n') + '\n继续导出目录压缩包吗？'); // 汇总展示一次。
        if (!confirmed) { // 取消时保留选择且不触发下载。
          return; // 退出导出流程。
        }
      }
      downloadZipBlob(result.blob, result.fileName); // 下载完整 ZIP 压缩包。
      showMessage(`已导出 ${result.documentCount} 篇文档、${result.imageCount} 张图片`, 'success'); // 反馈导出统计。
      emit('close'); // 下载发起后关闭弹窗。
      return; // 导出不提交数据库写入。
    }
    if (operation === 'export') { // 一次下载合并文件，避免浏览器拦截多文件下载。
      const sectionList: string[] = []; // 按当前列表顺序收集每篇文档的独立 Markdown 段落。
      const warningSet = new Set<string>(); // 所有文档共用提示集合，相同的降级原因只展示一次。
      for (const item of exportList.value) { // item 为已去重的普通文档。
        const full = await props.onLoad(item.id); // 依次加载，任一失败不生成残缺文件。
        sectionList.push(htmlToMarkdown(full.content, full.title || '无标题文档', warningSet)); // 按各自标题划分并收集格式限制。
      }
      if (warningSet.size && !await showConfirm([...warningSet].join('\n') + '\n继续合并导出吗？')) { // 一次确认整批格式限制。
        return; // 取消保留选择，不触发下载。
      }
      downloadMarkdownFile('批量导出', sectionList.join('\n\n---\n\n')); // 使用标准分隔线合并成单个文件。
      emit('close'); // 触发下载后退出。
      return; // 导出不提交数据库写入。
    }
    const idList = Array.from(affectedIds.value); // 固定预览范围，确认后服务端会再次核对。
    const parentId = operation === 'move' ? batchForm.value.selectedParentId : null; // 仅移动时传入目标。
    const destination = parentId === null ? '根目录' : folderPaths.value.get(parentId); // 显示用户选择的完整路径。
    const action = operation === 'trash' ? '移入回收站' : '移动到「' + destination + '」'; // 明确区分回收和移动。
    const confirmed = await showConfirm(`确定将所选 ${idList.length} 项${action}吗？包含 ${exportList.value.length} 篇文档。`); // 二次确认。
    if (confirmed) { // 取消时保留当前选择。
      await props.onSubmit({ operation, idList, parentId }); // 由工作区检查保存状态并处理实际变更范围。
    }
  } catch (error) { // 失败时不清空选择。
    if (error instanceof Error && error.name === 'AbortError') { // 主动取消不作为异常提示。
      return; // 静默退出。
    }
    errorMessage.value = error instanceof Error ? error.message : '批量操作失败，请重试'; // 在弹窗内提供失败原因。
  } finally { // 包括取消、错误和成功。
    exportController = null; // 释放本次取消控制器。
    submitLoading.value = false; // 允许继续调整选择。
  }
}

/** 无参挂载回调，打开原生模态层并在指定默认节点时预选，无返回值。 */
onMounted(() => {
  if (props.defaultSelectedId && props.documentList.some((item) => item.id === props.defaultSelectedId)) { // 仅预选当前存在的有效节点。
    batchForm.value.selectedIdList.add(props.defaultSelectedId); // 自动勾选默认导出目录。
  }
  dialogRef.value?.showModal(); // 限制焦点在本次操作范围。
});

/** 无参卸载回调，中止在途导出请求并释放焦点圈定，无返回值。 */
onBeforeUnmount(() => {
  exportController?.abort(); // 卸载时取消尚未结束的图片拉取。
  exportController = null; // 释放控制器引用。
  clearExportReport(); // 释放暂存压缩包和失败列表。
  dialogRef.value?.close(); // 恢复进入前的按钮焦点。
});
</script>

<template>
  <!-- 原生弹窗阻止提交期间误操作其他文档。 -->
  <dialog
    ref="dialogRef"
    class="app-dialog batch-dialog"
    aria-labelledby="batch-title"
    @cancel.prevent="!submitLoading && emit('close')"
  >
    <h2 id="batch-title">批量管理</h2>
    <!-- 直接列出完整影响范围，继承自父目录的勾选不可单独取消。 -->
    <p class="lark-modal-desc">选择文件夹会包含所有子项。已选 {{ affectedIds.size }} 项，含 {{ exportList.length }} 篇文档。</p>
    <div class="batch-list">
      <label v-for="item in documentList" :key="item.id">
        <!-- 范围内父节点勾选时子项自动包含。 -->
        <input
          type="checkbox"
          :checked="affectedIds.has(item.id)"
          :disabled="submitLoading || !!(item.parentId && affectedIds.has(item.parentId))"
          @change="handleSelect(item.id)"
        />
        <span>{{ item.isFolder ? '📁' : item.icon }} {{ item.title || '无标题文档' }}</span>
        <small>{{ item.parentId ? folderPaths.get(item.parentId) : '根目录' }}</small>
      </label>
    </div>
    <!-- 移动目标不能是已选节点或其子目录。 -->
    <select
      v-model="batchForm.selectedParentId"
      class="app-dialog-input"
      aria-label="移动目标目录"
      :disabled="submitLoading"
    >
      <option disabled value="">选择移动目标</option>
      <option :value="null">根目录</option>
      <option
        v-for="[id, path] in folderPaths"
        :key="id"
        :value="id"
        :disabled="affectedIds.has(id)"
      >
        {{ path }}
      </option>
    </select>
    <!-- 写入和导出失败均提供重试机会。 -->
    <p v-if="errorMessage" role="alert">{{ errorMessage }}</p>
    <!-- 目录导出出现文档或图片失败时展示明细清单，不静默忽略缺失项。 -->
    <div v-if="exportFailureList.length" class="batch-failure-box" role="status" aria-live="polite">
      <div class="batch-failure-header">
        <strong>导出失败清单（{{ exportFailureList.length }} 项）</strong>
        <ActionButton
          v-if="pendingZipResult?.blob"
          type="button"
          :disabled="submitLoading"
          @click="handleDownloadPartialZip"
        >
          下载已成功部分（{{ pendingZipResult.documentCount }} 篇）
        </ActionButton>
      </div>
      <ul class="batch-failure-list">
        <li v-for="(failure, index) in exportFailureList" :key="`${failure.kind}-${failure.path}-${index}`">
          <span class="batch-failure-kind">{{ failure.kind === 'image' ? '图片' : '文档' }}</span>
          <span class="batch-failure-path">{{ failure.path }}</span>
          <span v-if="failure.resource" class="batch-failure-resource">（{{ failure.resource }}）</span>
          <span class="batch-failure-reason">：{{ failure.reason }}</span>
        </li>
      </ul>
    </div>
    <div class="app-dialog-actions">
      <ActionButton :disabled="submitLoading" @click="emit('close')">取消</ActionButton>
      <!-- 合并为单个 Markdown 文件，避免浏览器阻止多次下载。 -->
      <ActionButton
        :disabled="submitLoading || !exportList.length"
        @click="handleAction('export')"
      >
        合并导出 MD
      </ActionButton>
      <!-- 保留目录层级和本库图片相对路径，导出为标准 ZIP 压缩包。 -->
      <ActionButton
        :disabled="submitLoading || !affectedIds.size"
        @click="handleAction('export-folder')"
      >
        导出目录 (ZIP)
      </ActionButton>
      <!-- 仅执行可恢复的软删除。 -->
      <ActionButton
        class="is-danger"
        :disabled="submitLoading || !affectedIds.size"
        @click="handleAction('trash')"
      >
        移入回收站
      </ActionButton>
      <!-- 必须显式选择移动目标。 -->
      <ActionButton
        class="is-primary"
        :disabled="submitLoading || !affectedIds.size || batchForm.selectedParentId === ''"
        @click="handleAction('move')"
      >
        移动
      </ActionButton>
    </div>
  </dialog>
</template>

<style scoped>
.batch-dialog { /* 为完整路径和操作按钮提供横向空间。 */
  width: min(600px, calc(100vw - 32px)); /* 窄屏沿用统一安全边距。 */
}

.batch-dialog h2 { /* 保持与其他文档窗口一致的标题层级。 */
  font-size: 18px; /* 主标题字号。 */
}

.batch-list { /* 固定选择区的最大高度，保留目标及操作按钮。 */
  max-height: 42vh; /* 根据窗口高度适配。 */
  overflow-y: auto; /* 长目录通过滚动查看。 */
  margin-bottom: 14px; /* 与移动目标分隔。 */
}

.batch-list label { /* 每行显示勾选框、名称和所属目录。 */
  display: grid; /* 各行按相同列宽对齐。 */
  grid-template-columns: auto minmax(0, 2fr) minmax(0, 1fr); /* 为文档标题保留更多空间。 */
  gap: 10px; /* 分隔列内容。 */
  padding: 8px; /* 整行可点击。 */
  font-size: 14px; /* 统一正文大小。 */
  overflow-wrap: anywhere; /* 防止长文件名撑破布局。 */
  cursor: pointer; /* 点击行可切换选择。 */
}

.batch-list label:focus-within { /* 让键盘用户识别当前操作目标。 */
  background: var(--bg-active); /* 复用主题选中色。 */
}

.batch-list label:hover { /* 鼠标指向反馈。 */
  background: var(--bg-hover); /* 跟随明暗主题。 */
}

.batch-list small { /* 所属目录作为辅助信息。 */
  color: var(--text-secondary); /* 降低路径视觉层级。 */
}

.batch-failure-box { /* 目录导出失败清单容器，与选择区清晰分隔。 */
  margin-top: 12px; /* 与上方选择器保持间距。 */
  padding: 10px 12px; /* 内部留白。 */
  border: 1px solid var(--border-color); /* 使用主题边框色。 */
  border-radius: var(--action-radius); /* 复用统一圆角。 */
  background: var(--bg-code); /* 使用浅层背景区分告警区域。 */
}

.batch-failure-header { /* 失败清单标题与部分下载按钮同行对齐。 */
  display: flex; /* 横向排布标题与操作按钮。 */
  align-items: center; /* 垂直居中对齐。 */
  justify-content: space-between; /* 两端分散排布。 */
  gap: 8px; /* 窄屏保留最小间距。 */
  margin-bottom: 8px; /* 与明细列表分隔。 */
  font-size: 13px; /* 与弹窗辅助标题一致。 */
  color: var(--danger-color); /* 使用主题警示色突出失败提示。 */
}

.batch-failure-list { /* 可滚动的失败明细列表，避免遮挡底部操作栏。 */
  margin: 0; /* 清除默认外边距。 */
  padding-left: 18px; /* 保留列表缩进。 */
  max-height: 120px; /* 限制最大高度防止撑破弹窗。 */
  overflow-y: auto; /* 条目过多时内部滚动。 */
  font-size: 12px; /* 紧凑展示多条失败记录。 */
  line-height: 1.5; /* 保持可读行高。 */
  color: var(--text-primary); /* 使用主题主文字色。 */
}

.batch-failure-kind { /* 失败对象类型标签（文档/图片）。 */
  font-weight: 600; /* 加粗区分对象类别。 */
  margin-right: 4px; /* 与路径保留间隔。 */
  color: var(--danger-color); /* 使用主题警示色。 */
}

.batch-failure-path { /* 失败文档相对路径。 */
  overflow-wrap: anywhere; /* 长路径允许折行避免横向溢出。 */
}

.batch-failure-resource { /* 失败图片资源路径。 */
  color: var(--text-secondary); /* 次要文字色展示资源地址。 */
  overflow-wrap: anywhere; /* 避免长文件名撑宽容器。 */
}

.batch-failure-reason { /* 具体错误原因说明。 */
  color: var(--text-secondary); /* 次要文字色展示原因。 */
}
</style>
