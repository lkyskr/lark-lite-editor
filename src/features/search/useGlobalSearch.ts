/** 聚合现有搜索接口，维护分页与过期请求隔离。 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'; // 搜索实例拥有请求生命周期。
import { searchDocumentsApi } from '@/api/documentApi'; // 复用 SQLite 全文检索及分页。
import { searchLanMessagesApi } from '@/api/lanApi'; // 使用已有历史检索。
import type { GlobalSearchResult } from '@/types/globalSearch'; // 共享定位契约。

/** local 为本地候选结果提供方法，返回当前搜索实例状态。 */
export function useGlobalSearch(local: () => GlobalSearchResult[]) {
  const query = ref(''); // 当前关键词。
  const category = ref(''); // 空值搜索所有类别。
  const titleOnly = ref(false); // 是否只匹配标题。
  const exact = ref(false); // 是否匹配完整字段。
  const remote = ref<GlobalSearchResult[]>([]); // 当前关键词的服务端命中。
  const loading = ref(false); // 首次检索等待状态。
  const error = ref(''); // 可重试的查询错误。
  const hasMore = ref(false); // 文档仍有下一页。
  let offset = 0; // 文档已加载数量。
  let sequence = 0; // 防止旧查询覆盖新结果。
  let timer: ReturnType<typeof setTimeout> | undefined; // 当前防抖任务。
  let controller: AbortController | undefined; // 文档请求取消句柄。
  /** value 为字段，返回是否匹配当前关键词。 */
  function matches(value: string): boolean {
    const term = query.value.trim().toLowerCase(); // 统一大小写。
    const text = value.toLowerCase(); // 保持原展示文本。
    return exact.value ? text === term : text.includes(term); // 按筛选条件判定。
  }
  /** 无参数，返回当前筛选后的结果。 */
  const results = computed(() => [...local(), ...remote.value].filter((item) => {
    return (!category.value || item.category === category.value)
      && (matches(item.title) || (!titleOnly.value && matches(item.detail))); // 本地和远端统一筛选。
  }));
  /** append 为是否追加文档页，返回完成 Promise，失败保留已有结果并提供重试。 */
  async function search(append = false): Promise<void> {
    const current = ++sequence; // 本次请求所属版本。
    const term = query.value.trim(); // 固定本次关键词。
    controller?.abort(); // 取消上一轮文档请求。
    controller = new AbortController(); // 当前请求独占取消器。
    loading.value = true; // 显示加载反馈。
    error.value = ''; // 清理上次失败。
    if (!append) { // 新关键词不混入旧结果。
      offset = 0; // 从第一页开始。
      remote.value = []; // 清除旧词结果。
      hasMore.value = false; // 重置分页状态。
    }
    try {
      const [docs, messages] = await Promise.all([
        searchDocumentsApi(term, 'all', offset, controller.signal), // 查询真实标题与正文。
        append ? Promise.resolve([]) : searchLanMessagesApi({ query: term }), // 追加页只读取文档。
      ]); // 两个领域查询独立并行。
      if (current !== sequence) { // 输入已发生变化。
        return; // 丢弃旧结果。
      }
      const rows: GlobalSearchResult[] = docs.hits.map((item) => ({
        id: item.id, // 原文档编号。
        category: '云文档', // 分类标签。
        title: item.title, // 服务端摘要标题。
        detail: item.snippet, // 正文命中摘要。
      })); // 不加载完整正文。
      for (const hit of messages) { // hit 为历史消息命中。
        rows.push({
          id: hit.message.id, // 原消息定位编号。
          conversationId: hit.message.conversationId, // 原会话。
          category: hit.message.kind === 'file' ? '文件' : '消息', // 文件卡归入文件搜索。
          title: hit.message.content, // 原始文字或文件名。
          detail: hit.conversationTitle + ' · ' + hit.message.senderName, // 来源会话与发言人。
        }); // 沿用原定位入口。
      }
      remote.value = append ? [...remote.value, ...rows] : rows; // 保留既有页。
      offset += docs.hits.length; // 按服务端条数推进。
      hasMore.value = docs.hasMore; // 更新下一页能力。
    } catch (reason) {
      if (current === sequence && !controller.signal.aborted) { // 取消操作不提示查询失败。
        error.value = reason instanceof Error ? reason.message : '搜索失败，请重试'; // 明确部分失败。
      }
    } finally {
      if (current === sequence) { // 只有当前请求能解除加载状态。
        loading.value = false; // 允许重试或继续翻页。
      }
    }
  }
  /** 无参数，关键词变化立即废弃旧请求并防抖查询。 */
  watch([query, category], () => {
    sequence += 1; // 防抖期间也禁止旧响应写入。
    controller?.abort(); // 停止旧文档查询。
    clearTimeout(timer); // 连续输入合并。
    remote.value = []; // 避免显示旧关键词命中。
    hasMore.value = false; // 清理旧分页。
    timer = setTimeout(() => { void search(); }, 200); // 当前词稳定后读取。
  });
  /** 无参数，卸载时停止计时器并作废请求。 */
  onBeforeUnmount(() => {
    clearTimeout(timer); // 不在关闭后发起查询。
    sequence += 1; // 作废消息接口响应。
    controller?.abort(); // 释放文档请求。
  });
  return { query, category, titleOnly, exact, results, loading, error, hasMore, search }; // 公开展示和重试入口。
}
