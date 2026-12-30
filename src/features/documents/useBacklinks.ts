/** 反向链接的分页、自动更新和过期请求隔离，资源由弹窗显式启动与释放。 */
import { ref } from 'vue'; // 每个弹窗使用独立状态，避免不同工作区串写。
import { fetchBacklinksApi } from '../../api/documentApi'; // 统一从 src/api/ 调用领域接口，不在界面拼接 HTTP 请求。
import type { BacklinkSourceResInfo } from '../../types/document'; // 统一从 src/types/ 引入领域响应类型。

/** 无参创建控制器；组件在目标切换时调用 setTarget，在打开时 start，关闭及卸载时 dispose。 */
export function useBacklinks() {
  const sourceList = ref<BacklinkSourceResInfo[]>([]); // 当前已展示来源及上下文，不保存来源正文。
  const sourceLoading = ref(false); // 读取和翻页期间禁用重复操作。
  const hasMore = ref(false); // 当前已展示页之后是否仍有来源。
  const errorMessage = ref(''); // 错误留在弹窗内，提供手动刷新。
  let currentDocumentId = ''; // 当前请求所属目标，关闭后设为空以阻止轮询。
  let requestSequence = 0; // 每次请求递增，旧响应即使未及时取消也不能覆盖新目标。
  let abortController: AbortController | undefined; // 当前请求组的取消信号。
  let refreshTimer: ReturnType<typeof setInterval> | undefined; // 仅打开期间持有 5 秒轮询。

  /** id 为新的目标文档；只有目标变化才清空旧结果和分页。 */
  function setTarget(id: string): void {
    if (id !== currentDocumentId) {
      abortController?.abort();
      requestSequence++;
      currentDocumentId = id;
      sourceList.value = [];
      sourceLoading.value = Boolean(id); // 初次防抖等待期间显示读取中，避免短暂误报空列表。
      hasMore.value = false;
      errorMessage.value = '';
    }
  }

  /** more 表示额外加载 20 个来源；普通刷新重读当前已展示页数，避免轮询折叠用户展开的分页。 */
  async function refresh(more = false): Promise<void> {
    if (!currentDocumentId) {
      return;
    }
    abortController?.abort(); // 新一轮替代旧请求，修订变化不积累并发写回。
    const controller = new AbortController(); // 本轮多页请求共享取消状态。
    abortController = controller;
    const sequence = ++requestSequence; // 固定本轮标识，目标切换时失效。
    const id = currentDocumentId; // 固定文档 ID，不能在 await 后读取新的目标。
    const desiredCount = Math.max(20, sourceList.value.length + (more ? 20 : 0)); // 单页 20 个，刷新保留已展开页数。
    sourceLoading.value = true;
    errorMessage.value = '';
    try {
      const nextList: BacklinkSourceResInfo[] = []; // 等全部页成功再统一替换，失败时保留原结果。
      let offset = 0; // 从头重查，来源删除后不会保留上一轮的尾部残留。
      let nextHasMore = false; // 以最后实际读取的页面为准。
      do {
        const page = await fetchBacklinksApi(id, offset, controller.signal);
        nextList.push(...page.items); // 每页只包含摘要，来源 ID 最后统一去重。
        offset += page.items.length;
        nextHasMore = page.hasMore;
        if (!page.items.length) {
          break; // 异常空页不继续循环，避免错误响应导致无界请求。
        }
      } while (nextHasMore && offset < desiredCount);
      if (sequence === requestSequence && !controller.signal.aborted) {
        sourceList.value = Array.from(new Map(nextList.map((source) => [source.id, source])).values()); // 请求期间来源变动也不展示重复行。
        hasMore.value = nextHasMore;
      }
    } catch (error) {
      if (sequence === requestSequence && !controller.signal.aborted) {
        errorMessage.value = error instanceof Error ? error.message : '读取失败，请重试'; // 主动取消不报失败。
      }
    } finally {
      if (sequence === requestSequence) {
        sourceLoading.value = false; // 旧请求不能解除新请求的加载状态。
      }
    }
  }

  /** 无参处理窗口重新激活，跨窗口修改后不必等待下次轮询。 */
  function handleFocus(): void {
    if (!sourceLoading.value) {
      void refresh();
    }
  }

  /** 无参安装一次轮询和焦点监听，打开弹窗时调用。 */
  function start(): void {
    if (refreshTimer !== undefined) {
      return; // 避免每次修订变化重复注册计时器。
    }
    refreshTimer = setInterval(handleFocus, 5000); // 5 秒检查其他窗口已保存的引用增删。
    window.addEventListener('focus', handleFocus);
  }

  /** 无参关闭当前会话，释放计时器、监听和在途请求；可再次 setTarget/start 重开。 */
  function dispose(): void {
    clearInterval(refreshTimer);
    refreshTimer = undefined;
    window.removeEventListener('focus', handleFocus);
    abortController?.abort();
    abortController = undefined;
    requestSequence++;
    currentDocumentId = '';
    sourceLoading.value = false;
  }

  return { sourceList, sourceLoading, hasMore, errorMessage, setTarget, refresh, start, dispose };
}
