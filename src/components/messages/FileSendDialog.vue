<script setup lang="ts">
/** 文件发送确认卡片：只展示授权摘要并派发确认或取消，不读取本机路径或创建传输任务。 */
import { onMounted, onBeforeUnmount, ref } from 'vue'; // 管理原生模态焦点及卸载清理。
import { X } from 'lucide-vue-next'; // 复用项目关闭图标。
import { formatByteSize } from '@/features/documents/useDocumentExport'; // 与文件卡片使用相同的大小单位。

/** 父组件固定的发送目标及授权项目，内容通过 Vue 文本绑定安全展示。 */
defineProps<{
  recipient: string; // 拖入时固定的收件人名称，不随之后的选择变化。
  conversationId: string; // 标记该模态区域属于聊天文件入口，避免全局文档导入抢占拖拽。
  itemList: DesktopAuthorizedItem[]; // 本次文件或目录的名称、总字节数和类型，不包含磁盘路径。
}>();

/** 只派发用户明确的决定，任务与令牌生命周期由父组件管理。 */
const emit = defineEmits<{
  (event: 'confirm'): void; // 用户点击发送，沿用已经授权的原文件。
  (event: 'cancel'): void; // 取消、关闭或 Escape 均释放这批未使用授权。
}>();
const dialogRef = ref<HTMLDialogElement | null>(null); // 原生顶层模态框，约束键盘焦点并覆盖应用其它面板。
let returnFocus: HTMLElement | null = null; // 打开前的有效焦点元素，卸载后尝试恢复。

/** name 为文件展示名称；返回短扩展名徽标，纯文本文件使用截图中的 T，无副作用。 */
function fileBadge(name: string): string {
  const extension = name.includes('.') ? name.split('.').pop()?.toUpperCase() ?? '' : ''; // 仅从展示名称读取扩展名，不解析本机路径。
  return extension === 'TXT' ? 'T' : extension.slice(0, 3) || 'F'; // 常见扩展名截取三字母，未知文件使用通用徽标。
}

/** 无参数挂载回调；记录原焦点并打开原生模态框，DOM 异常沿 Vue 挂载错误处理传播。 */
onMounted(() => {
  returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null; // 保存本次交互前的焦点。
  dialogRef.value?.showModal(); // 进入浏览器顶层并限制 Tab 不离开弹窗。
  dialogRef.value?.focus({ preventScroll: true }); // 首次聚焦卡片，避免拖入后意外按 Enter 直接发送。
});

/** 无参数卸载回调；关闭原生模态并归还仍有效的焦点，不保留监听或计时器。 */
onBeforeUnmount(() => {
  dialogRef.value?.close(); // 清除浏览器顶层模态状态。
  if (returnFocus?.isConnected) { // 切换页面后旧节点可能已经卸载。
    returnFocus.focus({ preventScroll: true }); // 保持聊天输入或原按钮的键盘操作连续性。
  }
});
</script>

<template>
  <!-- 原生 dialog 同时提供 Escape 和焦点约束，取消不创建任何传输记录。 -->
  <Teleport to="body">
    <dialog
      ref="dialogRef"
      class="lan-send-dialog"
      :data-lan-drop="conversationId"
      aria-labelledby="lan-send-dialog-title"
      tabindex="-1"
      @cancel.prevent="emit('cancel')"
    >
      <header class="lan-send-dialog-header">
        <h2 id="lan-send-dialog-title">发送给 {{ recipient }}</h2>
        <button
          type="button"
          class="lan-send-dialog-close"
          aria-label="关闭"
          @click="emit('cancel')"
        >
          <X :size="28" :stroke-width="1.8" />
        </button>
      </header>
      <div class="lan-send-dialog-list" aria-label="待发送项目">
        <!-- item 为本批授权摘要，按 sourceToken 稳定渲染，名称和大小直接来自宿主。 -->
        <div
          v-for="item in itemList"
          :key="item.sourceToken"
          class="lan-send-dialog-item"
        >
          <!-- 目录与普通文件使用参考图的实心图标，不把目录伪装成单文件。 -->
          <svg
            v-if="item.isFolder"
            class="lan-send-folder-icon"
            viewBox="0 0 56 56"
            role="img"
            aria-label="文件夹"
          >
            <path d="M1 12a6 6 0 0 1 6-6h13l6 5h23a6 6 0 0 1 6 6v5H1Z" class="lan-send-folder-tab" />
            <path d="M1 17h54v31a6 6 0 0 1-6 6H7a6 6 0 0 1-6-6Z" class="lan-send-folder-body" />
          </svg>
          <svg
            v-else
            class="lan-send-file-icon"
            viewBox="0 0 48 56"
            role="img"
            aria-label="文件"
          >
            <path d="M6 0h25l14 14v36a6 6 0 0 1-6 6H6a6 6 0 0 1-6-6V6a6 6 0 0 1 6-6Z" class="lan-send-file-body" />
            <path d="M30 0v10a5 5 0 0 0 5 5h10Z" class="lan-send-file-fold" />
            <text
              x="22.5"
              y="43"
              text-anchor="middle"
              :class="{ 'is-short': fileBadge(item.name).length > 1 }"
            >{{ fileBadge(item.name) }}</text>
          </svg>
          <div class="lan-send-dialog-details">
            <div class="lan-send-dialog-name" :title="item.name">{{ item.name }}</div>
            <div class="lan-send-dialog-size">{{ formatByteSize(item.totalBytes) }}</div>
          </div>
        </div>
      </div>
      <footer class="lan-send-dialog-actions">
        <button
          type="button"
          class="lan-send-dialog-button"
          @click="emit('cancel')"
        >取消</button>
        <button
          type="button"
          class="lan-send-dialog-button is-primary"
          title="原文件在传输完成前请勿移动、删除或修改"
          @click="emit('confirm')"
        >发送</button>
      </footer>
    </dialog>
  </Teleport>
</template>

<style scoped>
.lan-send-dialog { /* 还原参考图的白色宽卡片、圆角与内边距，窄窗口自适应。 */
  width: min(630px, calc(100vw - 40px)); /* 单项弹窗的参考宽度，保留两侧安全间距。 */
  max-height: calc(100vh - 48px); /* 多项目或矮窗口不超出屏幕。 */
  margin: auto; /* 在整个应用窗口居中。 */
  padding: 32px 36px 36px; /* 与参考图对齐标题、文件行和底部按钮。 */
  border: 0; /* 不显示原生 dialog 黑色边框。 */
  border-radius: 12px; /* 参考图的大圆角。 */
  background: var(--bg-surface); /* 白色卡片跟随明暗主题。 */
  color: var(--text-primary); /* 与应用正文使用同一文字色。 */
  outline: none; /* 卡片本身获得焦点时不显示多余外框，按钮仍保留键盘焦点。 */
}
.lan-send-dialog::backdrop { /* 与截图一致的深灰色全窗口遮罩。 */
  background: var(--bg-modal-scrim); /* 遮罩颜色集中在主题定义。 */
}
.lan-send-dialog-header { /* 标题与关闭叉号同一行。 */
  display: flex; /* 横向对齐标题和关闭按钮。 */
  align-items: center; /* 垂直居中。 */
  justify-content: space-between; /* 关闭按钮靠最右侧。 */
  gap: 20px; /* 长收件人不挤压关闭按钮。 */
}
.lan-send-dialog-header h2 { /* 参考图的常规字重标题。 */
  margin: 0; /* 消除原生标题外边距。 */
  font-size: 24px; /* 与截图的标题比例一致。 */
  line-height: 32px; /* 稳定标题行高。 */
  font-weight: 400; /* 不使用应用其它弹窗的加粗标题。 */
  overflow-wrap: anywhere; /* 过长设备名可以换行。 */
}
.lan-send-dialog-close { /* 无底色的灰色关闭叉号。 */
  display: grid; /* 图标在点击区中居中。 */
  place-items: center; /* 保持图标水平及垂直居中。 */
  flex: 0 0 32px; /* 长标题下也保留关闭入口。 */
  height: 32px; /* 足够的点击高度。 */
  padding: 0; /* 不添加原生按钮留白。 */
  border: 0; /* 去除按钮边框。 */
  background: transparent; /* 与白色卡片融为一体。 */
  color: var(--text-secondary); /* 参考图的次要灰色。 */
  cursor: pointer; /* 提示可点击。 */
}
.lan-send-dialog-list { /* 多文件纵向排列，单文件保持截图的紧凑行。 */
  display: flex; /* 组织每项文件摘要。 */
  flex-direction: column; /* 多项向下排列。 */
  gap: 20px; /* 项目间保持清晰留白。 */
  max-height: 260px; /* 多项时只滚动列表。 */
  overflow-y: auto; /* 不把底部确认按钮挤出屏幕。 */
  margin-top: 20px; /* 标题与文件摘要的间距。 */
}
.lan-send-dialog-item { /* 图标、文件名、大小的两列布局。 */
  display: flex; /* 图标和摘要横向排列。 */
  align-items: center; /* 文件摘要在图标旁垂直居中。 */
  gap: 24px; /* 参考图的图标和文件名间距。 */
  min-width: 0; /* 长文件名不撑宽卡片。 */
}
.lan-send-file-icon,
.lan-send-folder-icon { /* 保持参考图实心图标的尺寸。 */
  flex: 0 0 60px; /* 文件和目录共用对齐列。 */
  width: 60px; /* 图标列的展示宽度。 */
  height: 56px; /* 文件纸张高度。 */
}
.lan-send-file-body { /* 蓝色文件主体。 */
  fill: var(--icon-document); /* 使用语义图标颜色。 */
}
.lan-send-file-fold { /* 深蓝色折角。 */
  fill: var(--icon-document-fold); /* 与参考图折角区分。 */
}
.lan-send-file-icon text { /* 文件类型徽标。 */
  fill: var(--text-on-brand); /* 蓝底上的反白字符。 */
  font-size: 31px; /* 单个 T 与截图相同的视觉比例。 */
  font-family: inherit; /* 与应用使用同一字体。 */
}
.lan-send-file-icon text.is-short { /* 多字母扩展名缩小，避免溢出纸张。 */
  font-size: 17px; /* PDF 等徽标保留完整字母。 */
}
.lan-send-folder-tab { /* 橙色目录标签。 */
  fill: var(--icon-folder-tab); /* 对齐参考图的橙色上沿。 */
}
.lan-send-folder-body { /* 黄色目录主体。 */
  fill: var(--icon-folder); /* 不使用普通线框目录图标。 */
}
.lan-send-dialog-details { /* 文件文字区可收缩。 */
  min-width: 0; /* 支持超长名称省略。 */
}
.lan-send-dialog-name { /* 文件名使用截图中的较大字号。 */
  overflow: hidden; /* 限制长名称。 */
  text-overflow: ellipsis; /* 完整名称通过 title 提供。 */
  white-space: nowrap; /* 单个文件保持一行标题。 */
  font-size: 21px; /* 与参考图的文件名比例一致。 */
  line-height: 28px; /* 名称与大小分两行。 */
}
.lan-send-dialog-size { /* 文件大小作为灰色次要信息。 */
  margin-top: 3px; /* 与名称保持小间距。 */
  color: var(--text-secondary); /* 弱化元数据。 */
  font-size: 16px; /* 与截图的大小文案比例一致。 */
  line-height: 22px; /* 元数据行高。 */
}
.lan-send-dialog-actions { /* 右对齐的取消和发送操作。 */
  display: flex; /* 两个按钮横向排列。 */
  justify-content: flex-end; /* 操作靠卡片右侧。 */
  gap: 18px; /* 与参考图按钮间距一致。 */
  margin-top: 52px; /* 文件摘要和操作之间保留参考图的大留白。 */
}
.lan-send-dialog-button { /* 两个等宽的大按钮。 */
  width: 120px; /* 与参考图宽度一致。 */
  height: 48px; /* 与参考图高度一致。 */
  border: 1px solid var(--border-color); /* 取消按钮的浅灰描边。 */
  border-radius: 8px; /* 参考图按钮圆角。 */
  background: var(--bg-surface); /* 取消按钮的白色背景。 */
  color: var(--text-primary); /* 取消按钮使用正文色。 */
  font: inherit; /* 继承应用字体。 */
  font-size: 20px; /* 与参考图操作文字比例一致。 */
  cursor: pointer; /* 显示点击手势。 */
}
.lan-send-dialog-button.is-primary { /* 实心蓝色发送按钮。 */
  border-color: var(--action-emphasis); /* 描边和背景使用相同的强调蓝色。 */
  background: var(--action-emphasis); /* 参考图的高饱和蓝色。 */
  color: var(--text-on-brand); /* 发送文字反白。 */
}
.lan-send-dialog-button:focus-visible,
.lan-send-dialog-close:focus-visible { /* 键盘操作始终保留可见焦点。 */
  outline: 2px solid var(--brand-primary); /* 跟随主题的清晰焦点环。 */
  outline-offset: 3px; /* 焦点环不压住按钮边缘。 */
}
@media (max-width: 480px) { /* 小尺寸测试窗口仍完整显示文件摘要和操作。 */
  .lan-send-dialog { /* 窄屏压缩卡片留白。 */
    padding: 24px; /* 避免按钮占满卡片。 */
  }
  .lan-send-dialog-header h2 { /* 窄屏标题略微缩小。 */
    font-size: 21px; /* 长设备名更容易完整显示。 */
  }
  .lan-send-dialog-name { /* 窄屏保留文件名与图标的平衡。 */
    font-size: 18px; /* 小窗口下避免过度截断。 */
  }
}
</style>
