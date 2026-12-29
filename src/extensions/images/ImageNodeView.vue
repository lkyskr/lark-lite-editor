<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'; // 引入 Vue 响应式、生命周期与 DOM 更新工具。
import { NodeViewWrapper, nodeViewProps } from '@tiptap/vue-3'; // 引入 TipTap 节点视图包装组件与属性定义。
import { AlignCenter, AlignLeft, AlignRight, FilePenLine, RotateCcw } from 'lucide-vue-next'; // 引入对齐、描述编辑与重置图标。

type CornerDirection = 'nw' | 'ne' | 'sw' | 'se'; // 定义四角缩放手柄的方向类型。
type ImageAlign = 'left' | 'center' | 'right'; // 定义图片水平对齐方式类型。

const HOVER_DELAY_MS = 1000; // 鼠标悬浮在图片上触发上方工具栏的延迟毫秒数。
const HIDE_DELAY_MS = 180; // 鼠标移出图片到移入上方工具栏的缓冲隐藏毫秒数。
const MIN_SCALE = 10; // 图片缩放允许的最小宽度百分比。
const MAX_SCALE = 100; // 图片缩放允许的最大宽度百分比。

const props = defineProps(nodeViewProps); // 接收 TipTap 注入的节点数据、选中状态与属性更新函数。

const blockRef = ref<HTMLDivElement | null>(null); // 外层块级 DOM 容器引用，用于读取正文可用总宽度。
const frameRef = ref<HTMLElement | null>(null); // 图片外框引用，用于读取缩放起始像素宽度。
const captionInputRef = ref<HTMLInputElement | null>(null); // 图片下方描述输入框引用，用于聚焦控制。

const showToolbar = ref(false); // 控制图片上方悬浮操作栏是否显示。
const isResizing = ref(false); // 标记当前是否正在执行四角拖动缩放。
const previewScale = ref<number | null>(null); // 拖动缩放过程中的实时宽度百分比预览值。
const isEditingCaption = ref(false); // 标记当前是否处于图片描述输入编辑态。
const captionDraft = ref(''); // 保存图片描述输入框中的草稿文本。
const isComposingCaption = ref(false); // 标记描述输入框是否处于中文输入法选词组合态。

let hoverTimer: ReturnType<typeof setTimeout> | null = null; // 延迟显示上方工具栏的定时器句柄。
let hideTimer: ReturnType<typeof setTimeout> | null = null; // 缓冲隐藏上方工具栏的定时器句柄。
let resizeStartX = 0; // 记录拖动缩放起始时的鼠标横坐标。
let resizeStartWidth = 0; // 记录拖动缩放起始时的图片实际像素宽度。
let resizeContainerWidth = 0; // 记录拖动缩放起始时的正文容器像素宽度。
let resizeCorner: CornerDirection = 'se'; // 记录当前拖动的角点方向。
let resizeInitialScale: number | null = null; // 记录拖动开始前已保存的缩放百分比。

/** 计算当前节点已持久化的有效缩放百分比，未设置或越界时返回 null。 */
const persistedScale = computed<number | null>(() => { // 派生持久化缩放值。
  const raw = Number(props.node.attrs['data-scale']); // 读取节点属性中的百分比字符串并转为数字。
  return Number.isFinite(raw) && raw >= MIN_SCALE && raw <= MAX_SCALE ? Math.round(raw) : null; // 合法范围取整返回，否则视为原图宽度。
}); // persistedScale 计算属性结束。

/** 计算图片外框当前应应用的宽度样式，拖动期间优先使用实时预览值。 */
const activeWidth = computed<string>(() => { // 派生图片容器宽度 CSS 字符串。
  const scale = previewScale.value ?? persistedScale.value; // 拖动预览优先于持久化百分比。
  return scale !== null ? `${scale}%` : 'auto'; // 有百分比时按正文宽度比例展示，否则沿用原图自然宽度。
}); // activeWidth 计算属性结束。

/** 计算当前水平对齐方式，缺省或非法值统一回落为左对齐。 */
const align = computed<ImageAlign>(() => { // 派生规范化的对齐方式。
  const value = props.node.attrs['data-align']; // 读取节点保存的对齐属性。
  return value === 'center' || value === 'right' ? value : 'left'; // 仅允许 left、center、right 三种有效值。
}); // align 计算属性结束。

/** 计算当前已保存的图片描述文本，缺省返回空字符串。 */
const savedCaption = computed<string>(() => { // 派生图片描述文案。
  const raw = props.node.attrs['data-caption']; // 读取节点保存的描述属性。
  return typeof raw === 'string' ? raw : ''; // 非字符串统一回落为空串。
}); // savedCaption 计算属性结束。

/** 判断当前是否应显示蓝色选中边框与四角缩放圆点。 */
const showSelectionFrame = computed<boolean>(() => Boolean(props.selected) || isResizing.value); // 节点被点击选中或正在缩放时展示选框。

/** 判断当前上方悬浮操作栏是否可见，拖动缩放期间自动隐藏以免遮挡。 */
const isToolbarVisible = computed<boolean>(() => showToolbar.value && !isResizing.value); // 悬浮计时到达且未处于拖拽时显示工具栏。

/** 同步外部撤销或重做引起的图片描述属性变化到输入框草稿。 */
watch(savedCaption, (nextValue) => { // 监听持久化描述变更。
  if (!isEditingCaption.value) { // 仅在非主动输入状态同步，避免打断用户打字。
    captionDraft.value = nextValue; // 更新草稿为最新节点属性。
  } // 判断结束。
}, { immediate: true }); // 初始化时立即执行一次同步。

/** 清除悬浮显示定时器。 */
function clearHoverTimer(): void { // 取消未触发的 1 秒悬浮计时。
  if (hoverTimer !== null) { // 存在活动定时器时执行清理。
    clearTimeout(hoverTimer); // 清除定时器。
    hoverTimer = null; // 重置句柄为空。
  } // 判断结束。
} // clearHoverTimer 结束。

/** 清除悬浮隐藏缓冲定时器。 */
function clearHideTimer(): void { // 取消延迟关闭工具栏的计时。
  if (hideTimer !== null) { // 存在活动定时器时执行清理。
    clearTimeout(hideTimer); // 清除定时器。
    hideTimer = null; // 重置句柄为空。
  } // 判断结束。
} // clearHideTimer 结束。

/** 鼠标进入图片区域时启动 1 秒悬浮计时，满 1 秒后显示上方工具栏。 */
function handleImageMouseEnter(): void { // 处理图片区域的鼠标移入事件。
  clearHideTimer(); // 取消可能正在等待关闭工具栏的缓冲计时。
  if (showToolbar.value || isResizing.value) { // 工具栏已显示或正在拖拽缩放时无需重复计时。
    return; // 直接返回。
  } // 判断结束。
  clearHoverTimer(); // 重置旧的悬浮计时器。
  hoverTimer = setTimeout(() => { // 开启 1 秒后触发显示的定时器。
    hoverTimer = null; // 清空已触发的句柄。
    if (!isResizing.value) { // 再次确认未处于拖拽缩放状态。
      showToolbar.value = true; // 显示图片上方悬浮操作栏。
    } // 判断结束。
  }, HOVER_DELAY_MS); // 延迟时间固定为 1000 毫秒。
} // handleImageMouseEnter 结束。

/** 鼠标离开图片或工具栏时取消未触发计时，并延迟关闭已显示的工具栏。 */
function handleHoverAreaMouseLeave(): void { // 处理鼠标移出图片或工具栏事件。
  clearHoverTimer(); // 未满 1 秒即移出时立即取消显示计划。
  clearHideTimer(); // 重置关闭缓冲定时器。
  hideTimer = setTimeout(() => { // 给予短暂缓冲，允许鼠标从图片平滑移到上方工具栏。
    hideTimer = null; // 清空句柄。
    showToolbar.value = false; // 隐藏上方操作栏。
  }, HIDE_DELAY_MS); // 缓冲时长 180 毫秒。
} // handleHoverAreaMouseLeave 结束。

/** 鼠标移入上方操作栏时保持工具栏可见。 */
function handleToolbarMouseEnter(): void { // 处理鼠标移入悬浮工具栏事件。
  clearHideTimer(); // 阻止关闭工具栏。
} // handleToolbarMouseEnter 结束。

/** 更新图片的水平对齐方式。 */
function setAlign(nextAlign: ImageAlign): void { // 切换左对齐、居中或右对齐。
  props.updateAttributes({ 'data-align': nextAlign }); // 通过 TipTap 事务持久化对齐属性。
} // setAlign 结束。

/** 将图片宽度重置为原始自然宽度。 */
function resetWidth(): void { // 恢复图片原宽。
  previewScale.value = null; // 清空预览宽度。
  props.updateAttributes({ 'data-scale': null }); // 清空缩放属性以恢复自然宽度。
} // resetWidth 结束。

/** 点击添加描述按钮或点击已有描述文案时进入描述编辑态并聚焦输入框。 */
function openCaptionEditor(): void { // 打开图片下方描述输入框。
  captionDraft.value = savedCaption.value; // 载入当前已保存的描述内容。
  isEditingCaption.value = true; // 切换为描述编辑态。
  nextTick(() => { // 等待输入框挂载到 DOM 后执行聚焦。
    captionInputRef.value?.focus(); // 聚焦到图片下方描述输入框。
  }); // nextTick 结束。
} // openCaptionEditor 结束。

/** 提交当前图片描述草稿并退出编辑态。 */
function commitCaption(): void { // 保存描述内容到节点属性。
  const normalized = captionDraft.value.trim(); // 去除首尾空白字符。
  const nextAttr = normalized.length > 0 ? normalized : null; // 空内容存为 null 以便隐藏占位。
  if (nextAttr !== (savedCaption.value || null)) { // 仅在内容确有变化时触发属性更新，减少无效事务。
    props.updateAttributes({ 'data-caption': nextAttr }); // 写入节点描述属性并触发保存与撤销记录。
  } // 判断结束。
  captionDraft.value = normalized; // 同步草稿为裁剪后的文本。
  isEditingCaption.value = false; // 退出描述编辑态。
} // commitCaption 结束。

/** 取消本次描述修改并恢复为已保存内容。 */
function cancelCaptionEdit(): void { // 放弃当前描述输入。
  captionDraft.value = savedCaption.value; // 还原为已持久化文案。
  isEditingCaption.value = false; // 退出描述编辑态。
} // cancelCaptionEdit 结束。

/** 处理描述输入框的键盘事件，保护中文输入法选词并支持回车确认与 Esc 取消。 */
function handleCaptionKeydown(event: KeyboardEvent): void { // 拦截描述框快捷键事件。
  event.stopPropagation(); // 阻止事件冒泡至 ProseMirror 编辑器导致误操作。
  if (isComposingCaption.value || event.isComposing) { // 输入法选词期间不拦截回车或取消键。
    return; // 交由输入法自行处理。
  } // 判断结束。
  if (event.key === 'Enter') { // 按下回车键时提交描述。
    event.preventDefault(); // 阻止默认换行行为。
    commitCaption(); // 保存描述并收起编辑框。
  } else if (event.key === 'Escape') { // 按下 Esc 键时放弃本次修改。
    event.preventDefault(); // 阻止默认行为。
    cancelCaptionEdit(); // 还原文案并退出编辑态。
  } // 判断结束。
} // handleCaptionKeydown 结束。

/** 响应拖动缩放过程中的全局鼠标移动事件，实时计算等比缩放百分比。 */
function handleResizeMouseMove(event: MouseEvent): void { // 处理鼠标拖动缩放。
  if (!isResizing.value || resizeContainerWidth <= 0) { // 未处于缩放态或容器宽度无效时直接忽略。
    return; // 退出回调。
  } // 判断结束。
  const rawDeltaX = event.clientX - resizeStartX; // 计算鼠标水平位移量。
  const isLeftCorner = resizeCorner === 'nw' || resizeCorner === 'sw'; // 判断是否拖动左侧两个角点。
  const signedDeltaX = isLeftCorner ? -rawDeltaX : rawDeltaX; // 左侧角点向左拉增大宽度，右侧角点向右拉增大宽度。
  const alignFactor = align.value === 'center' ? 2 : 1; // 居中对齐时两侧同步伸缩，位移乘以 2 使角点紧跟光标。
  const nextPixelWidth = resizeStartWidth + signedDeltaX * alignFactor; // 计算目标像素宽度。
  const rawPercent = Math.round((nextPixelWidth / resizeContainerWidth) * 100); // 换算为正文容器宽度的整数百分比。
  previewScale.value = Math.min(MAX_SCALE, Math.max(MIN_SCALE, rawPercent)); // 限制在 10% 至 100% 之间并实时预览。
} // handleResizeMouseMove 结束。

/** 结束拖动缩放，解绑全局事件并将最终百分比一次性写入节点属性。 */
function handleResizeMouseUp(): void { // 处理鼠标松开结束缩放。
  window.removeEventListener('mousemove', handleResizeMouseMove); // 移除全局鼠标移动监听。
  window.removeEventListener('mouseup', handleResizeMouseUp); // 移除全局鼠标松开监听。
  const finalScale = previewScale.value; // 读取最终预览百分比。
  isResizing.value = false; // 退出缩放态。
  previewScale.value = null; // 清理临时预览值。
  if (finalScale !== null && finalScale !== resizeInitialScale) { // 仅当缩放比例确实改变时提交一次事务。
    props.updateAttributes({ 'data-scale': String(finalScale) }); // 持久化缩放比例，保证一次拖动对应一次撤销。
  } // 判断结束。
} // handleResizeMouseUp 结束。

/** 按下任意四角圆点手柄时启动等比拖动缩放流程。 */
function startResize(corner: CornerDirection, event: MouseEvent): void { // 开始四角拖动缩放。
  event.preventDefault(); // 阻止浏览器默认选中文本或拖拽图片行为。
  event.stopPropagation(); // 阻止冒泡以免触发编辑器块拖拽。
  const blockEl = blockRef.value; // 获取外层块 DOM 元素。
  const frameEl = frameRef.value; // 获取图片外框 DOM 元素。
  if (!blockEl || !frameEl) { // DOM 尚未就绪时安全返回。
    return; // 退出函数。
  } // 判断结束。
  const containerRect = blockEl.getBoundingClientRect(); // 测量正文块可用总宽度。
  const frameRect = frameEl.getBoundingClientRect(); // 测量图片当前渲染宽度。
  if (containerRect.width <= 0 || frameRect.width <= 0) { // 尺寸异常时放弃缩放。
    return; // 退出函数。
  } // 判断结束。
  clearHoverTimer(); // 缩放期间取消悬浮计时。
  clearHideTimer(); // 清理隐藏缓冲计时。
  showToolbar.value = false; // 缩放期间收起上方悬浮操作栏。
  resizeCorner = corner; // 记录当前拖动的角点位置。
  resizeStartX = event.clientX; // 记录起始鼠标横坐标。
  resizeStartWidth = frameRect.width; // 记录起始图片像素宽度。
  resizeContainerWidth = containerRect.width; // 记录正文容器像素宽度。
  resizeInitialScale = persistedScale.value; // 记录拖动前的持久化比例。
  previewScale.value = Math.min( // 初始化实时预览百分比为当前渲染比例。
    MAX_SCALE, // 上限 100%。
    Math.max(MIN_SCALE, Math.round((frameRect.width / containerRect.width) * 100)), // 下限 10%。
  ); // 初始化结束。
  isResizing.value = true; // 标记进入拖动缩放状态。
  window.addEventListener('mousemove', handleResizeMouseMove); // 绑定全局鼠标移动事件。
  window.addEventListener('mouseup', handleResizeMouseUp); // 绑定全局鼠标松开事件。
} // startResize 结束。

/** 组件卸载时清理所有定时器与全局鼠标事件监听，防止内存泄漏。 */
onBeforeUnmount(() => { // 注册卸载清理钩子。
  clearHoverTimer(); // 清理悬浮显示定时器。
  clearHideTimer(); // 清理悬浮隐藏定时器。
  window.removeEventListener('mousemove', handleResizeMouseMove); // 确保移除残留的移动监听。
  window.removeEventListener('mouseup', handleResizeMouseUp); // 确保移除残留的松开监听。
}); // onBeforeUnmount 结束。
</script>

<template>
  <!-- 非正文编辑容器包裹图片节点，由内部块级容器提供准确宽度测量与水平对齐。 -->
  <NodeViewWrapper class="image-block" contenteditable="false">
    <div ref="blockRef" class="image-block-inner" :style="{ textAlign: align }">
    <!-- 图片外框容器，承载蓝色选中框、四角缩放手柄与上方悬浮操作栏。 -->
    <div
      ref="frameRef"
      class="image-frame"
      :class="{ 'is-selected': showSelectionFrame, 'is-resizing': isResizing }"
      :style="{ width: activeWidth }"
      @mouseenter="handleImageMouseEnter"
      @mouseleave="handleHoverAreaMouseLeave"
    >
      <!-- 鼠标悬浮 1 秒后在图片正上方居中显示的悬浮操作栏。 -->
      <div
        v-if="isToolbarVisible"
        class="image-floating-toolbar"
        @mouseenter="handleToolbarMouseEnter"
        @mouseleave="handleHoverAreaMouseLeave"
        @mousedown.stop
      >
        <!-- 添加或编辑图片描述按钮。 -->
        <button
          type="button"
          class="image-toolbar-btn"
          :class="{ 'is-active': Boolean(savedCaption) || isEditingCaption }"
          title="添加图片描述"
          @mousedown.prevent
          @click="openCaptionEditor"
        >
          <FilePenLine :size="16" />
        </button>

        <!-- 工具栏分组分隔线。 -->
        <span class="image-toolbar-divider" aria-hidden="true" />

        <!-- 左对齐按钮。 -->
        <button
          type="button"
          class="image-toolbar-btn"
          :class="{ 'is-active': align === 'left' }"
          title="左对齐"
          @mousedown.prevent
          @click="setAlign('left')"
        >
          <AlignLeft :size="16" />
        </button>

        <!-- 居中对齐按钮。 -->
        <button
          type="button"
          class="image-toolbar-btn"
          :class="{ 'is-active': align === 'center' }"
          title="居中对齐"
          @mousedown.prevent
          @click="setAlign('center')"
        >
          <AlignCenter :size="16" />
        </button>

        <!-- 右对齐按钮。 -->
        <button
          type="button"
          class="image-toolbar-btn"
          :class="{ 'is-active': align === 'right' }"
          title="右对齐"
          @mousedown.prevent
          @click="setAlign('right')"
        >
          <AlignRight :size="16" />
        </button>

        <!-- 图片已缩放时提供一键恢复原宽的快捷按钮。 -->
        <template v-if="persistedScale !== null">
          <span class="image-toolbar-divider" aria-hidden="true" />
          <button
            type="button"
            class="image-toolbar-btn"
            title="恢复原宽"
            @mousedown.prevent
            @click="resetWidth"
          >
            <RotateCcw :size="15" />
          </button>
        </template>
      </div>

      <!-- 图片主体，保留块级拖动手柄，宽度跟随外框自适应。 -->
      <img
        class="lark-doc-image"
        :class="{ 'is-scaled': activeWidth !== 'auto' }"
        data-drag-handle
        draggable="false"
        :src="node.attrs.src"
        :alt="node.attrs.alt"
      />

      <!-- 选中图片或正在缩放时显示四角白底蓝边圆点手柄。 -->
      <template v-if="showSelectionFrame">
        <span class="image-resize-handle handle-nw" @mousedown="startResize('nw', $event)" />
        <span class="image-resize-handle handle-ne" @mousedown="startResize('ne', $event)" />
        <span class="image-resize-handle handle-sw" @mousedown="startResize('sw', $event)" />
        <span class="image-resize-handle handle-se" @mousedown="startResize('se', $event)" />
      </template>

      <!-- 拖动缩放过程中实时显示当前宽度百分比提示胶囊。 -->
      <div v-if="isResizing && previewScale !== null" class="image-scale-badge">
        {{ previewScale }}%
      </div>
    </div>

    <!-- 图片下方描述区域：编辑态显示无边框输入框，非编辑态点击已有描述可直接再次编辑。 -->
    <div v-if="isEditingCaption || savedCaption" class="image-caption-row">
      <input
        v-if="isEditingCaption"
        ref="captionInputRef"
        v-model="captionDraft"
        type="text"
        class="image-caption-input"
        placeholder="输入图片描述"
        @compositionstart="isComposingCaption = true"
        @compositionend="isComposingCaption = false"
        @keydown="handleCaptionKeydown"
        @blur="commitCaption"
      />
      <div
        v-else
        class="image-caption-text"
        title="点击编辑图片描述"
        @click.stop="openCaptionEditor"
      >
        {{ savedCaption }}
      </div>
    </div>
    </div>
  </NodeViewWrapper>
</template>

<style scoped>
.image-block { /* 图片块级外层容器，负责上下留白与水平对齐。 */
  margin: 14px 0; /* 统一图片块的垂直间距。 */
  line-height: 0; /* 消除行内块底部基线空隙，使选框紧贴图片边缘。 */
} /* 外层容器样式结束。 */

.image-frame { /* 紧贴图片边缘的定位容器，承载蓝色选框、四角手柄与上方工具栏。 */
  position: relative; /* 为绝对定位的工具栏与四角圆点提供定位基准。 */
  display: inline-block; /* 宽度随内容或百分比自适应并响应父级对齐。 */
  max-width: 100%; /* 防止超出编辑器正文最大宽度。 */
  vertical-align: top; /* 避免内联块基线偏移。 */
  border-radius: 4px; /* 柔和边角，选中时外框与图片自然贴合。 */
  transition: outline-color 0.12s ease; /* 选中边框显隐平滑过渡。 */
} /* 图片外框样式结束。 */

.image-frame.is-selected { /* 点击选中或拖拽缩放时的蓝色高亮边框。 */
  outline: 1.5px solid var(--brand-primary, #3370ff); /* 复现截图中的细蓝选中框。 */
  outline-offset: 0; /* 边框严丝合缝贴合图片边缘。 */
} /* 选中态样式结束。 */

.image-frame.is-resizing { /* 拖拽缩放期间禁用选中闪烁。 */
  user-select: none; /* 禁止拖动过程中意外选中页面文字。 */
} /* 缩放态样式结束。 */

.image-block .lark-doc-image { /* 覆盖全局图片边距，使边框与圆点精准对齐图片四角。 */
  display: block; /* 消除图片下方行内空隙。 */
  max-width: 100%; /* 保持响应式不溢出。 */
  height: auto; /* 始终维持原始宽高比。 */
  margin: 0; /* 移除全局上下外边距，交由外层容器控制。 */
  border-radius: 4px; /* 与选框圆角保持一致。 */
  cursor: pointer; /* 提示用户可点击选中图片。 */
} /* 图片主体样式结束。 */

.image-block .lark-doc-image.is-scaled { /* 设置了缩放百分比时撑满外框宽度。 */
  width: 100%; /* 与外框百分比宽度完全一致。 */
} /* 缩放图片样式结束。 */

.image-floating-toolbar { /* 图片正上方悬浮操作栏，复现截图中的白色圆角浮层卡片。 */
  position: absolute; /* 相对于图片外框定位。 */
  bottom: calc(100% + 10px); /* 悬浮于图片上边缘上方 10px 处。 */
  left: 50%; /* 水平居中定位起点。 */
  transform: translateX(-50%); /* 向左回退自身半宽实现精准居中。 */
  z-index: 30; /* 浮于正文内容之上。 */
  display: inline-flex; /* 图标按钮横向排列。 */
  align-items: center; /* 按钮与分隔线垂直居中对齐。 */
  gap: 2px; /* 按钮间紧凑间距。 */
  padding: 4px 6px; /* 工具栏内部留白。 */
  border-radius: 8px; /* 柔和卡片圆角。 */
  background-color: var(--bg-surface, #ffffff); /* 适配明暗主题的表面背景色。 */
  border: 1px solid var(--border-color, #e5e6eb); /* 细腻浅灰外边框。 */
  box-shadow: var(--shadow-popup, 0 4px 16px rgba(0, 0, 0, 0.12)); /* 立体浮层阴影。 */
  white-space: nowrap; /* 防止工具栏内按钮换行。 */
  line-height: 1; /* 复位行高。 */
} /* 悬浮工具栏样式结束。 */

.image-toolbar-btn { /* 悬浮工具栏中的单个图标按钮。 */
  display: inline-flex; /* 图标居中布局。 */
  align-items: center; /* 垂直居中。 */
  justify-content: center; /* 水平居中。 */
  width: 30px; /* 固定正方形点击热区宽度。 */
  height: 28px; /* 固定按钮高度。 */
  padding: 0; /* 清除默认按钮内边距。 */
  border: none; /* 无边框。 */
  border-radius: 6px; /* 柔和悬浮高亮圆角。 */
  background: transparent; /* 默认透明背景。 */
  color: var(--text-primary, #1f2329); /* 主图标颜色。 */
  cursor: pointer; /* 手型指针。 */
  transition: background-color 0.12s ease, color 0.12s ease; /* 悬停与选中态平滑切换。 */
} /* 工具栏按钮样式结束。 */

.image-toolbar-btn:hover { /* 工具栏按钮悬停态。 */
  background-color: var(--bg-hover, #f2f3f5); /* 浅灰悬停底色。 */
} /* 按钮悬停样式结束。 */

.image-toolbar-btn.is-active { /* 当前生效的对齐或描述按钮高亮态。 */
  background-color: rgba(51, 112, 255, 0.12); /* 柔和浅蓝选中底色，贴合截图风格。 */
  color: var(--brand-primary, #3370ff); /* 品牌蓝高亮图标。 */
} /* 按钮激活样式结束。 */

.image-toolbar-divider { /* 工具栏分组竖向分隔线。 */
  width: 1px; /* 1px 细线。 */
  height: 16px; /* 与图标高度协调。 */
  margin: 0 4px; /* 左右留白。 */
  background-color: var(--border-color, #e5e6eb); /* 淡灰分隔线颜色。 */
  flex-shrink: 0; /* 防止被压缩。 */
} /* 分隔线样式结束。 */

.image-resize-handle { /* 图片四角缩放圆点手柄公共样式。 */
  position: absolute; /* 绝对定位至图片四个顶点。 */
  width: 10px; /* 圆点直径 10px，便于点击拖动。 */
  height: 10px; /* 圆点高度 10px。 */
  border-radius: 50%; /* 正圆形。 */
  background-color: var(--bg-surface, #ffffff); /* 白底空心视觉效果。 */
  border: 1.5px solid var(--brand-primary, #3370ff); /* 蓝色细描边。 */
  box-sizing: border-box; /* 边框计入宽高，居中更精准。 */
  z-index: 15; /* 高于图片层级。 */
} /* 角点手柄公共样式结束。 */

.handle-nw { /* 左上角手柄。 */
  top: -5px; /* 垂直居中压在顶边。 */
  left: -5px; /* 水平居中压在左边。 */
  cursor: nwse-resize; /* 左上-右下双向缩放光标。 */
} /* 左上角样式结束。 */

.handle-ne { /* 右上角手柄。 */
  top: -5px; /* 垂直居中压在顶边。 */
  right: -5px; /* 水平居中压在右边。 */
  cursor: nesw-resize; /* 右上-左下双向缩放光标。 */
} /* 右上角样式结束。 */

.handle-sw { /* 左下角手柄。 */
  bottom: -5px; /* 垂直居中压在底边。 */
  left: -5px; /* 水平居中压在左边。 */
  cursor: nesw-resize; /* 左下-右上双向缩放光标。 */
} /* 左下角样式结束。 */

.handle-se { /* 右下角手柄。 */
  bottom: -5px; /* 垂直居中压在底边。 */
  right: -5px; /* 水平居中压在右边。 */
  cursor: nwse-resize; /* 右下-左上双向缩放光标。 */
} /* 右下角样式结束。 */

.image-scale-badge { /* 拖动缩放时的实时宽度百分比提示胶囊。 */
  position: absolute; /* 固定在图片右下角内侧。 */
  right: 8px; /* 距右边 8px。 */
  bottom: 8px; /* 距底边 8px。 */
  padding: 3px 8px; /* 紧凑内边距。 */
  border-radius: 999px; /* 胶囊圆角。 */
  background: rgba(31, 35, 41, 0.72); /* 半透明深色背景保证在浅色图片上清晰可见。 */
  color: #ffffff; /* 白色数字文字。 */
  font-size: 12px; /* 小号字号。 */
  line-height: 1.3; /* 紧凑行高。 */
  pointer-events: none; /* 不拦截鼠标移动事件。 */
  z-index: 20; /* 位于图片之上。 */
} /* 百分比胶囊样式结束。 */

.image-caption-row { /* 图片下方描述区域，居中展示。 */
  margin-top: 8px; /* 与图片底部拉开呼吸间距。 */
  line-height: 1.5; /* 恢复正文行高。 */
  text-align: center; /* 按截图样式将图片描述居中展示。 */
} /* 描述行容器样式结束。 */

.image-caption-input { /* 无边框居中的图片描述输入框。 */
  width: 100%; /* 占满当前块宽度以保持居中对称。 */
  max-width: 100%; /* 不超出正文区域。 */
  padding: 2px 6px; /* 轻微留白。 */
  border: none; /* 复现截图中的无边框极简样式。 */
  outline: none; /* 聚焦时不显示生硬外框。 */
  background: transparent; /* 透明底融入文档纸张。 */
  color: var(--text-secondary, #646a73); /* 柔和灰文字色。 */
  font: inherit; /* 继承文档字体。 */
  font-size: 13px; /* 略小于正文的说明字号。 */
  text-align: center; /* 输入内容居中显示。 */
} /* 描述输入框样式结束。 */

.image-caption-input::placeholder { /* 输入框占位提示样式。 */
  color: var(--text-muted, #8f959e); /* 浅灰色“输入图片描述”提示。 */
} /* 占位符样式结束。 */

.image-caption-text { /* 非编辑态展示的已保存图片描述文案。 */
  display: inline-block; /* 仅包裹文字区域便于点击。 */
  max-width: 100%; /* 超长描述自动折行。 */
  padding: 2px 6px; /* 与输入框保持一致的占位高度，切换无跳动。 */
  font-size: 13px; /* 统一说明字号。 */
  color: var(--text-muted, #8f959e); /* 柔和灰文案色。 */
  overflow-wrap: anywhere; /* 长链接或无空格文本自动折行。 */
  cursor: text; /* 提示用户点击即可直接编辑描述。 */
  border-radius: 4px; /* 悬停轻提示圆角。 */
} /* 描述展示文案样式结束。 */

.image-caption-text:hover { /* 悬停已有描述时的轻反馈。 */
  background-color: var(--bg-hover, #f2f3f5); /* 浅灰底提示可点击修改。 */
} /* 描述悬停样式结束。 */
</style>
