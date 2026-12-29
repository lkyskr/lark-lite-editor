/** 创建工作区独享的文档、版本基线、草稿与串行保存队列，返回状态及保存操作。 */
import { ref, shallowReactive } from 'vue'; // 每次调用创建独立响应式状态。
import type { DocItem } from '../../types/document'; // 文档与文件夹共享模型。
import { DocumentSaveManager, type DocSaveSnapshot } from '../../utils/saveManager'; // 消费编辑补丁并广播状态。
import { updateDocumentApi } from '../../utils/api'; // 使用统一传输层提交修改。
import { saveLocalDraft, removeLocalDraft, type DraftRecoveryCandidate } from '../../utils/draftStorage'; // 保存未落盘字段。

/** 无参数，每个工作区调用一次，组件卸载时释放返回的保存管理器。 */
export function useDocuments() {
  const documents = ref<DocItem[]>([]); // 全量文件夹与文档节点数组
  const activeDocId = ref(''); // 当前激活文档 ID
  const saveSnapshots = ref<Record<string, DocSaveSnapshot>>({}); // 按文档 ID 存储的保存状态快照映射（S03/S07）
  const draftCandidates = ref<DraftRecoveryCandidate[]>([]); // 启动时检测到的可恢复本地草稿候选列表（S04）
  const conflictModalDocId = ref<string | null>(null); // 当前正在展示冲突处理弹窗的文档 ID（S08）
  const serverUpdatedAtMap = new Map<string, number>(); // 记录每篇文档已知的最新服务端 updatedAt（供 S04/S08 对比版本）
  const loadedContentIds = shallowReactive(new Set<string>()); // 记录已加载完整正文的文档 ID 集合（M05 按需加载）
  /**
   * 同步更新本地记录的服务端文档版本号映射表
   */
  function syncServerVersions(docs: DocItem[]): void { // 定义服务端版本号同步函数
    for (const doc of docs) { // 遍历文档
      serverUpdatedAtMap.set(doc.id, doc.updatedAt); // 记录服务端时间戳
    } // 遍历结束
  } // 同步函数结束

  /**
   * 实例化按文档隔离的串行保存队列管理器（S01/S02/S03/S04/S06/S07）
   */
  const saveManager = new DocumentSaveManager({ // 创建保存管理器实例
    debounceMs: 600, // 保持 600ms 防抖间隔
    persist: (docId, patch, options) => updateDocumentApi(docId, patch, options), // 绑定 SQLite PUT 更新接口并透传乐观锁参数（S08）
    getExpectedUpdatedAt: (docId) => serverUpdatedAtMap.get(docId), // 提供本地已知的服务端最新版本号（S08）
    onSaved: (docId, savedDoc) => { // 服务端保存成功时同步更新本地元数据时间戳
      serverUpdatedAtMap.set(docId, savedDoc.updatedAt); // 更新已知服务端版本号
      documents.value = documents.value.map((item) => // 仅同步服务端时间戳，避免覆盖期间新输入的本地文本
        item.id === docId ? { ...item, updatedAt: savedDoc.updatedAt } : item, // 更新 updatedAt
      ); // 映射结束
    }, // onSaved 结束
    onStateChange: (snapshots) => { // 任意文档保存状态变化时刷新响应式快照
      saveSnapshots.value = snapshots; // 更新全量快照字典
      const currentId = activeDocId.value; // 读取当前文档 ID
      if (currentId && snapshots[currentId]?.isConflict) { // 当前文档触发多窗口冲突时自动弹出冲突处理窗（S08）
        conflictModalDocId.value = currentId; // 锁定待处理冲突文档 ID
      } // 冲突检测结束
    }, // onStateChange 结束
    onDraftChange: (docId, mergedPatch) => { // 本地存在未落盘脏数据时即时写入草稿防异常退出丢失（S04）
      const baseUpdatedAt = serverUpdatedAtMap.get(docId) ?? Date.now(); // 读取编辑基线时间戳
      saveLocalDraft(docId, mergedPatch, baseUpdatedAt); // 按文档落盘草稿
    }, // onDraftChange 结束
    onDraftClear: (docId) => { // 全部落盘或文档删除时清理本地草稿（S04）
      removeLocalDraft(docId); // 移除草稿记录
      draftCandidates.value = draftCandidates.value.filter((c) => c.docId !== docId); // 同步移除恢复候选
    }, // onDraftClear 结束
  }); // 保存管理器实例化结束
  return { documents, activeDocId, saveSnapshots, draftCandidates, conflictModalDocId, serverUpdatedAtMap, loadedContentIds, syncServerVersions, saveManager }; // 工作区内各操作共享同一队列与基线。
}
