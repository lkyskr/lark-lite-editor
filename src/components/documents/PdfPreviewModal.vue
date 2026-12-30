<script setup lang="ts">
/** K07 PDF 分页预览与打印导出弹窗：支持纵/横向切换、长表格/代码块/图片防裁切预览与隐藏编辑控件打印。 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'; // 管理弹窗焦点与纸张方向状态。
import { buildPdfPrintDocument } from '../../features/documents/pdfExport'; // 生成独立防裁切打印 HTML。
import { showMessage } from '../../utils/ui/message'; // 打印接口异常时向用户提示原因。
import ActionButton from '../common/ActionButton.vue'; // 复用统一按钮与键盘焦点规范。

/** 接收当前待导出文档的完整标题与正文。 */
const props = defineProps<{
  title: string; // 文档标题，同时作为打印保存 PDF 的默认文件名。
  content: string; // 已加载完成的文档 HTML 正文。
}>();

/** 通知父组件关闭预览或打印已发起。 */
const emit = defineEmits<{
  (event: 'close'): void; // 关闭预览弹窗。
  (event: 'printed'): void; // 已成功唤起浏览器打印/保存 PDF 对话框。
}>();

const dialogRef = ref<HTMLDialogElement | null>(null); // 原生模态弹窗提供焦点圈定与 Esc 关闭。
const iframeRef = ref<HTMLIFrameElement | null>(null); // 独立沙箱 iframe 承载 A4 分页预览与打印上下文。
const orientation = ref<'portrait' | 'landscape'>('portrait'); // 当前预览纸张方向，默认 A4 纵向。
const printLoading = ref(false); // 触发打印期间防重复点击。

/** 无参派生完整打印文档 HTML 与宽表格检测结果。 */
const builtDocument = computed(() => {
  return buildPdfPrintDocument(props.title, props.content, { // 随纸张方向实时重新生成预览文档。
    orientation: orientation.value, // 绑定响应式纸张方向。
    showTitle: true, // 默认展示文档主标题。
  });
});

/** 切换纸张方向为 next，无返回值。 */
function setOrientation(next: 'portrait' | 'landscape'): void {
  orientation.value = next; // 更新方向后 iframe 自动重绘预览。
}

/** 唤起预览 iframe 的原生打印对话框以保存为 PDF，异常时提示原因，无返回值。 */
function handlePrintPdf(): void {
  if (printLoading.value) { // 防重复点击。
    return; // 等待当前打印请求完成。
  }
  const frameWindow = iframeRef.value?.contentWindow; // 获取预览窗口引用。
  if (!frameWindow) { // 预览尚未就绪。
    showMessage('预览页面尚未加载完成，请稍后重试', 'error'); // 提示稍候。
    return; // 不执行空调用。
  }
  printLoading.value = true; // 锁定打印按钮。
  try { // 调用浏览器原生打印（用户可选择「另存为 PDF」）。
    frameWindow.focus(); // 聚焦打印内容上下文，确保打印 iframe 而非外层工作区。
    frameWindow.print(); // 唤起系统打印/PDF 保存对话框。
    emit('printed'); // 通知外部导出流记录任务状态。
  } catch (error) { // 捕获受限环境异常。
    showMessage(error instanceof Error ? error.message : '无法唤起打印导出，请检查浏览器权限', 'error'); // 明确提示原因。
  } finally { // 无论成功或失败均恢复按钮可操作。
    printLoading.value = false; // 解除锁定。
  }
}

/** 无参挂载回调，打开原生模态弹窗，无返回值。 */
onMounted(() => {
  dialogRef.value?.showModal(); // 启用原生焦点陷阱。
});

/** 无参卸载回调，关闭弹窗释放模态状态，无返回值。 */
onBeforeUnmount(() => {
  dialogRef.value?.close(); // 退出时交还焦点。
});
</script>

<template>
  <!-- 原生 dialog 隔离外层工作区键盘与点击交互。 -->
  <dialog
    ref="dialogRef"
    class="app-dialog pdf-preview-dialog"
    aria-labelledby="pdf-preview-title"
    @cancel.prevent="emit('close')"
  >
    <div class="pdf-preview-header">
      <div>
        <h2 id="pdf-preview-title">PDF 分页预览</h2>
        <p class="pdf-preview-hint">
          已隐藏编辑控件，长表格、代码块与图片自动适配页宽防裁切。请在打印窗口目标中选择「另存为 PDF」。
        </p>
      </div>
      <div class="pdf-orientation-group" role="group" aria-label="纸张方向">
        <ActionButton
          type="button"
          :class="{ 'is-primary': orientation === 'portrait' }"
          @click="setOrientation('portrait')"
        >
          A4 纵向
        </ActionButton>
        <ActionButton
          type="button"
          :class="{ 'is-primary': orientation === 'landscape' }"
          @click="setOrientation('landscape')"
        >
          A4 横向
        </ActionButton>
      </div>
    </div>

    <!-- 检测到 6 列以上宽表格时提示可切换横向纸张以获得更好排版效果。 -->
    <p v-if="builtDocument.hasWideTable && orientation === 'portrait'" class="pdf-wide-tip" role="status">
      当前文档包含较宽表格，建议切换为「A4 横向」以避免列宽过窄。
    </p>

    <!-- 预览区使用独立 iframe 隔离暗黑主题与工作区样式。 -->
    <div class="pdf-frame-wrap">
      <iframe
        ref="iframeRef"
        class="pdf-preview-frame"
        title="PDF 分页预览内容"
        :srcdoc="builtDocument.html"
      />
    </div>

    <div class="app-dialog-actions">
      <ActionButton type="button" @click="emit('close')">
        取消
      </ActionButton>
      <ActionButton
        type="button"
        class="is-primary"
        :disabled="printLoading"
        @click="handlePrintPdf"
      >
        {{ printLoading ? '正在准备…' : '打印 / 保存 PDF' }}
      </ActionButton>
    </div>
  </dialog>
</template>

<style scoped>
.pdf-preview-dialog { /* 宽敞的分页预览窗口，适配桌面与窄屏。 */
  width: min(920px, calc(100vw - 32px)); /* 留出四周安全边距。 */
  max-height: calc(100vh - 32px); /* 防止超出视口。 */
  display: flex; /* 纵向分配顶栏、预览与底栏。 */
  flex-direction: column; /* 垂直排列。 */
}

.pdf-preview-header { /* 标题与纸张方向切换栏。 */
  display: flex; /* 两端对齐。 */
  align-items: flex-start; /* 顶部对齐防止多行提示错位。 */
  justify-content: space-between; /* 左右分布。 */
  gap: 12px; /* 控件间距。 */
  margin-bottom: 10px; /* 与下方预览区分隔。 */
}

.pdf-preview-header h2 { /* 弹窗主标题样式。 */
  margin: 0 0 4px 0; /* 紧凑下边距。 */
  font-size: 18px; /* 统一弹窗标题字号。 */
  color: var(--text-primary); /* 使用主题主文字色。 */
}

.pdf-preview-hint { /* 导出说明辅助文案。 */
  margin: 0; /* 清除默认外边距。 */
  font-size: 12px; /* 辅助说明字号。 */
  color: var(--text-secondary); /* 使用主题次要文字色。 */
}

.pdf-orientation-group { /* 纵横向切换按钮组。 */
  display: flex; /* 横向排布。 */
  gap: 6px; /* 按钮间距。 */
  flex-shrink: 0; /* 不被标题挤压换行。 */
}

.pdf-wide-tip { /* 宽表格横向建议提示条。 */
  margin: 0 0 10px 0; /* 与预览框分隔。 */
  padding: 6px 10px; /* 内部留白。 */
  border-radius: var(--action-radius); /* 统一圆角。 */
  border: 1px solid var(--border-color); /* 主题边框色。 */
  background: var(--bg-active); /* 浅蓝提示底色。 */
  color: var(--text-primary); /* 主题主文字色。 */
  font-size: 12px; /* 提示字号。 */
}

.pdf-frame-wrap { /* 预览 iframe 外层容器。 */
  flex: 1; /* 占据弹窗剩余可视高度。 */
  min-height: 420px; /* 保证足够的分页预览视野。 */
  margin-bottom: 12px; /* 与底部按钮分隔。 */
  border: 1px solid var(--border-color); /* 统一边框。 */
  border-radius: var(--action-radius); /* 统一圆角。 */
  overflow: hidden; /* 裁切圆角溢出。 */
  background: var(--bg-code); /* 加载前展示浅层背景。 */
}

.pdf-preview-frame { /* 分页预览 iframe 本身。 */
  width: 100%; /* 撑满容器宽度。 */
  height: 100%; /* 撑满容器高度。 */
  min-height: 420px; /* 与容器最小高度一致。 */
  border: none; /* 移除默认 iframe 边框。 */
  display: block; /* 消除行内底部空隙。 */
}
</style>
