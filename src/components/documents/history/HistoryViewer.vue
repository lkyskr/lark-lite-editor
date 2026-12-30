<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'; // 引入 Vue 组合式 API
import { ArrowLeft, BookmarkPlus, HelpCircle } from 'lucide-vue-next'; // 引入 Lucide 图标
import type { DocVersionItem } from '../../../types/document'; // 引入历史版本类型
import { fetchVersionDetailApi, type VersionSummary } from '../../../api/documentApi'; // 仅为选中条目获取正文。
import { buildVersionDiff, type VersionDiffResult } from '../../../features/documents/history/versionDiff'; // 引入版本差异对比算法（M03）

const props = defineProps<{ // 声明全屏历史记录视图属性
  hasOlder: boolean; // 是否提供翻页入口。
  versions: VersionSummary[]; // 按时间倒序排列的历史版本列表（第 0 项为当前最新版本）
  isLoading: boolean; // 列表加载态
  isRestoring: boolean; // 还原操作执行中状态
}>(); // Props 结束

const emit = defineEmits<{ // 声明向 App 派发的事件
  (e: 'older'): void; // 请求追加旧页。
  (e: 'close'): void; // 点击左上角返回文档
  (e: 'restore', version: DocVersionItem): void; // 点击还原此历史记录
  (e: 'save-manual-version'): void; // 点击另存为命名版本
}>(); // Emits 结束

const selectedVersionId = ref<string>(''); // 当前右侧选中的历史版本 ID
const showChanges = ref(true); // 右下角“显示更改”开关（默认开启，还原飞书体验）
const activeChangeIndex = ref(0); // 当前聚焦的编辑记录变更下标（0-based）
const previewScrollRef = ref<HTMLDivElement | null>(null); // 中间预览区滚动容器引用

watch( // 当版本列表更新或首次打开时默认选中最新一条
  () => props.versions, // 监听版本数组
  (list) => { // 回调
    if (list.length === 0) { // 空列表清空选中
      selectedVersionId.value = ''; // 置空
      return; // 退出
    } // 空列表判断结束
    if (!selectedVersionId.value || !list.some((v) => v.id === selectedVersionId.value)) { // 未选中或已失效时默认选首条
      selectedVersionId.value = list[0].id; // 选中最新版本
    } // 默认选中结束
  }, // 回调结束
  { immediate: true }, // 立即执行一次
); // watch 结束

const selectedIndex = computed<number>(() => { // 计算当前选中版本在倒序列表中的下标
  return props.versions.findIndex((v) => v.id === selectedVersionId.value); // 查找下标
}); // selectedIndex 结束

const selectedVersion = ref<DocVersionItem | null>(null); // 当前预览的完整记录。
const previousVersion = ref<DocVersionItem | null>(null); // 仅对比时加载更早的记录。
const detailStatus = ref(''); // 加载或失败提示。
watch([() => props.versions[selectedIndex.value], showChanges], async ([item, compare], _old, cleanup) => {
  selectedVersion.value = null; // 切换时不允许误还原上次选中的版本。
  previousVersion.value = null;
  if (!item) return; // 还没有摘要。
  const controller = new AbortController(); // 快速选择或卸载时终止旧请求。
  cleanup(() => controller.abort());
  detailStatus.value = '加载版本正文中…';
  try {
    const result = await fetchVersionDetailApi(item, compare, controller.signal);
    if (controller.signal.aborted) return; // 只接受当前选择的响应。
    selectedVersion.value = result.version;
    previousVersion.value = result.previous;
    detailStatus.value = ''; // 显示完成的预览。
  } catch {
    if (!controller.signal.aborted) detailStatus.value = '读取失败，请重新选择版本'; // 取消时保持静默。
  }
}, { immediate: true }); // 打开即读取首条。


const isLatestSelected = computed<boolean>(() => selectedIndex.value === 0); // 判断是否选中了最新版本（下标 0）

const diffResult = computed<VersionDiffResult | null>(() => { // 计算当前选中版本相对于上一版本的差异树
  if (!selectedVersion.value) return null; // 无版本返回空
  return buildVersionDiff(
    previousVersion.value ? { title: previousVersion.value.title, content: previousVersion.value.content } : null, // 更早基线
    { title: selectedVersion.value.title, content: selectedVersion.value.content }, // 当前查看版本
  ); // 返回差异树
}); // diffResult 结束

const totalChanges = computed<number>(() => diffResult.value?.totalChanges ?? 0); // 当前版本变更总数

const shouldRenderDiff = computed<boolean>(() => { // 是否在中间画布渲染差异高亮模式
  return showChanges.value && Boolean(previousVersion.value) && totalChanges.value > 0; // 开启开关且存在变更时展示差异
}); // shouldRenderDiff 结束

watch([selectedVersionId, showChanges], () => { // 切换版本或开关时重置变更焦点到第一项
  activeChangeIndex.value = 0; // 回到第一处变更
  void scrollToActiveChange(); // 尝试滚动到第一处变更
}); // watch 结束

/**
 * 将中间预览区平滑滚动至当前聚焦的第 activeChangeIndex 处变更片段
 */
async function scrollToActiveChange(): Promise<void> { // 定义变更滚动定位函数
  await nextTick(); // 等待差异 DOM 渲染完成
  if (!shouldRenderDiff.value || !previewScrollRef.value) return; // 非差异模式跳过
  const el = previewScrollRef.value.querySelector(`[data-change-index="${activeChangeIndex.value}"]`); // 查找目标变更元素
  if (el instanceof HTMLElement) { // 找到时平滑居中滚动
    el.scrollIntoView({ behavior: 'smooth', block: 'center' }); // 居中滚动
  } // 判空结束
} // 滚动定位函数结束

/**
 * 切换至上一项或下一项编辑记录变更（对应顶部“上一项 / 下一项”按钮）
 */
function navigateChange(delta: 1 | -1): void { // 定义变更导航函数
  const next = activeChangeIndex.value + delta; // 计算目标下标
  if (next < 0 || next >= totalChanges.value) return; // 越界保护
  activeChangeIndex.value = next; // 更新当前聚焦项
  void scrollToActiveChange(); // 滚动定位
} // 变更导航结束

/**
 * 格式化时间轴条目时间（例如：12月29日 18:22）
 */
function formatVersionTime(ts: number): string { // 定义时间格式化函数
  const d = new Date(ts); // 构造日期对象
  const pad = (n: number) => String(n).padStart(2, '0'); // 两位补零
  return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`; // 返回飞书同款月日时分格式
} // 格式化结束

/**
 * 计算按月份分组的标题（当月显示“本月”，同年显示“X月”，跨年显示“YYYY年X月”）
 */
function getMonthGroupLabel(ts: number): string { // 定义月份分组标签函数
  const now = new Date(); // 当前日期
  const d = new Date(ts); // 目标日期
  if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()) return '本月'; // 当月返回“本月”
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月`; // 同年返回“X月”
  return `${d.getFullYear()}年${d.getMonth() + 1}月`; // 跨年带年份
} // 分组标签函数结束

/**
 * 按月份分组组装右侧历史记录时间轴
 */
const groupedVersions = computed<Array<{ label: string; items: Array<{ version: VersionSummary; isLatest: boolean }> }>>(() => { // 定义按月分组计算属性
  const groups: Array<{ label: string; items: Array<{ version: VersionSummary; isLatest: boolean }> }> = []; // 分组数组
  const map = new Map<string, { label: string; items: Array<{ version: VersionSummary; isLatest: boolean }> }>(); // 快速查找表

  props.versions.forEach((version, index) => { // 遍历全部倒序版本
    const label = getMonthGroupLabel(version.createdAt); // 计算所属月份组
    let group = map.get(label); // 查找分组
    if (!group) { // 新月份组
      group = { label, items: [] }; // 创建分组
      map.set(label, group); // 存入映射
      groups.push(group); // 保持倒序推入数组
    } // 分组创建结束
    group.items.push({ version, isLatest: index === 0 }); // 加入当前月份组
  }); // 遍历结束

  return groups; // 返回分组结果
}); // groupedVersions 结束

/**
 * 点击顶部“还原此历史记录”按钮
 */
function handleRestoreClick(): void { // 定义还原按钮点击函数
  if (!selectedVersion.value || isLatestSelected.value || props.isRestoring) return; // 最新版本或还原中不可点
  emit('restore', selectedVersion.value); // 通知上层执行带自动保护的还原
} // 点击处理结束
</script>

<template>
  <div class="history-viewer-shell" role="dialog" aria-modal="true" aria-label="文档历史记录">
    <header class="history-topbar">
      <div class="history-topbar-left">
        <button type="button" class="history-back-btn" @click="emit('close')">
          <ArrowLeft :size="16" />
          <span>返回文档</span>
        </button>
      </div>

      <div class="history-topbar-center">
        <div class="history-restore-wrap">
          <button
            type="button"
            :class="['history-restore-btn', { 'is-disabled': isLatestSelected || isRestoring }]"
            :disabled="isLatestSelected || isRestoring"
            @click="handleRestoreClick"
          >
            {{ isRestoring ? '正在还原...' : '还原此历史记录' }}
          </button>
          <div v-if="isLatestSelected" class="history-latest-tooltip">
            当前已是最新版本，无需还原，请查看更早的历史记录以找回之前版本
          </div>
        </div>
      </div>

      <div class="history-topbar-right">
        <template v-if="shouldRenderDiff && totalChanges > 0">
          <span class="history-change-counter">编辑记录 <strong>{{ activeChangeIndex + 1 }}/{{ totalChanges }}</strong></span>
          <button
            type="button"
            class="history-nav-btn"
            :disabled="activeChangeIndex <= 0"
            @click="navigateChange(-1)"
          >
            上一项
          </button>
          <button
            type="button"
            class="history-nav-btn is-primary"
            :disabled="activeChangeIndex >= totalChanges - 1"
            @click="navigateChange(1)"
          >
            下一项
          </button>
        </template>
      </div>
    </header>

    <div class="history-main-body">
      <main ref="previewScrollRef" class="history-preview-stage">
        <div v-if="isLoading" class="history-empty-state">正在加载历史记录...</div>
        <div v-else-if="!selectedVersion" class="history-empty-state">{{ detailStatus || '暂无历史记录' }}</div>
        <article v-else class="history-doc-paper">
          <template v-if="shouldRenderDiff && diffResult">
            <h1 class="history-doc-title">
              <template v-for="(seg, sIdx) in diffResult.titleSegments" :key="`t-${sIdx}`">
                <span v-if="seg.type === 'equal'">{{ seg.text }}</span>
                <span
                  v-else
                  :data-change-index="seg.changeIndex"
                  :class="[
                    'history-diff-inline',
                    seg.type === 'delete' ? 'is-delete' : 'is-add',
                    { 'is-focused': seg.changeIndex === activeChangeIndex },
                  ]"
                >
                  <span v-if="seg.changeIndex === activeChangeIndex" class="history-diff-tag">
                    本地编辑 {{ seg.type === 'delete' ? '删除' : '添加' }}
                  </span>
                  {{ seg.text }}
                </span>
              </template>
            </h1>

            <div class="history-diff-body">
              <div
                v-for="(block, bIdx) in diffResult.blocks"
                :key="`b-${bIdx}`"
                :class="['history-diff-block', { 'is-heading': block.kind === 'heading', 'has-change': block.hasChange }]"
              >
                <template v-for="(seg, sIdx) in block.segments" :key="`b-${bIdx}-s-${sIdx}`">
                  <span v-if="seg.type === 'equal'">{{ seg.text }}</span>
                  <span
                    v-else
                    :data-change-index="seg.changeIndex"
                    :class="[
                      'history-diff-inline',
                      seg.type === 'delete' ? 'is-delete' : 'is-add',
                      { 'is-focused': seg.changeIndex === activeChangeIndex },
                    ]"
                  >
                    <span v-if="seg.changeIndex === activeChangeIndex" class="history-diff-tag">
                      本地编辑 {{ seg.type === 'delete' ? '删除' : '添加' }}
                    </span>
                    {{ seg.text }}
                  </span>
                </template>
              </div>
            </div>
          </template>

          <template v-else>
            <h1 class="history-doc-title">
              <span>{{ selectedVersion.title || '无标题文档' }}</span>
            </h1>
            <div class="lark-prosemirror-content history-rich-preview" v-html="selectedVersion.content" />
          </template>
        </article>
      </main>

      <aside class="history-timeline-panel">
        <div class="history-timeline-header">
          <div class="history-timeline-title">
            <span>历史记录</span>
            <span class="history-help-icon" title="编辑文档时自动生成快照，也可点击右侧按钮手动另存为命名版本；还原前会自动保留当前版本。">
              <HelpCircle :size="14" />
            </span>
          </div>
          <button type="button" class="topbar-action-btn" title="将当前文档另存为命名版本" @click="emit('save-manual-version')">
            <BookmarkPlus :size="13" />
            <span>另存版本</span>
          </button>
        </div>

        <div class="history-timeline-scroll">
          <div v-for="group in groupedVersions" :key="group.label" class="history-month-group">
            <div class="history-month-label">{{ group.label }}</div>
            <div
              v-for="entry in group.items"
              :key="entry.version.id"
              :class="['history-timeline-item', { 'is-selected': entry.version.id === selectedVersionId }]"
              @click="selectedVersionId = entry.version.id"
            >
              <div class="history-item-time">{{ formatVersionTime(entry.version.createdAt) }}</div>
              <div v-if="entry.version.versionName" class="history-item-badge">
                命名版本 · {{ entry.version.versionName }}
              </div>
              <div class="history-item-summary">
                {{ entry.isLatest ? '最近更新' : (entry.version.summary || '更新了文档') }}
              </div>
              <div class="history-item-author">
                <span class="history-author-dot" />
                <span>本地编辑</span>
              </div>
            </div>
          </div>
        </div>

        <button v-if="hasOlder" type="button" class="topbar-action-btn" :disabled="isLoading" @click="emit('older')">加载更早版本</button>
        <div class="history-timeline-footer">
          <span>显示更改</span>
          <button
            type="button"
            role="switch"
            :aria-checked="showChanges"
            :class="['history-switch', { 'is-on': showChanges }]"
            @click="showChanges = !showChanges"
          >
            <span class="history-switch-thumb" />
          </button>
        </div>
      </aside>
    </div>
  </div>
</template>
