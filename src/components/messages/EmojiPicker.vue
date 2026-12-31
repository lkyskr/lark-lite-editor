<script setup lang="ts">
/** 飞书默认表情选择面板；常用区、九列网格和底部真实资源分类，不提供空贴纸包或设置入口。 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'; // 当前分类和面板定位由本组件拥有。
import { FEISHU_EMOJI_LIST, getEmojiById, getEmojiUrl } from '@/features/lan/emojiCatalog'; // 只读取本机打包的默认图案。
import type { LanEmojiItem } from '@/types/emoji'; // 选择事件只提交白名单图案。

const props = defineProps<{
  commonIds: string[]; // 父级持有的本机常用编号，最多十八项。
  trigger: HTMLElement | null; // 打开面板的按钮，供外点判断与键盘回焦。
}>(); // 面板不直接保存使用统计或修改草稿。
const emit = defineEmits<{
  (event: 'select', emoji: LanEmojiItem): void; // 用户确认一个实际图案后由父级插入草稿。
  (event: 'close'): void; // 外部点击或 Escape 请求关闭当前面板。
}>();

const currentCategory = ref<'all' | 'symbol'>('all'); // 首次打开显示完整默认包，底部爱心仅是已有符号快捷分类。
const panelRef = ref<HTMLDivElement | null>(null); // 测量弹层并判断点击是否在内部。
const scrollRef = ref<HTMLDivElement | null>(null); // 常用区和默认区一起滚动，底部分类栏固定。
const horizontalShift = ref(0); // 面板超出屏幕左右边界时的修正量，单位逻辑像素。
const defaultIcon = FEISHU_EMOJI_LIST.find((emoji) => emoji.name === '微笑')!; // emoji 为固定索引项；默认分类使用本套真实小黄脸。
const symbolIcon = FEISHU_EMOJI_LIST.find((emoji) => emoji.name === '爱心')!; // emoji 为固定索引项；符号分类使用同套爱心原图。

/** 无参数派生回调；将父级常用编号映射到现有图案，忽略过期编号。 */
const commonList = computed(() => props.commonIds.map(getEmojiById).filter(isKnownEmoji)); // 不让无效缓存产生空图片按钮。
/** 无参数派生回调；默认页保留整个包，符号页只筛选已经存在的图案。 */
const visibleList = computed(() => currentCategory.value === 'all'
  ? FEISHU_EMOJI_LIST : FEISHU_EMOJI_LIST.filter(isSymbolEmoji)); // 不从网络追加其他风格的资源。

/** emoji 为按编号查询的候选；返回是否存在可信条目，无副作用。 */
function isKnownEmoji(emoji: LanEmojiItem | undefined): emoji is LanEmojiItem {
  return Boolean(emoji); // 只对可能不存在的索引结果做类型收窄。
}
/** emoji 为固定索引项；返回是否属于图案符号分类，不修改列表。 */
function isSymbolEmoji(emoji: LanEmojiItem): boolean {
  return emoji.category === 'symbol'; // 分类信息由固定来源导入阶段生成。
}

/** category 为真实分类；切换时回到该页顶部，无返回值，不修改常用统计。 */
function handleSelectCategory(category: 'all' | 'symbol'): void {
  currentCategory.value = category; // 更新当前分类高亮。
  if (scrollRef.value) { // 面板挂载后可以同步复位滚动位置。
    scrollRef.value.scrollTop = 0; // 新分类从标题开始，避免沿用旧滚动偏移。
  }
}

/** 无参数；在布局稳定后将面板限制在当前视口内，返回完成 Promise，卸载后不再更新。 */
async function positionPanel(): Promise<void> {
  await nextTick(); // 等待面板和当前输入工具位置更新。
  const panel = panelRef.value; // 获取当前存活面板。
  if (!panel) { // 异步等待期间可能已经关闭。
    return; // 不在卸载后写入定位状态。
  }
  const rect = panel.getBoundingClientRect(); // 包含上一轮修正的真实边界。
  const left = rect.left - horizontalShift.value; // 还原不带修正时的左边缘。
  const right = left + rect.width; // 还原不带修正时的右边缘。
  const margin = 12; // 与屏幕左右边界保留的安全距离，单位逻辑像素。
  horizontalShift.value = left < margin ? margin - left
    : right > window.innerWidth - margin ? window.innerWidth - margin - right : 0; // 只修正可见性，不影响聊天布局。
}

/** event 为全局指针按下；只在面板与来源按钮以外关闭，不阻止用户原来的点击动作。 */
function handleOutsidePointer(event: PointerEvent): void {
  const target = event.target as Node | null; // 指针实际落点，供包含关系检查。
  if (target && !panelRef.value?.contains(target) && !props.trigger?.contains(target)) { // 来源按钮由父级负责开关。
    emit('close'); // 不阻止后续按钮、输入框或聊天操作。
  }
}

/** event 为当前按键；Escape 关闭面板，焦点在面板内部时回到来源按钮，无返回值。 */
function handleEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.defaultPrevented) { // 原输入框已处理的 Escape 不重复消费。
    return; // 其他按键继续走既有输入或原生按钮行为。
  }
  if (panelRef.value?.contains(document.activeElement)) { // 仅当用户正在面板内键盘操作时回焦。
    props.trigger?.focus(); // 不抢走仍在输入正文时的光标。
  }
  emit('close'); // 请求父级卸载，监听在卸载回调中释放。
  event.preventDefault(); // 标记已经处理当前面板的退出动作。
}

/** 无参数挂载回调；完成初次定位并注册仅在面板打开期间存在的监听。 */
onMounted(() => {
  void positionPanel(); // 首次显示时修正窄窗口中的水平溢出。
  window.addEventListener('resize', positionPanel); // 窗口改变后重新测量真实锚点。
  document.addEventListener('pointerdown', handleOutsidePointer, true); // 不需要长期全局表情监听。
  document.addEventListener('keydown', handleEscape); // 面板内外均可用 Escape 关闭。
});
/** 无参数卸载回调；关闭或离开聊天后清理全部面板监听。 */
onBeforeUnmount(() => {
  window.removeEventListener('resize', positionPanel); // 不保留窗口变化监听。
  document.removeEventListener('pointerdown', handleOutsidePointer, true); // 不影响后续页面的点击。
  document.removeEventListener('keydown', handleEscape); // 避免重复挂载后叠加 Escape 处理。
});
</script>

<template>
  <div
    ref="panelRef"
    class="lan-emoji-popover"
    role="dialog"
    aria-label="表情选择"
    :style="{ transform: `translateX(${horizontalShift}px)` }"
  >
    <div ref="scrollRef" class="lan-emoji-scroll">
      <section v-if="commonList.length" class="lan-emoji-section" aria-label="最常使用">
        <div class="lan-emoji-section-title">最常使用</div>
        <div class="lan-emoji-grid">
          <button
            v-for="emoji in commonList"
            :key="emoji.id"
            type="button"
            class="lan-emoji-btn"
            :title="emoji.name"
            :aria-label="emoji.name"
            @click="emit('select', emoji)"
          >
            <img
              :src="getEmojiUrl(emoji)"
              alt=""
              :draggable="false"
            />
          </button>
        </div>
      </section>
      <section class="lan-emoji-section" :aria-label="currentCategory === 'all' ? '默认表情' : '图案与符号'">
        <div class="lan-emoji-section-title">{{ currentCategory === 'all' ? '默认表情' : '图案与符号' }}</div>
        <div class="lan-emoji-grid">
          <button
            v-for="emoji in visibleList"
            :key="emoji.id"
            type="button"
            class="lan-emoji-btn"
            :title="emoji.name"
            :aria-label="emoji.name"
            @click="emit('select', emoji)"
          >
            <img
              :src="getEmojiUrl(emoji)"
              alt=""
              :draggable="false"
              loading="lazy"
            />
          </button>
        </div>
      </section>
    </div>
    <!-- 底栏只放已有资源分类，不显示没有实现的贴纸添加、贴纸包或设置入口。 -->
    <div class="lan-emoji-tabs" role="tablist" aria-label="表情分类">
      <button
        type="button"
        role="tab"
        :class="['lan-emoji-tab', { 'is-active': currentCategory === 'all' }]"
        :aria-selected="currentCategory === 'all'"
        aria-label="默认表情"
        title="默认表情"
        @click="handleSelectCategory('all')"
      >
        <img
          :src="getEmojiUrl(defaultIcon)"
          alt=""
          :draggable="false"
        />
      </button>
      <button
        type="button"
        role="tab"
        :class="['lan-emoji-tab', { 'is-active': currentCategory === 'symbol' }]"
        :aria-selected="currentCategory === 'symbol'"
        aria-label="图案与符号"
        title="图案与符号"
        @click="handleSelectCategory('symbol')"
      >
        <img
          :src="getEmojiUrl(symbolIcon)"
          alt=""
          :draggable="false"
        />
      </button>
    </div>
  </div>
</template>

<style scoped>
.lan-emoji-popover {
  position: absolute; /* 从原有表情按钮向上弹出，不占用输入条布局。 */
  right: 0; /* 默认与按钮右边缘对齐，再按视口修正。 */
  bottom: calc(100% + 8px); /* 与输入工具留出小间隔。 */
  width: 416px; /* 与参考截图的面板比例一致。 */
  max-width: calc(100vw - 24px); /* 小窗口中不超出左右安全边界。 */
  height: 400px; /* 常用、默认网格和固定底栏的整体高度。 */
  max-height: calc(100vh - 100px); /* 矮窗口中保留标题和输入区域。 */
  display: flex; /* 内容区滚动，底栏保持固定。 */
  flex-direction: column; /* 按参考图从上到下排列。 */
  overflow: hidden; /* 维持浮层的完整圆角边缘。 */
  border: 1px solid var(--border-color); /* 与应用主题保持一致。 */
  border-radius: 8px; /* 使用截图中的轻量圆角。 */
  background: var(--bg-surface); /* 图案不叠加其他背景或混用字体 Emoji。 */
  box-shadow: var(--shadow-popup); /* 表情面板浮于聊天内容之上。 */
  z-index: 60; /* 高于消息工具，但不覆盖独立模态确认。 */
}
.lan-emoji-scroll {
  flex: 1; /* 使用底栏以外的可用高度。 */
  min-height: 0; /* 允许在有限高度中出现内部滚动。 */
  overflow-y: auto; /* 143 个默认表情在同一内容区中向下浏览。 */
  padding: 8px 10px 10px; /* 与截图一致，网格靠近边缘而不拥挤。 */
}
.lan-emoji-section + .lan-emoji-section {
  margin-top: 10px; /* 常用区与默认区之间有明确分组间隔。 */
}
.lan-emoji-section-title {
  margin: 0 2px 6px; /* 标题稍微内缩，对齐图案视觉边缘。 */
  font-size: 12px; /* 分组标题使用辅助字号。 */
  line-height: 18px; /* 与九列表情行保持协调节奏。 */
  color: var(--text-secondary); /* 明暗主题中均保持次级显示。 */
}
.lan-emoji-grid {
  display: grid; /* 固定参考图的九列网格。 */
  grid-template-columns: repeat(9, minmax(0, 1fr)); /* 收窄面板时每列等比例分配空间。 */
  column-gap: 3px; /* 同一行图案有轻量分隔。 */
}
.lan-emoji-btn {
  display: flex; /* 小图案在点击区域内居中。 */
  align-items: center; /* 每行垂直中心一致。 */
  justify-content: center; /* 默认、手势和文字图案都横向居中。 */
  width: 100%; /* 占满各自网格列。 */
  height: 36px; /* 与参考图中的表情行距一致。 */
  padding: 0; /* 不叠加浏览器默认按钮留白。 */
  border: none; /* 不为每张图案画小边框。 */
  border-radius: 5px; /* 悬停反馈轻微圆角。 */
  background: transparent; /* 保留原 PNG 透明底。 */
  cursor: pointer; /* 只有真实资源可以选择。 */
}
.lan-emoji-btn img,
.lan-emoji-tab img {
  width: 24px; /* 与截图中约三十六物理像素的图案比例一致。 */
  height: 24px; /* 方形等比显示，不改变原画。 */
  object-fit: contain; /* 文字表情同样完整显示。 */
  pointer-events: none; /* 图案不抢走按钮点击或产生独立拖动。 */
}
.lan-emoji-btn:hover,
.lan-emoji-btn:focus-visible {
  background: var(--bg-hover); /* 提示当前可选图案，不改变其色彩。 */
}
.lan-emoji-btn:focus-visible,
.lan-emoji-tab:focus-visible {
  outline: 2px solid var(--brand-primary); /* 键盘选取时保留可见焦点。 */
  outline-offset: -2px; /* 焦点不扩大网格或底栏尺寸。 */
}
.lan-emoji-tabs {
  display: flex; /* 底部图案分类横向排列。 */
  flex: none; /* 内容滚动不能压缩底栏。 */
  height: 38px; /* 与参考图底部分类条比例一致。 */
  border-top: 1px solid var(--border-color); /* 与滚动区作轻量分隔。 */
  background: var(--bg-sidebar); /* 分类条采用主题浅灰或暗灰背景。 */
}
.lan-emoji-tab {
  display: flex; /* 分类图标在按钮中心显示。 */
  align-items: center; /* 垂直居中。 */
  justify-content: center; /* 水平居中。 */
  width: 46px; /* 与截图分类入口的宽度相近。 */
  height: 100%; /* 占满底栏高度。 */
  padding: 0; /* 不增加无意义边距。 */
  border: none; /* 图案分类使用平面按钮。 */
  background: transparent; /* 未选中时透出底栏底色。 */
  cursor: pointer; /* 只提供可实际筛选的分类。 */
}
.lan-emoji-tab.is-active {
  background: var(--bg-surface); /* 当前分类用白色或暗色表面突出。 */
}
</style>
