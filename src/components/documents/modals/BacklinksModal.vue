<script setup lang="ts">
/** 反向链接弹窗按需挂载，关闭即释放自动更新和在途请求。 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'; // 生命周期和焦点属于实际界面。
import ActionButton from '@/components/common/ActionButton.vue'; // 复用公共按钮和焦点样式。
import { useBacklinks } from '@/features/documents/useBacklinks'; // 分页和业务状态由控制器维护。

const props = defineProps<{
  docId: string; // 当前目标文档稳定 ID。
  title: string; // 目标标题，仅用于展示。
  revision: string; // 工作区保存、增删或恢复后的目录修订摘要。
  returnFocus?: HTMLElement | null; // 调用方仍存在的按钮，关闭后恢复焦点。
}>();
const emit = defineEmits<{
  (event: 'close'): void; // 用户关闭或按 Esc 后卸载弹窗。
  (event: 'open-document', id: string): void; // 工作区负责打开来源文档。
}>();
const state = useBacklinks(); // 本弹窗独享请求序号、分页和加载状态。
const { sourceList, sourceLoading, hasMore, errorMessage } = state; // 只展示公开状态，不直接修改。
const dialogRef = ref<HTMLDialogElement | null>(null); // 原生弹窗提供 Tab 圈定和背景隔离。
let refreshTimer: ReturnType<typeof setTimeout> | undefined; // 连续修订合并 250 毫秒，避免每次输入都请求。

/** 无参关闭操作，实际状态回收由组件卸载统一完成。 */
function handleClose(): void {
  emit('close');
}

/** 无参手动刷新，失败时保留原结果和重试入口。 */
function handleRefresh(): void {
  void state.refresh();
}

/** 无参加载下一页，后续自动刷新保留已展开页数。 */
function handleLoadMore(): void {
  void state.refresh(true);
}

/** id 为来源文档，交给工作区既有入口协调当前保存与切换。 */
function handleOpenDocument(id: string): void {
  emit('open-document', id);
}

watch(() => [props.docId, props.revision] as const, ([id]) => {
  state.setTarget(id); // 目标变化立即隔离旧响应，不能等到防抖结束。
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(handleRefresh, 250); // 仅延迟重新查询，不延迟清空旧目标。
}, { immediate: true });

onMounted(() => {
  dialogRef.value?.showModal(); // 异步组件首次挂载后进入原生模态顶层并获得焦点。
  state.start(); // 仅打开时每 5 秒及窗口重新激活时检查其他窗口修改。
});

onBeforeUnmount(() => {
  clearTimeout(refreshTimer); // 防止卸载后防抖回调重新请求。
  state.dispose(); // 取消在途请求并释放轮询、监听。
  dialogRef.value?.close();
  if (props.returnFocus?.isConnected) {
    props.returnFocus.focus(); // 恢复到更多操作按钮，不聚焦已经移除的菜单项。
  }
});
</script>

<template>
  <dialog ref="dialogRef" class="backlinks-dialog" aria-labelledby="backlinks-title" @cancel.prevent="handleClose">
    <header>
      <h2 id="backlinks-title">引用「{{ title }}」的文档</h2>
      <ActionButton type="button" @click="handleClose">关闭</ActionButton>
    </header>
    <p>显示其他文档已保存正文中的引用，含章节引用；每 5 秒自动更新。</p>
    <ActionButton type="button" :disabled="sourceLoading" @click="handleRefresh">{{ sourceLoading ? '读取中…' : '刷新' }}</ActionButton>
    <p v-if="errorMessage" role="alert" class="backlinks-error">{{ errorMessage }}</p>
    <p v-else-if="!sourceLoading && !sourceList.length">暂无其他文档引用此文档。</p>
    <ul class="backlinks-list" :aria-busy="sourceLoading" aria-label="引用来源">
      <li v-for="source in sourceList" :key="source.id">
        <ActionButton type="button" @click="handleOpenDocument(source.id)">{{ source.icon }} {{ source.title }}</ActionButton>
        <span>{{ source.referenceCount }} 处引用</span>
        <p v-for="(context, index) in source.contexts" :key="index">{{ context || '引用处暂无文字上下文' }}</p>
      </li>
    </ul>
    <ActionButton v-if="hasMore" type="button" :disabled="sourceLoading" @click="handleLoadMore">加载更多</ActionButton>
  </dialog>
</template>
