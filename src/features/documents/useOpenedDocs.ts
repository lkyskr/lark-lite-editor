import { computed, ref, type Ref } from 'vue'; // 引入响应式与计算属性工具。
import type { DocItem, WorkspaceView } from '@/types/document'; // 引入文档实体与主视图类型。
import {
  loadRecentDocEntries,
  recordRecentDocVisit,
  removeRecentDocVisits,
  resolveRecentDocs,
  type RecentDocEntry,
} from './recentDocs'; // 引入最近访问记录持久化工具。

/** 左侧历史操作栏已打开文档列表的本地存储键名。 */
const OPENED_DOCS_STORAGE_KEY = 'lark_lite_opened_docs_v1'; // 与既有版本保持兼容的存储键。

/** 左侧应用栏最近打开文档快捷记录的最大保留条数（NAV-04）。 */
export const MAX_OPENED_DOCS = 6; // 最多展示并保留最近打开的 6 篇文档。

/**
 * 从 localStorage 读取左侧历史栏记忆的已打开文档编号列表。
 * @returns 有效的文档编号字符串数组。
 */
function loadOpenedDocIds(): string[] {
  try { // 容错反序列化本地存储。
    const raw = localStorage.getItem(OPENED_DOCS_STORAGE_KEY); // 读取原始 JSON 字符串。
    if (!raw) { // 尚无历史记录时返回空数组。
      return []; // 默认无已打开文档。
    }
    const parsed = JSON.parse(raw) as unknown; // 解析未知结构的存储内容。
    if (!Array.isArray(parsed)) { // 非数组结构按无效数据兜底。
      return []; // 忽略损坏记录。
    }
    return parsed.filter((id): id is string => { // 仅保留非空字符串编号。
      return typeof id === 'string' && id.length > 0; // 收窄元素类型为有效字符串。
    }).slice(0, MAX_OPENED_DOCS); // 启动读取时同步裁剪至最大展示上限。
  } catch { // 解析异常时降级为空列表。
    return []; // 防止异常阻塞工作区启动。
  }
}

/**
 * 将已打开文档编号列表持久化到 localStorage。
 * @param idList 待保存的文档编号列表。
 */
function saveOpenedDocIds(idList: string[]): void {
  try { // 容错写入本地存储。
    localStorage.setItem(OPENED_DOCS_STORAGE_KEY, JSON.stringify(idList)); // 序列化后落盘。
  } catch { // 忽略存储配额或隐私模式异常。
    // 存储不可用时仅保留当前会话内存状态。
  }
}

/**
 * 管理左侧应用栏已打开文档历史记录与全局搜索最近浏览列表。
 * @param documentListRef 全量文档目录响应式引用。
 * @param activeDocIdRef 当前激活文档编号响应式引用。
 * @param activeViewRef 当前主工作区视图模式响应式引用。
 * @returns 已打开列表、最近浏览列表及历史栏交互方法。
 */
export function useOpenedDocs(
  documentListRef: Ref<DocItem[]>, // 用于过滤已删除或非文档节点。
  activeDocIdRef: Ref<string>, // 用于判断关闭的条目是否为当前文档。
  activeViewRef: Ref<WorkspaceView>, // 用于判断当前是否处于文档编辑页。
) {
  // 最近浏览文档的时间戳记录列表。
  const recentDocEntryList = ref<RecentDocEntry[]>(loadRecentDocEntries()); // 初始化时读取本地最近访问记录。

  // 左侧应用栏已打开文档编号列表（按最近操作时间倒序）。
  const openedDocIdList = ref<string[]>(loadOpenedDocIds()); // 初始化时读取本地已打开历史。

  // 有效的最近浏览文档列表，自动排除已删除节点。
  const recentBrowseDocList = computed<Array<{ doc: DocItem; visitedAt: number }>>(() => {
    return resolveRecentDocs(recentDocEntryList.value, documentListRef.value); // 结合当前目录解析有效最近文档。
  });

  // 左侧应用栏展示的有效已打开文档摘要列表，自动过滤已删除节点。
  const railOpenedDocList = computed<Array<{ id: string; title: string }>>(() => {
    const docMap = new Map<string, DocItem>(); // 构建普通文档编号查找表。
    for (const item of documentListRef.value) { // 遍历当前目录节点。
      if (!item.isFolder) { // 仅收录可编辑的普通文档。
        docMap.set(item.id, item); // 写入查找表。
      }
    }
    const resultList: Array<{ id: string; title: string }> = []; // 组装有序历史栏数据。
    for (const id of openedDocIdList.value) { // 按访问顺序映射文档摘要。
      const doc = docMap.get(id); // 查找内存中的最新标题。
      if (doc) { // 仅保留仍存在的文档。
        resultList.push({ id: doc.id, title: doc.title }); // 推入结果列表。
        if (resultList.length >= MAX_OPENED_DOCS) { // 达到最大展示条数时停止收集。
          break; // 保持左侧快捷区最多 6 项。
        }
      }
    }
    return resultList; // 返回左侧栏展示列表。
  });

  /**
   * 按最近操作时间将指定文档置顶到左侧已打开历史栏。
   * @param docId 目标文档编号。
   */
  function recordOpenedDoc(docId: string): void {
    if (!docId) { // 空编号直接忽略。
      return; // 无效调用退出。
    }
    if (openedDocIdList.value[0] === docId) { // 已在列表最上方时无需重复写入。
      return; // 避免冗余持久化。
    }
    const nextList = [docId, ...openedDocIdList.value.filter((id) => id !== docId)].slice(0, MAX_OPENED_DOCS); // 去重置顶并限制最多保留 6 项。
    openedDocIdList.value = nextList; // 更新响应式列表。
    saveOpenedDocIds(nextList); // 同步持久化。
  }

  /**
   * 记录文档访问时间并同步置顶左侧已打开历史栏。
   * @param docId 当前打开的文档编号。
   */
  function recordDocVisit(docId: string): void {
    if (!docId) { // 空编号直接忽略。
      return; // 无效调用退出。
    }
    recentDocEntryList.value = recordRecentDocVisit(docId); // 记录本次打开时间并去重置顶。
    recordOpenedDoc(docId); // 同步更新左侧已打开列表。
  }

  /**
   * 从最近浏览记录与已打开历史栏中移除已被删除的文档编号。
   * @param deletedIdList 服务端已删除的节点编号列表。
   */
  function removeDeletedDocs(deletedIdList: string[]): void {
    recentDocEntryList.value = removeRecentDocVisits(deletedIdList); // 清理最近访问记录。
    const deletedSet = new Set(deletedIdList); // 构建快速查重集合。
    const nextList = openedDocIdList.value.filter((id) => { // 过滤掉已删除文档。
      return !deletedSet.has(id); // 仅保留仍存活的编号。
    });
    openedDocIdList.value = nextList; // 更新响应式历史列表。
    saveOpenedDocIds(nextList); // 持久化清理结果。
  }

  /**
   * 关闭左侧历史栏中的单条已打开文档记录，并在关闭当前文档时切换到下一篇。
   * @param docId 待关闭记录的文档编号。
   * @param onSelectDoc 切换目标文档的回调函数。
   */
  function handleCloseOpenedDoc(docId: string, onSelectDoc: (nextId: string) => void): void {
    const nextList = openedDocIdList.value.filter((id) => id !== docId); // 移除指定文档编号。
    openedDocIdList.value = nextList; // 更新响应式列表。
    saveOpenedDocIds(nextList); // 持久化剩余历史。
    if (activeViewRef.value === 'editor' && activeDocIdRef.value === docId && nextList.length > 0) { // 关闭当前文档时自动切到最近一篇。
      onSelectDoc(nextList[0]); // 委托父级执行安全切换。
    }
  }

  /**
   * 清空左侧历史操作栏中的全部已打开文档记录（不删除文档本身）。
   */
  function handleCloseAllOpenedDocs(): void {
    openedDocIdList.value = []; // 清空内存列表。
    saveOpenedDocIds([]); // 持久化空列表。
  }

  return {
    recentBrowseDocList, // 暴露有效最近浏览列表。
    railOpenedDocList, // 暴露左侧栏已打开文档列表。
    recordOpenedDoc, // 暴露已打开置顶方法。
    recordDocVisit, // 暴露访问记录方法。
    removeDeletedDocs, // 暴露删除同步清理方法。
    handleCloseOpenedDoc, // 暴露单条关闭方法。
    handleCloseAllOpenedDocs, // 暴露批量清空方法。
  };
}
