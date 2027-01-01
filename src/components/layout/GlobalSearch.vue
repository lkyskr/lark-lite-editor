<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'; // 弹窗拥有焦点和键盘生命周期。
import { Search, X, SlidersHorizontal, Trash2 } from 'lucide-vue-next'; // 搜索和清空操作图标。
import type { GlobalSearchResult } from '@/types/globalSearch'; // 跨模块定位信息。
import { useGlobalSearch } from '@/features/search/useGlobalSearch'; // 复用领域搜索状态。

const props = defineProps<{ items: GlobalSearchResult[] }>(); // 父层提供当前联系人、群组和任务摘要。
const emit = defineEmits<{
  (event: 'close'): void; // 关闭后交还原页面焦点。
  (event: 'select', result: GlobalSearchResult, keyword: string): void; // 目标定位由应用层处理。
}>(); // 组件不直接切换工作区。
const { query, category, titleOnly, exact, results, loading, error, hasMore, search } = useGlobalSearch(() => props.items); // 每次使用当前本地数据。
const dialog = ref<HTMLDialogElement | null>(null); // 原生焦点约束容器。
const input = ref<HTMLInputElement | null>(null); // 首次打开聚焦输入。
const active = ref(0); // 键盘选择下标。
const filters = ref(false); // 额外筛选显隐。
const categories = ['消息', '云文档', '联系人', '群组', '文件', '任务']; // 六个已有业务类别。
const history = ref<string[]>(readHistory()); // 每个实例本地保存最近查询。
const previousFocus = document.activeElement as HTMLElement | null; // 关闭后恢复来源控件。
/** 无参数，读取最多十条合法历史，存储受限时返回空列表。 */
function readHistory(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem('flynote_search_history') || '[]'); // 本地外部数据边界。
    return Array.isArray(saved) ? saved.filter((item) => typeof item === 'string').slice(0, 10) : []; // 只接收关键词。
  } catch {
    return []; // 损坏缓存不影响搜索。
  }
}
/** 无参数，保存本实例历史，失败时仍可继续检索。 */
function saveHistory(): void {
  try {
    localStorage.setItem('flynote_search_history', JSON.stringify(history.value)); // 与 A/B 配置分别存储。
  } catch { /* 存储受限时本次会话仍保留历史。 */ }
}
/** row 为已命中的记录，保存关键词并交给父层定位。 */
function select(row: GlobalSearchResult): void {
  const term = query.value.trim(); // 过滤空查询。
  if (term) {
    history.value = [term, ...history.value.filter((word) => word !== term)].slice(0, 10); // 去重并限制条数。
    saveHistory(); // 仅实际选择后记录。
  }
  emit('select', row, term); // 父层核验目标并导航。
}
/** 无参数，显示首页常用会话或查询结果。 */
const visible = computed(() => query.value.trim() || category.value
  ? results.value : props.items.filter((item) => item.category === '群组').slice(0, 5)); // 首页只展示实际群聊。
/** 无参数，异步结果或筛选变化时重置键盘位置。 */
watch(visible, () => {
  active.value = 0; // 避免旧列表下标越界。
});
/** event 为输入框按键，支持输入法、上下选择和确认。 */
async function keydown(event: KeyboardEvent): Promise<void> {
  if (event.isComposing || !visible.value.length) {
    return; // 输入法确认由输入控件处理。
  }
  if (event.key === 'Enter') {
    select(visible.value[Math.min(active.value, visible.value.length - 1)]!); // 选择当前有效行。
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault(); // 防止移动输入光标。
    active.value = (active.value + (event.key === 'ArrowDown' ? 1 : -1) + visible.value.length) % visible.value.length; // 首尾循环。
    await nextTick(); // 等待高亮行更新。
    dialog.value?.querySelector('.search-result.is-active')?.scrollIntoView({ block: 'nearest' }); // 让当前结果可见。
  }
}
/** 无参数，挂载后约束焦点并聚焦搜索。 */
onMounted(() => {
  dialog.value?.showModal(); // Escape 使用原生 cancel 事件。
  input.value?.focus(); // 可直接输入关键词。
});
/** 无参数，关闭后恢复来源焦点。 */
onBeforeUnmount(() => {
  dialog.value?.close(); // 释放原生模态层。
  previousFocus?.focus(); // 返回打开搜索的位置。
});
</script>

<template>
  <dialog ref="dialog" class="app-search" aria-label="全局搜索" @cancel.prevent="emit('close')">
    <div class="search-top">
      <div class="search-line">
        <label class="search-field">
          <Search :size="18" />
          <input ref="input" v-model="query" placeholder="搜索关键词" aria-label="全局搜索关键词" @input="active = 0" @keydown="keydown" />
        </label>
        <button type="button" aria-label="关闭搜索" @click="emit('close')"><X :size="19" /></button>
      </div>
      <div class="search-categories">
        <button v-for="name in categories" :key="name" type="button" :aria-pressed="category === name" @click="category = category === name ? '' : name; active = 0">{{ name }}</button>
        <button type="button" class="search-filter" :aria-expanded="filters" @click="filters = !filters"><SlidersHorizontal :size="15" />筛选</button>
      </div>
      <div v-if="filters" class="search-categories">
        <label><input v-model="exact" type="checkbox" />精确匹配</label>
        <label><input v-model="titleOnly" type="checkbox" />仅标题或名称</label>
      </div>
    </div>
    <div class="search-body">
      <template v-if="!query.trim() && !category">
        <div v-if="history.length" class="search-history">
          <div class="search-line"><span>搜索历史</span><button type="button" aria-label="清空搜索历史" @click="history = []; saveHistory()"><Trash2 :size="15" /></button></div>
          <div class="search-categories"><button v-for="word in history" :key="word" type="button" @click="query = word">{{ word }}</button></div>
        </div>
        <p>常用</p>
      </template>
      <p v-if="loading" role="status">正在搜索…</p>
      <div v-if="error" role="alert">{{ error }}<button type="button" @click="search()">重试</button></div>
      <button v-for="(row, index) in visible" :key="row.category + row.id" type="button" :class="['search-result', { 'is-active': active === index }]" @mouseenter="active = index" @click="select(row)">
        <span class="search-badge">{{ row.category.slice(0, 1) }}</span>
        <span class="search-summary"><span>{{ row.title || '无标题' }}</span><small>{{ row.detail }}</small></span>
        <small>{{ row.category }}</small>
      </button>
      <p v-if="!loading && !error && !visible.length">暂无匹配结果</p>
      <button v-if="hasMore && (!category || category === '云文档')" type="button" :disabled="loading" @click="search(true)">加载更多文档</button>
    </div>
    <div class="search-foot">↑↓ 移动光标　　↵ 选择条目　　Esc 退出搜索</div>
  </dialog>
</template>

<style scoped>
.app-search {
  width:min(1040px,94vw); /* 宽版全局搜索弹窗。 */
  height:min(936px,90vh); /* 宽版全局搜索弹窗。 */
  margin:auto; /* 宽版全局搜索弹窗。 */
  padding:0; /* 宽版全局搜索弹窗。 */
  border:0; /* 宽版全局搜索弹窗。 */
  border-radius:12px; /* 宽版全局搜索弹窗。 */
  display:flex; /* 宽版全局搜索弹窗。 */
  flex-direction:column; /* 宽版全局搜索弹窗。 */
  background:var(--bg-sidebar); /* 宽版全局搜索弹窗。 */
  color:var(--text-primary); /* 宽版全局搜索弹窗。 */
  box-shadow:var(--shadow-popup); /* 宽版全局搜索弹窗。 */
}
.app-search::backdrop {
  background:color-mix(in srgb,var(--text-primary) 26%,transparent); /* 遮罩区分当前窗口。 */
}
.search-top {
  padding:20px; /* 固定顶部工具。 */
  background:var(--bg-surface); /* 固定顶部工具。 */
}
.search-line {
  display:flex; /* 输入框和关闭按钮同排。 */
  align-items:center; /* 输入框和关闭按钮同排。 */
  justify-content:space-between; /* 输入框和关闭按钮同排。 */
  gap:12px; /* 输入框和关闭按钮同排。 */
}
.search-field {
  display:flex; /* 圆角输入框。 */
  align-items:center; /* 圆角输入框。 */
  gap:9px; /* 圆角输入框。 */
  flex:1; /* 圆角输入框。 */
  border:1px solid var(--border-color); /* 圆角输入框。 */
  border-radius:24px; /* 圆角输入框。 */
  padding:0 15px; /* 圆角输入框。 */
  height:40px; /* 圆角输入框。 */
  color:var(--text-muted); /* 圆角输入框。 */
}
.search-field input {
  width:100%; /* 输入占满剩余空间。 */
  border:0; /* 输入占满剩余空间。 */
  outline:none; /* 输入占满剩余空间。 */
  background:transparent; /* 输入占满剩余空间。 */
  color:var(--text-primary); /* 输入占满剩余空间。 */
  font-size:16px; /* 输入占满剩余空间。 */
}
.app-search button {
  border:0; /* 原生按钮统一主题。 */
  background:transparent; /* 原生按钮统一主题。 */
  color:inherit; /* 原生按钮统一主题。 */
  cursor:pointer; /* 原生按钮统一主题。 */
  font:inherit; /* 原生按钮统一主题。 */
}
.search-categories {
  display:flex; /* 类别随宽度换行。 */
  align-items:center; /* 类别随宽度换行。 */
  flex-wrap:wrap; /* 类别随宽度换行。 */
  gap:8px; /* 类别随宽度换行。 */
  margin-top:10px; /* 类别随宽度换行。 */
}
.search-categories button {
  padding:7px 12px; /* 胶囊标签。 */
  border-radius:20px; /* 胶囊标签。 */
  background:var(--bg-sidebar); /* 胶囊标签。 */
}
.search-categories button[aria-pressed=true] {
  background:var(--bg-active); /* 突出当前分类。 */
  color:var(--brand-primary); /* 突出当前分类。 */
}
.search-categories .search-filter {
  margin-left:auto; /* 筛选位于右侧。 */
  display:flex; /* 筛选位于右侧。 */
  align-items:center; /* 筛选位于右侧。 */
  gap:5px; /* 筛选位于右侧。 */
}
.search-body {
  flex:1; /* 结果区域独立滚动。 */
  min-height:0; /* 结果区域独立滚动。 */
  overflow:auto; /* 结果区域独立滚动。 */
  padding:16px 12px; /* 结果区域独立滚动。 */
}
.search-body p,.search-history {
  margin:4px 8px 16px; /* 辅助内容留白。 */
  color:var(--text-secondary); /* 辅助内容留白。 */
}
.search-result {
  display:flex; /* 结果整行点击。 */
  align-items:center; /* 结果整行点击。 */
  gap:12px; /* 结果整行点击。 */
  width:100%; /* 结果整行点击。 */
  padding:10px 8px; /* 结果整行点击。 */
  text-align:left; /* 结果整行点击。 */
  border-radius:8px; /* 结果整行点击。 */
  min-height:52px; /* 结果整行点击。 */
}
.search-result.is-active,.search-result:hover {
  background:var(--bg-hover); /* 键盘与鼠标统一高亮。 */
}
.search-badge {
  display:grid; /* 本地类别标识。 */
  place-items:center; /* 本地类别标识。 */
  width:32px; /* 本地类别标识。 */
  height:32px; /* 本地类别标识。 */
  border-radius:50%; /* 本地类别标识。 */
  background:var(--bg-active); /* 本地类别标识。 */
  color:var(--brand-primary); /* 本地类别标识。 */
  flex:none; /* 本地类别标识。 */
}
.search-summary {
  display:flex; /* 标题和摘要分层。 */
  flex-direction:column; /* 标题和摘要分层。 */
  flex:1; /* 标题和摘要分层。 */
  min-width:0; /* 标题和摘要分层。 */
}
.search-summary span,.search-summary small {
  overflow:hidden; /* 长结果保留单行省略。 */
  text-overflow:ellipsis; /* 长结果保留单行省略。 */
  white-space:nowrap; /* 长结果保留单行省略。 */
}
.app-search small {
  color:var(--text-secondary); /* 次级内容颜色。 */
  font-size:12px; /* 次级内容颜色。 */
}
.search-foot {
  padding:12px 22px; /* 底部键盘提示。 */
  text-align:right; /* 底部键盘提示。 */
  font-size:12px; /* 底部键盘提示。 */
  color:var(--text-muted); /* 底部键盘提示。 */
}
</style>
