<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'; // 引入生命周期与响应式引用工具。
import ActionButton from '@/components/common/ActionButton.vue'; // 引入统一操作按钮组件。
import type { BackupInspectItem } from '@/api/documentApi'; // 引入备份校验条目类型。
import { isImeKey } from '@/utils/ui/keyboard'; // 引入输入法组合键识别工具。

/**
 * 本地数据库备份与恢复弹窗入参。
 */
interface BackupModalProps {
  /** 本地备份校验条目列表。 */
  backupList: BackupInspectItem[]; // 展示可恢复的副本及校验结果。
  /** 定时备份状态说明文案。 */
  scheduleStatus: string; // 展示定时周期、目录及最近执行结果。
  /** 是否正在执行备份、恢复或清理。 */
  backupBusy: boolean; // 执行期间禁用操作按钮防止并发。
}

/**
 * 本地数据库备份与恢复弹窗事件定义。
 */
interface BackupModalEmits {
  /** 关闭弹窗事件。 */
  (event: 'close'): void; // 通知父级卸载备份弹窗。
  /** 创建完整备份事件。 */
  (event: 'create'): void; // 通知父级执行一键热备份。
  /** 恢复指定备份事件。 */
  (event: 'restore', backupId: string): void; // 携带备份编号通知父级校验并恢复。
  /** 预览并清理未引用图片事件。 */
  (event: 'cleanup-images'): void; // 通知父级触发图库清理流程。
}

// 接收父级传入的备份列表、定时状态与忙碌标记。
defineProps<BackupModalProps>(); // 声明只读属性契约。

// 声明组件向外派发的业务事件。
const emit = defineEmits<BackupModalEmits>(); // 声明关闭、备份、恢复与清理事件。

// 弹窗主体容器引用，用于首次打开时承接键盘焦点。
const dialogCardRef = ref<HTMLElement | null>(null); // 绑定弹窗卡片节点。

/**
 * 将时间戳格式化为 24 小时制中文日期时间字符串。
 * @param timestamp 毫秒级时间戳。
 * @returns 可读的本地日期时间文本。
 */
function formatBackupTime(timestamp: number): string {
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
    event.stopPropagation(); // 避免向上冒泡触发外层快捷操作。
    emit('close'); // 通知父级关闭备份弹窗。
  }
}

/**
 * 处理点击遮罩或关闭按钮事件。
 */
function handleClose(): void {
  emit('close'); // 派发关闭事件。
}

/**
 * 处理点击预览未引用图片按钮事件。
 */
function handleCleanupImages(): void {
  emit('cleanup-images'); // 派发图片清理事件。
}

/**
 * 处理点击立即创建备份按钮事件。
 */
function handleCreate(): void {
  emit('create'); // 派发创建备份事件。
}

/**
 * 处理点击指定备份的恢复按钮事件。
 * @param backupId 目标备份编号。
 */
function handleRestore(backupId: string): void {
  emit('restore', backupId); // 派发带备份编号的恢复事件。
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
      aria-label="本地数据库备份与恢复"
      tabindex="-1"
    >
      <div class="lark-modal-header">
        <h3>本地数据库备份与恢复</h3>
        <ActionButton
          type="button"
          @click="handleClose"
        >
          关闭
        </ActionButton>
      </div>
      <p class="lark-modal-desc">
        一键备份会使用 SQLite 在线快照机制导出完整数据库、图片及版本清单；恢复前会自动校验完整性并为当前数据创建安全备份，损坏的备份不会被允许覆盖现有数据。
      </p>
      <!-- 打开时展示定时备份结果，长目录自动换行。 -->
      <p
        v-if="scheduleStatus"
        class="lark-modal-desc"
        role="status"
        style="overflow-wrap: anywhere"
      >
        {{ scheduleStatus }}
      </p>
      <div
        class="draft-candidate-actions"
        style="justify-content: flex-start; margin-bottom: 12px"
      >
        <ActionButton
          :disabled="backupBusy"
          @click="handleCleanupImages"
        >
          预览未引用图片
        </ActionButton>
        <ActionButton
          type="button"
          class="is-primary"
          :disabled="backupBusy"
          @click="handleCreate"
        >
          {{ backupBusy ? '处理中...' : '立即创建完整备份' }}
        </ActionButton>
      </div>
      <div class="draft-candidate-list">
        <div
          v-if="backupList.length === 0"
          class="draft-candidate-preview"
        >
          暂无本地备份记录，点击上方按钮即可创建第一份完整备份。
        </div>
        <div
          v-for="item in backupList"
          :key="item.backupId"
          class="draft-candidate-item"
        >
          <div class="draft-candidate-head">
            <span class="draft-candidate-title">{{ item.backupId }}</span>
            <span class="draft-candidate-time">
              {{ item.manifest ? formatBackupTime(Date.parse(item.manifest.createdAt)) : '校验失败' }}
            </span>
          </div>
          <div
            v-if="!item.valid || !item.manifest"
            class="draft-newer-warning"
          >
            备份不可用：{{ item.error || '文件损坏' }}
          </div>
          <div
            v-else
            class="draft-candidate-preview"
          >
            完整性：{{ item.manifest.integrityCheck }} ｜ 文档：{{ item.manifest.documentCount }} 篇 ｜ 文件夹：{{ item.manifest.folderCount }} 个 ｜ 图片：{{ item.manifest.uploadFileCount }} 张
            <span v-if="item.manifest.missingUploads.length > 0">
              ｜ 缺失图片：{{ item.manifest.missingUploads.length }} 张
            </span>
          </div>
          <div class="draft-candidate-actions">
            <ActionButton
              type="button"
              :disabled="backupBusy || !item.valid"
              @click="handleRestore(item.backupId)"
            >
              校验并恢复
            </ActionButton>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
