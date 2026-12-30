<script setup lang="ts">
import { showMessage } from '../../../utils/ui/message'; // 翻页失败提示。
import { isImeKey } from '../../../utils/ui/keyboard'; // 识别输入法正在处理的按键，避免误触发编辑命令。
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'; // 引入 Vue 组合式 API
import { Clock, Eye, FileText, Folder, ListFilter, PencilLine, Search, X } from 'lucide-vue-next'; // 引入 Lucide 图标
import type { DocItem } from '../../../types/document'; // 引入文档类型
import { searchDocumentsApi, type SearchHitItem } from '../../../api/documentApi'; // 引入后端全文搜索接口

const props = defineProps<{ // 声明全局搜索弹窗属性
  isOpen: boolean; // 是否打开弹窗
  documents: DocItem[]; // 全量未删除节点（用于拼接目录路径）
  recentDocs: Array<{ doc: DocItem; visitedAt: number }>; // 按实际打开时间倒序的最近浏览文档列表（M08）
}>(); // Props 结束

const emit = defineEmits<{ // 声明派发事件
  (e: 'close'): void; // 关闭弹窗
  (e: 'select-doc', payload: { id: string; keyword: string }): void; // 打开选中文档并可选定位命中关键词
}>(); // Emits 结束

const inputRef = ref<HTMLInputElement | null>(null); // 搜索输入框引用
const query = ref(''); // 当前输入搜索关键词
const filterOpen = ref(false); // 右上角筛选条展开开关
const searchScope = ref<'all' | 'title' | 'content'>('all'); // 搜索范围：全部 / 仅标题 / 仅正文
const remoteHits = ref<SearchHitItem[]>([]); // 后端返回的全文搜索命中列表
const hasMore = ref(false); // 当前关键词仍有未加载结果。
const moreLoading = ref(false); // 单独控制追加，保留前页和滚动位置。
/** 追加当前范围下一页，切换搜索条件时丢弃旧响应。 */
async function loadMore(): Promise<void> {
  if (moreLoading.value || isSearching.value || !hasMore.value) return; // 防重复提交。
  const sequence = searchSeq; // 保留当前请求序号。
  moreLoading.value = true;
  try {
    const page = await searchDocumentsApi(query.value, searchScope.value, remoteHits.value.length);
    if (sequence !== searchSeq) return; // 搜索条件已改变。
    remoteHits.value.push(...page.hits); // 追加而非替换前页。
    hasMore.value = page.hasMore;
  } catch {
    showMessage('加载更多搜索结果失败，请重试', 'error'); // 保留后续重试入口。
  } finally {
    moreLoading.value = false; // 解除追加锁。
  }
}
const isSearching = ref(false); // 搜索请求加载态
const activeRowIndex = ref(0); // 键盘上下导航当前聚焦行下标

let searchTimer: number | null = null; // 搜索防抖定时器
onBeforeUnmount(() => {
  if (searchTimer !== null) window.clearTimeout(searchTimer); // 关闭搜索面板时取消尚未触发的防抖。
  searchSeq += 1; // 忽略销毁后到达的搜索响应。
});
let searchSeq = 0; // 防旧响应覆盖新输入的递增序号

const nodeMap = computed(() => { // 构建节点快速查找表用于计算所属目录路径
  const map = new Map<string, DocItem>(); // 初始化 Map
  for (const item of props.documents) map.set(item.id, item); // 填充节点
  return map; // 返回查找表
}); // nodeMap 结束

/**
 * 计算节点的完整祖先文件夹路径（无父目录时返回“本地知识库”）
 */
function getFolderPath(parentId: string | null): string { // 定义路径计算函数
  const parts: string[] = []; // 祖先名称链
  let cursor = parentId; // 从父目录开始上行
  while (cursor) { // 回溯祖先链
    const folder = nodeMap.value.get(cursor); // 查找节点
    if (!folder) break; // 防断链
    parts.unshift(folder.title); // 推入头部
    cursor = folder.parentId; // 上移一层
  } // 回溯结束
  return parts.length > 0 ? parts.join(' > ') : '本地知识库'; // 拼接路径
} // 路径计算结束

/**
 * 将时间戳格式化为飞书风格可读时间（刚刚 / X分钟前 / X小时前 / MM月DD日 HH:mm）
 */
function formatRelativeOrDate(ts: number): string { // 定义时间格式化函数
  const diffMs = Date.now() - ts; // 计算距今毫秒数
  if (diffMs < 60_000) return '刚刚'; // 1 分钟内显示“刚刚”
  if (diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)} 分钟前`; // 1 小时内显示分钟
  if (diffMs < 86_400_000) return `${Math.floor(diffMs / 3_600_000)} 小时前`; // 24 小时内显示小时
  const d = new Date(ts); // 超过 1 天显示月日时分
  const pad = (n: number) => String(n).padStart(2, '0'); // 补零
  return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`; // 返回月日时分
} // 格式化结束

/**
 * 将命中文本按关键词切分为普通与高亮片段（安全渲染，避免 v-html 注入）
 */
function splitHighlightParts(text: string, keyword: string): Array<{ text: string; hit: boolean }> { // 定义安全高亮切分函数
  const kw = keyword.trim(); // 去除首尾空白
  if (!kw || !text) return [{ text, hit: false }]; // 无词直接返回原文
  const lowerText = text.toLowerCase(); // 小写全文
  const lowerKw = kw.toLowerCase(); // 小写关键词
  const parts: Array<{ text: string; hit: boolean }> = []; // 结果数组
  let cursor = 0; // 扫描偏移

  while (cursor < text.length) { // 循环查找全部命中
    const idx = lowerText.indexOf(lowerKw, cursor); // 查找下次命中
    if (idx < 0) { // 无更多命中
      parts.push({ text: text.slice(cursor), hit: false }); // 推入剩余原文
      break; // 结束循环
    } // 结束判断
    if (idx > cursor) parts.push({ text: text.slice(cursor, idx), hit: false }); // 推入前置普通文本
    parts.push({ text: text.slice(idx, idx + kw.length), hit: true }); // 推入高亮命中文本
    cursor = idx + kw.length; // 推进偏移
  } // 循环结束
  return parts; // 返回片段数组
} // 高亮切分结束

const filteredHits = computed<SearchHitItem[]>(() => { // 按当前搜索范围过滤全文搜索结果
  const onlyDocs = remoteHits.value.filter((h) => !h.isFolder); // 全局搜索文档优先聚焦可打开文档
  if (searchScope.value === 'title') return onlyDocs.filter((h) => h.matchedInTitle); // 仅标题命中
  if (searchScope.value === 'content') return onlyDocs.filter((h) => h.matchedInContent); // 仅正文命中
  return onlyDocs; // 全部命中
}); // filteredHits 结束

const hasQuery = computed<boolean>(() => query.value.trim().length > 0); // 是否处于关键词搜索态

const displayedRowCount = computed<number>(() => { // 当前展示列表总行数（供键盘导航）
  return hasQuery.value ? filteredHits.value.length : props.recentDocs.length; // 区分搜索态与最近浏览态
}); // displayedRowCount 结束

watch( // 弹窗打开时自动聚焦搜索框并重置高亮行
  () => props.isOpen, // 监听开关
  async (open) => { // 回调
    if (!open) return; // 关闭不处理
    activeRowIndex.value = 0; // 重置聚焦行
    await nextTick(); // 等待 DOM 渲染
    inputRef.value?.focus(); // 自动聚焦输入框
    inputRef.value?.select(); // 选中上次残留关键词便于直接输入
  }, // 回调结束
  { immediate: true }, // 按需挂载时开关已经为真，首次也要聚焦。
); // watch 结束

watch( // 监听输入关键词并 150ms 防抖触发后端全文搜索
  [query, searchScope], // 任一条件变化都从首页搜索。
  ([raw, scope]) => { // 变化回调
    hasMore.value = false; // 清空上次分页状态。
    activeRowIndex.value = 0; // 重置选中行
    if (searchTimer !== null) { // 清除旧定时器
      window.clearTimeout(searchTimer); // 取消旧防抖
      searchTimer = null; // 置空
    } // 清理结束
    const trimmed = raw.trim(); // 去除首尾空白
    if (!trimmed) { // 空词恢复最近浏览态
      searchSeq += 1; // 作废在途旧请求
      remoteHits.value = []; // 清空结果
      isSearching.value = false; // 结束加载
      return; // 退出
    } // 空词结束

    const currentSeq = ++searchSeq; // 分配请求序号
    isSearching.value = true; // 开启搜索态
    searchTimer = window.setTimeout(async () => { // 150ms 防抖调用全文检索
      try { // 发起搜索
        const page = await searchDocumentsApi(trimmed, scope); // 调用后端 /api/search
        if (currentSeq !== searchSeq) return; // 丢弃过期旧响应
        hasMore.value = page.hasMore;
        remoteHits.value = page.hits; // 更新命中结果
      } catch (err) { // 异常处理
        console.error('全局搜索失败:', err); // 打印日志
        if (currentSeq === searchSeq) remoteHits.value = []; // 兜底空结果
      } finally { // 结束搜索态
        if (currentSeq === searchSeq) isSearching.value = false; // 关闭加载态
      } // finally 结束
    }, 150); // 150ms 防抖
  }, // 回调结束
); // watch 结束

/**
 * 选中并打开指定文档，同时关闭全局搜索弹窗
 */
function openTargetDoc(docId: string): void { // 定义打开文档函数
  emit('select-doc', { id: docId, keyword: query.value.trim() }); // 派发打开与定位事件
  emit('close'); // 关闭全局搜索弹窗
} // 打开文档结束

/**
 * 弹窗键盘导航：↑↓ 选择，Enter 打开，Esc 关闭
 */
function handleModalKeydown(event: KeyboardEvent): void { // 定义键盘事件处理函数
  if (isImeKey(event)) return; // 选词期间保留输入法默认行为，不执行快捷命令。
  if (event.key === 'Escape') { // Esc 关闭
    event.preventDefault(); // 阻止冒泡
    emit('close'); // 关闭弹窗
    return; // 退出
  } // Esc 结束
  if (event.key === 'ArrowDown') { // 下移焦点行
    event.preventDefault(); // 阻止光标移动
    if (displayedRowCount.value > 0) { // 非空时循环下移
      activeRowIndex.value = (activeRowIndex.value + 1) % displayedRowCount.value; // 递增取模
    } // 判空结束
    return; // 退出
  } // ArrowDown 结束
  if (event.key === 'ArrowUp') { // 上移焦点行
    event.preventDefault(); // 阻止光标移动
    if (displayedRowCount.value > 0) { // 非空时循环上移
      activeRowIndex.value = (activeRowIndex.value - 1 + displayedRowCount.value) % displayedRowCount.value; // 递减取模
    } // 判空结束
    return; // 退出
  } // ArrowUp 结束
  if (event.key === 'Enter') { // 回车打开当前聚焦文档
    event.preventDefault(); // 阻止默认提交
    if (hasQuery.value) { // 搜索态打开当前命中项
      const target = filteredHits.value[activeRowIndex.value]; // 取当前行
      if (target) openTargetDoc(target.id); // 打开
    } else { // 最近浏览态打开当前项
      const target = props.recentDocs[activeRowIndex.value]; // 取当前行
      if (target) openTargetDoc(target.doc.id); // 打开
    } // 分支结束
  } // Enter 结束
} // 键盘处理结束
</script>

<template>
  <div v-if="isOpen" class="global-search-backdrop" @click.self="emit('close')">
    <div class="global-search-modal" role="dialog" aria-modal="true" aria-label="全局搜索文档" @keydown="handleModalKeydown">
      <div class="global-search-header">
        <Search :size="18" class="global-search-icon" />
        <input
          ref="inputRef"
          v-model="query"
          type="text"
          class="global-search-input"
          placeholder="搜索"
        />
        <button
          v-if="query"
          type="button"
          class="topbar-icon-btn"
          title="清空搜索词"
          @click="query = ''; inputRef?.focus()"
        >
          <X :size="15" />
        </button>
        <button
          type="button"
          :class="['topbar-icon-btn', { 'is-active': filterOpen || searchScope !== 'all' }]"
          title="筛选搜索范围"
          @click="filterOpen = !filterOpen"
        >
          <ListFilter :size="16" />
        </button>
      </div>

      <div v-if="filterOpen" class="global-search-filter-bar">
        <span class="filter-bar-label">检索范围：</span>
        <button
          type="button"
          :class="['filter-chip-btn', { 'is-active': searchScope === 'all' }]"
          @click="searchScope = 'all'"
        >
          标题与正文
        </button>
        <button
          type="button"
          :class="['filter-chip-btn', { 'is-active': searchScope === 'title' }]"
          @click="searchScope = 'title'"
        >
          仅匹配标题
        </button>
        <button
          type="button"
          :class="['filter-chip-btn', { 'is-active': searchScope === 'content' }]"
          @click="searchScope = 'content'"
        >
          仅匹配正文
        </button>
      </div>

      <div class="global-search-body">
        <template v-if="hasQuery">
          <div class="global-search-section-title">
            <span>全局搜索结果</span>
            <span v-if="!isSearching">（已加载 {{ filteredHits.length }} 篇文档）</span>
          </div>

          <div v-if="isSearching" class="global-search-empty">正在全局检索文档标题与正文...</div>
          <div v-else-if="filteredHits.length === 0" class="global-search-empty">没有找到与「{{ query.trim() }}」匹配的文档</div>
          <div v-else class="global-search-list">
            <div
              v-for="(hit, idx) in filteredHits"
              :key="hit.id"
              :class="['global-search-row', { 'is-active': idx === activeRowIndex }]"
              @mouseenter="activeRowIndex = idx"
              @click="openTargetDoc(hit.id)"
            >
              <div class="global-search-doc-badge">
                <Folder v-if="hit.isFolder" :size="18" />
                <span v-else-if="hit.icon && hit.icon !== '📄'">{{ hit.icon }}</span>
                <FileText v-else :size="18" />
              </div>
              <div class="global-search-row-main">
                <div class="global-search-row-title">
                  <template v-for="(part, pIdx) in splitHighlightParts(hit.title || '无标题文档', query)" :key="`t-${pIdx}`">
                    <mark v-if="part.hit" class="global-search-mark">{{ part.text }}</mark>
                    <span v-else>{{ part.text }}</span>
                  </template>
                </div>
                <div v-if="hit.snippet" class="global-search-row-snippet">
                  <template v-for="(part, pIdx) in splitHighlightParts(hit.snippet, query)" :key="`s-${pIdx}`">
                    <mark v-if="part.hit" class="global-search-mark">{{ part.text }}</mark>
                    <span v-else>{{ part.text }}</span>
                  </template>
                </div>
                <div class="global-search-row-meta">
                  <span>知识库：{{ getFolderPath(hit.parentId) }}</span>
                  <span>·</span>
                  <PencilLine :size="12" />
                  <span>更新于 {{ formatRelativeOrDate(hit.updatedAt) }}</span>
                </div>
              </div>
            </div>
          </div>
        </template>

        <template v-else>
          <div class="global-search-advanced-row" @click="filterOpen = !filterOpen">
            <span class="global-search-advanced-icon">
              <Search :size="15" />
            </span>
            <span>高级搜索（支持标题与正文全文检索）</span>
          </div>

          <div class="global-search-section-title">最近浏览</div>

          <div v-if="recentDocs.length === 0" class="global-search-empty">暂无最近浏览的文档</div>
          <div v-else class="global-search-list">
            <div
              v-for="(entry, idx) in recentDocs"
              :key="entry.doc.id"
              :class="['global-search-row', { 'is-active': idx === activeRowIndex }]"
              @mouseenter="activeRowIndex = idx"
              @click="openTargetDoc(entry.doc.id)"
            >
              <div class="global-search-doc-badge">
                <span v-if="entry.doc.icon && entry.doc.icon !== '📄'">{{ entry.doc.icon }}</span>
                <FileText v-else :size="18" />
              </div>
              <div class="global-search-row-main">
                <div class="global-search-row-title">{{ entry.doc.title || '无标题文档' }}</div>
                <div class="global-search-row-meta">
                  <span>知识库：{{ getFolderPath(entry.doc.parentId) }}</span>
                  <span>·</span>
                  <Eye :size="12" />
                  <span>你在 {{ formatRelativeOrDate(entry.visitedAt) }}打开过</span>
                  <span>·</span>
                  <PencilLine :size="12" />
                  <span>{{ formatRelativeOrDate(entry.doc.updatedAt) }} 修改过</span>
                </div>
              </div>
            </div>
          </div>
        </template>
      </div>

      <div class="global-search-footer">
        <button v-if="hasMore" type="button" class="topbar-action-btn" :disabled="moreLoading" @click="loadMore">加载更多</button>
        <Clock :size="14" />
        <span>全局搜索文档（Ctrl + Shift + F / Ctrl + K）· 按 ↑↓ 选择，Enter 打开</span>
      </div>
    </div>
  </div>
</template>
