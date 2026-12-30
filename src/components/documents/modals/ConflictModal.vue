<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'; // 引入生命周期与响应式引用工具。
import ActionButton from '@/components/common/ActionButton.vue'; // 引入统一操作按钮组件。
import type { DocItem } from '@/types/document'; // 引入文档实体类型。
import { extractPlainTextPreview } from '@/features/documents/draftStorage'; // 引入纯文本摘要提取工具。
import { isImeKey } from '@/utils/ui/keyboard'; // 引入输入法组合键识别工具。

/** 冲突正文预览最大字符数。 */
const CONFLICT_PREVIEW_MAX_LENGTH = 220; // 与原界面预览摘要长度保持一致。

/**
 * 多窗口编辑冲突弹窗入参。
 */
interface ConflictModalProps {
  /** 当前窗口待保存的本地文档版本。 */
  localDoc: DocItem; // 展示当前窗口的标题与正文摘要。
  /** 服务端返回的最新文档版本。 */
  serverDoc: DocItem; // 展示服务端的标题、更新时间与正文摘要。
}

/**
 * 多窗口编辑冲突弹窗事件定义。
 */
interface ConflictModalEmits {
  /** 稍后处理并关闭弹窗事件。 */
  (event: 'close'): void; // 暂不解决冲突，关闭弹窗。
  /** 采用服务端版本事件。 */
  (event: 'use-server'): void; // 放弃本地修改并采用服务端版本。
  /** 另存为独立副本事件。 */
  (event: 'save-as-copy'): void; // 将本地修改另存为新文档副本。
  /** 确认覆盖服务端事件。 */
  (event: 'force-overwrite'): void; // 以本地内容强制覆盖服务端版本。
}

// 接收父级传入的双版本文档数据。
defineProps<ConflictModalProps>(); // 声明只读属性契约。

// 声明组件向外派发的冲突决策事件。
const emit = defineEmits<ConflictModalEmits>(); // 声明关闭与三种冲突处理事件。

// 弹窗主体容器引用，用于首次打开时承接键盘焦点。
const dialogCardRef = ref<HTMLElement | null>(null); // 绑定弹窗卡片节点。

/**
 * 将时间戳格式化为 24 小时制中文日期时间字符串。
 * @param timestamp 毫秒级时间戳。
 * @returns 可读的本地日期时间文本。
 */
function formatConflictTime(timestamp: number): string {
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
    event.stopPropagation(); // 避免影响外层键盘事件。
    emit('close'); // 通知父级关闭冲突弹窗。
  }
}

/**
 * 处理关闭弹窗操作。
 */
function handleClose(): void {
  emit('close'); // 派发关闭事件。
}

/**
 * 处理采用服务端版本按钮点击事件。
 */
function handleUseServer(): void {
  emit('use-server'); // 派发采用服务端版本事件。
}

/**
 * 处理另存为副本按钮点击事件。
 */
function handleSaveAsCopy(): void {
  emit('save-as-copy'); // 派发另存为副本事件。
}

/**
 * 处理确认覆盖服务端按钮点击事件。
 */
function handleForceOverwrite(): void {
  emit('force-overwrite'); // 派发强制覆盖事件。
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
      aria-label="多窗口编辑冲突处理"
      tabindex="-1"
    >
      <div class="lark-modal-header">
        <h3>检测到多窗口编辑冲突</h3>
        <ActionButton
          type="button"
          @click="handleClose"
        >
          稍后处理
        </ActionButton>
      </div>
      <p class="lark-modal-desc">
        该文档已在其他标签页或窗口更新，本次保存已暂停以防覆盖他人修改。请对比下方两个版本后选择处理方式：
      </p>
      <div class="conflict-compare-grid">
        <div class="draft-candidate-item">
          <div class="draft-candidate-head">
            <span class="draft-candidate-title">当前窗口版本</span>
            <span class="draft-candidate-time">{{ localDoc.title || '无标题文档' }}</span>
          </div>
          <div class="draft-candidate-preview">
            {{ extractPlainTextPreview(localDoc.content, CONFLICT_PREVIEW_MAX_LENGTH) }}
          </div>
        </div>
        <div class="draft-candidate-item">
          <div class="draft-candidate-head">
            <span class="draft-candidate-title">服务端最新版本</span>
            <span class="draft-candidate-time">
              {{ serverDoc.title || '无标题文档' }} · {{ formatConflictTime(serverDoc.updatedAt) }}
            </span>
          </div>
          <div class="draft-candidate-preview">
            {{ extractPlainTextPreview(serverDoc.content, CONFLICT_PREVIEW_MAX_LENGTH) }}
          </div>
        </div>
      </div>
      <div
        class="draft-candidate-actions"
        style="margin-top: 14px"
      >
        <ActionButton
          type="button"
          @click="handleUseServer"
        >
          采用服务端版本
        </ActionButton>
        <ActionButton
          type="button"
          class="is-primary"
          @click="handleSaveAsCopy"
        >
          另存为副本
        </ActionButton>
        <ActionButton
          type="button"
          class="is-danger"
          @click="handleForceOverwrite"
        >
          确认覆盖服务端
        </ActionButton>
      </div>
    </div>
  </div>
</template>
