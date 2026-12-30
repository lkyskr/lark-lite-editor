<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'; // 管理模态窗口生命周期、候选项和提交状态。
import { createDocumentApi } from '../../../api/documentApi'; // 沿用新建文档与初始版本的原子写入。
import type { DocItem } from '../../../types/document'; // 复用文档元数据和完整正文契约。
import { MEETING_NOTES_TEMPLATE, TEMPLATE_PREFIX, WEEKLY_REPORT_TEMPLATE } from '../../../features/documents/templates'; // 共用正文和识别标记。
import ActionButton from '../../common/ActionButton.vue'; // 复用按钮焦点和禁用样式。

/** 模板窗口只读访问工作区文档，通过事件交回已创建的独立副本。 */
const props = defineProps<{
  source: DocItem; // 当前已加载正文的文档，保存模板时复制其内容。
  documentList: DocItem[]; // 未删除的目录节点，尚未打开的正文可能为空。
  onLoad: (id: string) => Promise<DocItem>; // 按文档编号获取完整模板，加载失败时拒绝。
}>();

/** 关闭窗口或登记新文档，事件均无返回值。 */
const emit = defineEmits<{
  (event: 'close'): void; // 请求卸载模板窗口。
  (event: 'created', document: DocItem, open: boolean): void; // document 为新记录，open 决定是否打开副本。
}>();

const dialogRef = ref<HTMLDialogElement | null>(null); // 仅本次打开期间持有原生窗口，负责焦点圈定。
const submitLoading = ref(false); // 从获取模板正文到完成创建期间阻止重复操作。
const errorMessage = ref(''); // 保存当前操作的可重试错误，避免顶部消息被模态层遮挡。
const templateName = ref(getDocumentTitle(props.source.title)); // 预填原始标题，避免重复添加开头的模板标记。

/** 从 title 开头移除模板标记，返回普通文档名称，保留标题中间的同名文字，不修改原文档。 */
function getDocumentTitle(title: string): string {
  let name = title.trim(); // 先清除标题首尾空白。
  while (name.startsWith(TEMPLATE_PREFIX)) { // 防止连续前缀让新文档再次进入模板库。
    name = name.slice(TEMPLATE_PREFIX.length).trimStart(); // 每轮去掉一个标记和紧邻的空白。
  }
  return name; // 由调用方区分空标题和有效名称。
}

/** 无参返回当前库中带模板前缀的文档列表，只读标题，不批量加载正文。 */
const customList = computed(() => {
  /** item 是目录节点，返回该节点是否为未删除的自定义模板，无副作用。 */
  return props.documentList.filter((item) => {
    return !item.isFolder && !item.deletedAt && item.title.startsWith(TEMPLATE_PREFIX); // 目录与回收站不参与选取。
  });
});

/** 无参挂载回调，通过原生模态层隔离背景并聚焦首个操作，无返回值。 */
onMounted(() => {
  dialogRef.value?.showModal(); // 等待组件挂载后再进入浏览器顶层。
});

/** 无参卸载回调，释放模态层并恢复打开前的焦点，无返回值。 */
onBeforeUnmount(() => {
  dialogRef.value?.close(); // 页面切换或操作完成时移除焦点限制。
});

/** 无参处理取消，提交中保留窗口等待写入结果，无返回值。 */
function handleClose(): void {
  if (!submitLoading.value) { // 避免写入完成前丢失返回记录。
    emit('close'); // 关闭后由工作区恢复入口焦点。
  }
}

/** 保存当前文档快照或从模板创建，source 为自定义文档或预置内容，省略时保存；失败保留窗口并展示原因。 */
async function handleCreate(source?: DocItem | Pick<DocItem, 'title' | 'content' | 'icon'>): Promise<void> {
  if (submitLoading.value) { // 防止双击创建两个副本。
    return; // 等待当前提交。
  }
  submitLoading.value = true; // 锁定提交入口。
  errorMessage.value = ''; // 清除上次尝试的错误。
  try { // 获取正文失败时禁止用目录占位内容创建空文档。
    const snapshot = source && 'id' in source ? await props.onLoad(source.id) : source ?? props.source; // 自定义模板按需加载。
    const title = source // 根据操作区分普通文档与自定义模板。
      ? getDocumentTitle(snapshot.title) // 实例化后移除开头的模板标记。
      : TEMPLATE_PREFIX + getDocumentTitle(templateName.value); // 保存时确保只加一个前缀。
    const created = await createDocumentApi({ // 单次写入独立文档，永不更新模板源记录。
      title: title || '无标题文档', // 未命名的模板副本使用默认标题。
      icon: snapshot.icon, // 保留模板图标。
      content: snapshot.content, // 复制 HTML 字符串，不共享编辑器实例或撤销栈。
      parentId: props.source.parentId, // 将新记录放在当前文档所在目录。
      isFolder: false, // 只创建文档。
    });
    emit('created', created, Boolean(source)); // 模板保存后留在原文档，实例化时打开新文档。
  } catch (error) { // 保留模板和输入内容供重试。
    errorMessage.value = error instanceof Error ? error.message : '创建失败，请重试'; // 展示已有请求层错误。
  } finally { // 成功与失败均解除本次操作锁。
    submitLoading.value = false; // 允许下次提交。
  }
}

const builtInList = [ // 内置模板只持有不可变的标题、图标和 HTML 正文。
  { title: '会议纪要', icon: '📝', content: MEETING_NOTES_TEMPLATE }, // 会议标题、笔记图标及议题和待办正文。
  { title: '工作周报', icon: '📅', content: WEEKLY_REPORT_TEMPLATE }, // 周报标题、日历图标及进度和计划正文。
];
</script>

<template>
  <!-- 原生弹窗处理焦点循环，Escape 与取消按钮共用提交保护。 -->
  <dialog
    ref="dialogRef"
    class="app-dialog template-library"
    aria-labelledby="template-heading"
    @cancel.prevent="handleClose"
  >
    <!-- 标题和说明明确新建位置与副本行为。 -->
    <h2 id="template-heading">从模板新建</h2>
    <p class="lark-modal-desc">选择模板，在当前目录创建一篇独立文档。</p>
    <!-- 预置模板和自定义模板共用创建入口。 -->
    <div class="template-list">
      <ActionButton
        v-for="item in builtInList"
        :key="item.title"
        :disabled="submitLoading"
        @click="handleCreate(item)"
      >
        <!-- 内置条目使用固定名称和图标。 -->
        {{ item.icon }} {{ item.title }}
      </ActionButton>
      <ActionButton
        v-for="item in customList"
        :key="item.id"
        :disabled="submitLoading"
        @click="handleCreate(item)"
      >
        <!-- 使用原始标题区分自定义模板与内置条目。 -->
        {{ item.icon }} {{ item.title }}
      </ActionButton>
    </div>
    <!-- 自定义模板沿用文档的备份、图片保护与历史。 -->
    <label for="template-name">保存当前文档为模板</label>
    <input
      id="template-name"
      v-model="templateName"
      class="app-dialog-input"
      :disabled="submitLoading"
      placeholder="输入模板名称"
    />
    <p class="lark-modal-desc">模板保存在当前目录。移除标题开头的「{{ TEMPLATE_PREFIX }}」即可将它移出模板库。</p>
    <!-- 失败时保留窗口，由读屏即时播报错误。 -->
    <p v-if="errorMessage" role="alert">{{ errorMessage }}</p>
    <div class="app-dialog-actions">
      <!-- 关闭不修改当前文档。 -->
      <ActionButton :disabled="submitLoading" @click="handleClose">取消</ActionButton>
      <!-- 未输入有效名称时禁止保存。 -->
      <ActionButton
        class="is-primary"
        :disabled="submitLoading || !getDocumentTitle(templateName)"
        @click="handleCreate()"
      >
        保存模板
      </ActionButton>
    </div>
  </dialog>
</template>

<style scoped>
.template-library h2 { /* 避免默认大标题挤占小屏空间。 */
  font-size: 18px; /* 与文档弹窗的主标题层级对齐。 */
}

.template-list { /* 将长列表滚动限制在选择区域内。 */
  display: grid; /* 每行一项，便于显示较长名称。 */
  gap: 6px; /* 相邻操作留出点击间隙。 */
  max-height: 32vh; /* 为下方保存表单保留空间。 */
  overflow-y: auto; /* 超过可用高度后允许键盘和鼠标滚动。 */
  padding: 6px; /* 保留键盘焦点环。 */
  margin-bottom: 14px; /* 分隔新建和保存操作。 */
}

.template-list button { /* 长标题完整换行，避免横向撑开弹窗。 */
  white-space: normal; /* 覆盖紧凑操作按钮默认的单行文字。 */
  overflow-wrap: anywhere; /* 允许无空格长名称换行。 */
  height: auto; /* 按内容高度显示多行标题。 */
  min-height: 36px; /* 保留最小操作高度。 */
  justify-content: flex-start; /* 让模板图标和名称左对齐。 */
}

.template-library label { /* 单独标识保存当前文档的入口。 */
  display: block; /* 标签占据独立行。 */
  margin-bottom: 8px; /* 与输入框保持间距。 */
  font-weight: 600; /* 提示下方为另一组操作。 */
}
</style>
