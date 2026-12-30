<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'; // 按当前窗口生命周期管理选择范围。
import type { DocItem } from '../../types/document'; // 目录节点和完整导出文档。
import type { DocumentBatchReqParams } from '../../features/documents/types'; // 复用批量移动和回收契约。
import { getFolderOptions } from '../../features/documents/folderOptions'; // 复用完整目录路径。
import { downloadMarkdownFile, htmlToMarkdown } from '../../features/editor/markdown'; // 复用现有转换和文件下载。
import { showConfirm } from '../../utils/ui/dialog'; // 真实写入前确认影响范围。
import ActionButton from '../common/ActionButton.vue'; // 沿用统一键盘和禁用行为。

/** 工作区提供目录、完整文档读取及协调保存队列的提交入口。 */
const props = defineProps<{
  documentList: DocItem[]; // 当前未删除的文档和目录，不直接修改。
  onLoad: (id: string) => Promise<DocItem>; // 按编号读取完整文档，失败时拒绝导出。
  onSubmit: (params: DocumentBatchReqParams) => Promise<void>; // 事务成功后由工作区关闭，失败抛出供重试。
}>();

/** 用户退出操作时通知父组件卸载。 */
const emit = defineEmits<{
  (event: 'close'): void; // 关闭不提交，事件无返回值。
}>();

const dialogRef = ref<HTMLDialogElement | null>(null); // 当前模态窗口，提供焦点圈定和键盘关闭。
const submitLoading = ref(false); // 在确认、写入或合并导出时锁定本次范围。
const errorMessage = ref(''); // 操作失败时保留选择并显示具体原因。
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

/** 切换用户直接勾选的 id，保留此前独立选择的子项，移动目标失效时重置，无返回值。 */
function handleSelect(id: string): void {
  const form = batchForm.value; // 取本轮操作的选择和目标。
  if (form.selectedIdList.has(id)) { // 取消该项的直接勾选。
    form.selectedIdList.delete(id); // 自动包含的子项由派生集合重新计算。
  } else { // 直接选入当前节点。
    form.selectedIdList.add(id); // 父子同选的去重交由影响范围处理。
  }
  if (form.selectedParentId && affectedIds.value.has(form.selectedParentId)) { // 不能移动到所选子树内部。
    form.selectedParentId = ''; // 重新要求用户明确目标。
  }
}

/** 根据 operation 执行移动、回收或合并导出，返回完成承诺，异常保留当前选择和错误提示。 */
async function handleAction(operation: DocumentBatchReqParams['operation'] | 'export'): Promise<void> {
  if (submitLoading.value || !affectedIds.value.size) { // 避免并发提交和空操作。
    return; // 等待有效选择。
  }
  submitLoading.value = true; // 固定用户可见的选择范围。
  errorMessage.value = ''; // 开始重试前清除旧提示。
  try { // 文件读取或目录提交失败时留在当前窗口。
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
    errorMessage.value = error instanceof Error ? error.message : '批量操作失败，请重试'; // 在弹窗内提供失败原因。
  } finally { // 包括取消、错误和成功。
    submitLoading.value = false; // 允许继续调整选择。
  }
}

/** 无参挂载回调，打开原生模态层，无返回值。 */
onMounted(() => {
  dialogRef.value?.showModal(); // 限制焦点在本次操作范围。
});

/** 无参卸载回调，释放焦点圈定，无返回值。 */
onBeforeUnmount(() => {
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
    <div class="app-dialog-actions">
      <ActionButton :disabled="submitLoading" @click="emit('close')">取消</ActionButton>
      <!-- 合并为单个 Markdown 文件，避免浏览器阻止多次下载。 -->
      <ActionButton
        :disabled="submitLoading || !exportList.length"
        @click="handleAction('export')"
      >
        合并导出 MD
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
</style>
