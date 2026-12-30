<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'; // 引入 Vue 组合式 API
import { Search, ChevronRight, Hash, FileText } from 'lucide-vue-next'; // 引入搜索与章节图标
import type { DocItem } from '../../../types/document'; // 引入文档类型
import { fetchDocumentByIdApi } from '../../../api/documentApi'; // 引入按需加载正文接口
import { buildDocRefHref, extractHeadingsFromHtml, type ExtractedDocHeading } from '../../../features/documents/docRef'; // 引入引用构造与标题提取工具

const props = defineProps<{ // 声明文档与标题引用选择弹窗属性
  isOpen: boolean; // 是否打开弹窗
  documents: DocItem[]; // 全量未删除节点数组
}>(); // Props 结束

const emit = defineEmits<{ // 声明弹窗事件
  (e: 'close'): void; // 关闭弹窗
  (e: 'insert', payload: { href: string; label: string }): void; // 插入内部引用链接
}>(); // Emits 结束

const searchInputRef = ref<HTMLInputElement | null>(null); // 搜索输入框引用
const query = ref(''); // 搜索关键词
const expandedDocId = ref<string | null>(null); // 当前展开查看章节标题的文档 ID
const headingsCache = ref<Record<string, ExtractedDocHeading[]>>({}); // 缓存已加载文档的标题列表
const loadingDocId = ref<string | null>(null); // 正在按需加载正文的文档 ID

const folderMap = computed(() => { // 构建目录查找表用于展示路径面包屑
  const map = new Map<string, DocItem>(); // 初始化映射
  for (const item of props.documents) { // 遍历节点
    if (item.isFolder) map.set(item.id, item); // 仅收录文件夹
  } // 循环结束
  return map; // 返回查找表
}); // folderMap 结束

/**
 * 拼接文档所在的目录路径文案（便于区分同名文档）
 */
function getDocPathLabel(doc: DocItem): string { // 定义路径拼接函数
  const parts: string[] = []; // 祖先目录名数组
  let cursor = doc.parentId; // 从父目录开始
  while (cursor) { // 向上回溯
    const folder = folderMap.value.get(cursor); // 查找目录
    if (!folder) break; // 防断链
    parts.unshift(folder.title); // 前置名称
    cursor = folder.parentId; // 上移一层
  } // 回溯结束
  return parts.length > 0 ? parts.join(' / ') : '根目录'; // 返回路径
} // 路径拼接结束

const filteredDocs = computed<DocItem[]>(() => { // 按关键词过滤可选普通文档
  const onlyDocs = props.documents.filter((d) => !d.isFolder); // 排除文件夹
  const q = query.value.trim().toLowerCase(); // 清洗关键词
  if (!q) return onlyDocs; // 空词返回全部文档
  return onlyDocs.filter((d) => { // 匹配文档标题或已缓存的章节标题
    if (d.title.toLowerCase().includes(q)) return true; // 命中文档标题
    const cached = headingsCache.value[d.id]; // 检查已缓存标题
    return Boolean(cached?.some((h) => h.text.toLowerCase().includes(q))); // 命中章节标题
  }); // 过滤结束
}); // filteredDocs 结束

watch( // 打开弹窗时重置搜索并聚焦输入框
  () => props.isOpen, // 监听开关
  async (open) => { // 变化回调
    if (!open) return; // 关闭跳过
    query.value = ''; // 清空关键词
    expandedDocId.value = null; // 收起章节列表
    await nextTick(); // 等待渲染
    searchInputRef.value?.focus(); // 聚焦搜索框
  }, // 回调结束
  { immediate: true }, // 按需挂载时开关已经为真，首次也要聚焦。
); // watch 结束

/**
 * 展开或收起某篇文档的 H1~H3 章节列表（若正文尚未按需加载则即时拉取）
 */
async function toggleExpandHeadings(doc: DocItem): Promise<void> { // 定义展开章节函数
  if (expandedDocId.value === doc.id) { // 已展开则收起
    expandedDocId.value = null; // 收起
    return; // 结束
  } // 收起判断结束
  expandedDocId.value = doc.id; // 展开该文档
  if (headingsCache.value[doc.id]) return; // 已缓存直接复用

  if (doc.content) { // 内存中已有正文时直接解析
    headingsCache.value = { ...headingsCache.value, [doc.id]: extractHeadingsFromHtml(doc.content) }; // 写入缓存
    return; // 结束
  } // 内存命中结束

  loadingDocId.value = doc.id; // 开启按需加载态
  try { // 拉取完整正文提取标题
    const full = await fetchDocumentByIdApi(doc.id); // 请求单篇完整内容
    headingsCache.value = { ...headingsCache.value, [doc.id]: extractHeadingsFromHtml(full.content) }; // 写入缓存
  } catch { // 异常兜底空数组
    headingsCache.value = { ...headingsCache.value, [doc.id]: [] }; // 空标题列表
  } finally { // 结束加载态
    loadingDocId.value = null; // 清空加载态
  } // finally 结束
} // 展开章节结束

/**
 * 插入整篇文档的内部引用链接
 */
function handleInsertDoc(doc: DocItem): void { // 定义插入文档引用函数
  const title = doc.title || '无标题文档'; // 标题兜底
  emit('insert', { // 派发插入事件
    href: buildDocRefHref(doc.id), // 构造稳定 ID 链接
    label: `${doc.icon || '📄'} ${title}`, // 展示图标与标题
  }); // 派发结束
} // 插入文档结束

/**
 * 插入指定文档内某个章节标题的内部引用链接
 */
function handleInsertHeading(doc: DocItem, heading: ExtractedDocHeading): void { // 定义插入章节引用函数
  const title = doc.title || '无标题文档'; // 标题兜底
  emit('insert', { // 派发插入事件
    href: buildDocRefHref(doc.id, heading.text), // 构造带章节锚点的稳定链接
    label: `${doc.icon || '📄'} ${title} · # ${heading.text}`, // 展示文档名与章节名
  }); // 派发结束
} // 插入章节结束
</script>

<template>
  <div v-if="isOpen" class="lark-modal-backdrop" @click.self="emit('close')">
    <div class="lark-modal-card doc-ref-modal" role="dialog" aria-modal="true" aria-label="引用文档或标题">
      <div class="lark-modal-header">
        <h3>引用文档或标题</h3>
        <button type="button" class="app-dialog-close" aria-label="关闭" @click="emit('close')">×</button>
      </div>

      <div class="doc-ref-search-wrap">
        <Search :size="15" class="doc-ref-search-icon" />
        <input
          ref="searchInputRef"
          v-model="query"
          type="text"
          class="doc-ref-search-input"
          placeholder="搜索文档标题，点击右侧箭头可选择章节标题..."
          @keydown.escape="emit('close')"
        />
      </div>

      <div class="doc-ref-list">
        <div v-if="filteredDocs.length === 0" class="doc-ref-empty">没有找到匹配的文档</div>

        <div v-for="doc in filteredDocs" :key="doc.id" class="doc-ref-group">
          <div class="doc-ref-row">
            <button type="button" class="doc-ref-doc-btn" @click="handleInsertDoc(doc)">
              <span class="doc-ref-emoji">{{ doc.icon || '📄' }}</span>
              <span class="doc-ref-doc-info">
                <span class="doc-ref-doc-title">{{ doc.title || '无标题文档' }}</span>
                <span class="doc-ref-doc-path">{{ getDocPathLabel(doc) }}</span>
              </span>
            </button>

            <button
              type="button"
              :class="['doc-ref-expand-btn', { 'is-expanded': expandedDocId === doc.id }]"
              title="选择文档内章节标题"
              @click="toggleExpandHeadings(doc)"
            >
              <Hash :size="13" />
              <span>章节</span>
              <ChevronRight :size="13" class="doc-ref-chevron" />
            </button>
          </div>

          <div v-if="expandedDocId === doc.id" class="doc-ref-headings">
            <div v-if="loadingDocId === doc.id" class="doc-ref-heading-empty">正在读取章节...</div>
            <div v-else-if="(headingsCache[doc.id]?.length ?? 0) === 0" class="doc-ref-heading-empty">该文档暂无 H1~H3 标题</div>
            <button
              v-for="(h, idx) in headingsCache[doc.id]"
              v-else
              :key="`${doc.id}_h_${idx}`"
              type="button"
              class="doc-ref-heading-btn"
              :style="{ paddingLeft: `${12 + (h.level - 1) * 14}px` }"
              @click="handleInsertHeading(doc, h)"
            >
              <FileText :size="12" />
              <span class="doc-ref-heading-level">H{{ h.level }}</span>
              <span class="doc-ref-heading-text">{{ h.text }}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
