<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'; // 引入生命周期与响应式引用工具。
import ActionButton from '@/components/common/ActionButton.vue'; // 引入统一操作按钮组件。
import type { DraftRecoveryCandidate } from '@/features/documents/draftStorage'; // 引入草稿恢复候选类型。
import { isImeKey } from '@/utils/ui/keyboard'; // 引入输入法组合键识别工具。

/**
 * 本地草稿恢复弹窗入参。
 */
interface DraftRecoveryModalProps {
  /** 待用户确认的本地未提交草稿候选列表。 */
  candidateList: DraftRecoveryCandidate[]; // 展示草稿预览与服务端版本对比提示。
}

/**
 * 本地草稿恢复弹窗事件定义。
 */
interface DraftRecoveryModalEmits {
  /** 稍后处理并关闭弹窗事件。 */
  (event: 'close'): void; // 保留候选列表并关闭弹窗。
  /** 查看服务端版本事件。 */
  (event: 'view-server', docId: string): void; // 切换到指定文档查看服务端正文。
  /** 恢复指定草稿事件。 */
  (event: 'restore', candidate: DraftRecoveryCandidate): void; // 将本地草稿应用到编辑器。
  /** 将指定草稿另存为独立副本事件（DOC-18）。 */
  (event: 'save-as-copy', candidate: DraftRecoveryCandidate): void; // 保留原服务端文档并把草稿保存为新副本。
  /** 丢弃指定草稿事件。 */
  (event: 'discard', docId: string): void; // 移除本地草稿并保留服务端版本。
}

// 接收父级传入的草稿候选列表。
defineProps<DraftRecoveryModalProps>(); // 声明只读属性契约。

// 声明组件向外派发的草稿决策事件。
const emit = defineEmits<DraftRecoveryModalEmits>(); // 声明关闭、查看、恢复与丢弃事件。

// 弹窗主体容器引用，用于首次打开时承接键盘焦点。
const dialogCardRef = ref<HTMLElement | null>(null); // 绑定弹窗卡片节点。

/**
 * 将时间戳格式化为 24 小时制中文日期时间字符串。
 * @param timestamp 毫秒级时间戳。
 * @returns 可读的本地日期时间文本。
 */
function formatDraftTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString('zh-CN', { hour12: false }); // 统一采用 24 小时制本地时间格式。
}

/**
 * 处理键盘按下事件，按下 Escape 且未处于输入法选词时关闭弹窗。
 * @param event 浏览器键盘事件对象。
 */
function handleWindowKeydown(event: KeyboardEvent): void {
  if (isImeKey(event)) { // 输入法选词期间不拦截退出键。
    return; // 交还给输入法处理。
  }
  if (event.key === 'Escape') { // 按下 Escape 时关闭弹窗。
    event.stopPropagation(); // 避免触发外层键盘快捷键。
    emit('close'); // 通知父级关闭草稿弹窗。
  }
}

/**
 * 处理关闭弹窗事件。
 */
function handleClose(): void {
  emit('close'); // 派发关闭事件。
}

/**
 * 处理点击查看服务端版本按钮事件。
 * @param docId 目标文档编号。
 */
function handleViewServer(docId: string): void {
  emit('view-server', docId); // 通知父级切换到目标文档并关闭弹窗。
}

/**
 * 处理点击恢复草稿按钮事件。
 * @param candidate 待恢复的草稿候选条目。
 */
function handleRestore(candidate: DraftRecoveryCandidate): void {
  emit('restore', candidate); // 通知父级执行草稿恢复。
}

/**
 * 处理点击将草稿另存为副本按钮事件（DOC-18）。
 * @param candidate 待另存为副本的草稿候选条目。
 */
function handleSaveAsCopy(candidate: DraftRecoveryCandidate): void {
  emit('save-as-copy', candidate); // 通知父级创建独立草稿副本。
}

/**
 * 处理点击丢弃草稿按钮事件。
 * @param docId 目标文档编号。
 */
function handleDiscard(docId: string): void {
  emit('discard', docId); // 通知父级清除本地草稿。
}

// 挂载后注册全局 Escape 监听并将焦点移入弹窗。
onMounted(() => {
  window.addEventListener('keydown', handleWindowKeydown); // 监听键盘关闭操作。
  dialogCardRef.value?.focus(); // 将焦点移入对话框便于键盘操作。
});

// 卸载前移除键盘监听防止内存泄漏。
onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleWindowKeydown); // 清理键盘事件监听。
});
</script>

<template>
  <div
    class="lark-modal-backdrop"
    @click.self="handleClose"
  >
    <div
      ref="dialogCardRef"
      class="lark-modal-card"
      role="dialog"
      aria-modal="true"
      aria-label="恢复未提交的本地草稿"
      tabindex="-1"
    >
      <div class="lark-modal-header">
        <h3>发现未提交的本地草稿（{{ candidateList.length }} 篇）</h3>
        <ActionButton
          type="button"
          @click="handleClose"
        >
          稍后处理
        </ActionButton>
      </div>
      <p class="lark-modal-desc">
        以下文档在上次关闭、刷新或断网前存在尚未同步到 SQLite 的修改。请选择预览后恢复或丢弃，系统不会静默覆盖服务端数据。
      </p>
      <div class="draft-candidate-list">
        <div
          v-for="item in candidateList"
          :key="item.docId"
          class="draft-candidate-item"
        >
          <div class="draft-candidate-head">
            <span class="draft-candidate-title">{{ item.doc.icon || '📄' }} {{ item.previewTitle }}</span>
            <span class="draft-candidate-time">草稿时间：{{ formatDraftTime(item.draft.savedAt) }}</span>
          </div>
          <div
            v-if="item.hasNewerServerVersion"
            class="draft-newer-warning"
          >
            注意：服务端已存在更新版本（{{ formatDraftTime(item.doc.updatedAt) }}），恢复草稿将替换当前编辑器中的内容。
          </div>
          <div class="draft-candidate-preview">{{ item.previewSnippet }}</div>
          <div class="draft-candidate-actions">
            <ActionButton
              type="button"
              @click="handleViewServer(item.docId)"
            >
              查看服务端版本
            </ActionButton>
            <ActionButton
              type="button"
              class="is-primary"
              @click="handleRestore(item)"
            >
              恢复此草稿
            </ActionButton>
            <ActionButton
              type="button"
              @click="handleSaveAsCopy(item)"
            >
              另存为副本
            </ActionButton>
            <ActionButton
              type="button"
              class="is-danger"
              @click="handleDiscard(item.docId)"
            >
              丢弃草稿
            </ActionButton>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
