import { computed, ref, type Ref } from 'vue'; // 引入响应式与计算属性工具。
import type { DocItem, WorkspaceView } from '@/types/document'; // 引入文档与工作区视图类型。
import type { IssueDocEntry } from '@/components/documents/editor/DocumentTopbar.vue'; // 引入顶栏待同步条目类型。
import {
  createDocumentApi,
  deleteDocumentApi,
  fetchDocumentByIdApi,
  fetchDocumentsApi,
  migrateLocalDocsApi,
  reorderDocumentApi,
  updateDocumentApi,
} from '@/api/documentApi'; // 引入文档领域 API 客户端。
import { downloadMarkdownFile, htmlToMarkdown } from './editor/markdown'; // 引入 Markdown 转换与下载工具。
import type { DocPatch, DocSaveSnapshot } from './saveManager'; // 引入补丁与保存快照类型。
import {
  detectDraftRecoveryCandidates,
  loadAllDrafts,
  removeLocalDraft,
  type DraftRecoveryCandidate,
} from './draftStorage'; // 引入草稿检测与移除工具。
import { runLegacyMigration, type LegacyMigrationResult } from './legacyMigration'; // 引入旧版数据迁移工具。
import { loadActiveDocId } from '@/utils/preferences/storage'; // 引入上次激活文档偏好读取工具。
import { showAlert, showConfirm, showPrompt } from '@/utils/ui/dialog'; // 引入统一样式异步对话框。
import { showMessage } from '@/utils/ui/message'; // 引入统一轻量状态提示胶囊。
import type { useDocuments } from './useDocuments'; // 引入文档会话 Hook 返回类型推断。
import type { useOpenedDocs } from './useOpenedDocs'; // 引入已打开文档 Hook 返回类型推断。

/** 旧版数据迁移异常状态类型。 */
export type MigrationIssueState = Extract<LegacyMigrationResult, { status: 'parse-error' | 'request-error' }> | null; // 仅保留解析或同步失败状态。

/**
 * 文档业务操作 Hook 依赖项。
 */
interface UseDocumentActionsOptions {
  /** 工作区共享的文档会话与保存队列实例。 */
  workspace: ReturnType<typeof useDocuments>; // 提供文档列表、激活 ID、版本基线与保存队列。
  /** 左侧已打开文档与最近浏览管理器。 */
  openedDocs: ReturnType<typeof useOpenedDocs>; // 同步置顶访问记录与删除清理。
  /** 当前主工作区视图模式。 */
  activeView: Ref<WorkspaceView>; // 切换文档或新建文档时回到编辑视图。
  /** 当前选中的导入目标文件夹编号。 */
  selectedFolderId: Ref<string | null>; // 删除或打开文档时同步清理选中文件夹。
  /** 顶栏其他待同步文档浮层显隐状态。 */
  failedPopoverVisible: Ref<boolean>; // 切换文档时自动收起待同步浮层。
  /** 收起窄屏临时抽屉的回调。 */
  onCloseDrawer: () => void; // 切换文档后露出正文区域。
  /** 当回收站视图激活时同步刷新回收站列表的回调。 */
  onRefreshTrash: () => Promise<void>; // 删除文档后若处于回收站则即时刷新。
}

/**
 * 集中管理文档与目录树的按需加载、切换保存、增删改排、导入导出、草稿恢复与多窗口冲突处理。
 * @param options 依赖的工作区会话与跨模块回调。
 * @returns 派生状态、弹窗控制状态及全部文档领域业务动作。
 */
export function useDocumentActions(options: UseDocumentActionsOptions) {
  const {
    workspace, // 文档会话状态与保存管理器。
    openedDocs, // 历史打开栏与最近访问管理器。
    activeView, // 当前主视图模式引用。
    selectedFolderId, // 当前选中的默认导入目录引用。
    failedPopoverVisible, // 待同步文档浮层开关引用。
    onCloseDrawer, // 窄屏抽屉关闭回调。
    onRefreshTrash, // 回收站刷新回调。
  } = options;

  const {
    documents, // 全量文档与文件夹列表。
    activeDocId, // 当前激活文档编号。
    saveSnapshots, // 全量文档保存状态快照映射。
    draftCandidates, // 启动时检测到的未提交草稿候选列表。
    conflictModalDocId, // 当前打开冲突弹窗的文档编号。
    serverUpdatedAtMap, // 服务端最新版本时间戳映射。
    loadedContentIds, // 已加载完整正文的文档编号集合。
    syncServerVersions, // 批量登记服务端版本基线方法。
    saveManager, // 按文档隔离的串行保存队列实例。
  } = workspace;

  // 控制草稿预览与恢复弹窗的显隐状态。
  const draftModalVisible = ref(false); // 检测到待恢复草稿时打开。

  // 旧版 localStorage 数据迁移失败时的提示状态。
  const migrationIssue = ref<MigrationIssueState>(null); // 非空时在顶部展示重试横幅。

  // 是否正在执行旧版数据迁移重试。
  const retryingMigration = ref(false); // 防止重复触发迁移请求。

  // 快速切换文档时递增的请求序号，防止过期正文响应覆盖新文档。
  let activeContentLoadSeq = 0; // 仅在切文档或整库恢复时递增。

  // 当前正在编辑的普通文档对象（自动排除文件夹并兜底首篇文档）。
  const activeDoc = computed<DocItem | undefined>(() => {
    const onlyDocs = documents.value.filter((item) => !item.isFolder); // 筛选普通文档节点。
    return onlyDocs.find((item) => item.id === activeDocId.value) ?? onlyDocs[0]; // 匹配激活编号或兜底首篇。
  });

  // 当前激活文档的保存状态快照。
  const activeSaveSnapshot = computed<DocSaveSnapshot>(() => {
    const id = activeDoc.value?.id ?? ''; // 读取当前激活文档编号。
    return saveSnapshots.value[id] ?? { // 未在队列中时默认视为已同步。
      docId: id, // 文档编号。
      status: 'saved', // 已保存状态。
      lastError: null, // 无错误信息。
      hasPendingChanges: false, // 无待同步字段。
      pendingPatch: null, // 无未发补丁。
      isConflict: false, // 无版本冲突。
    };
  });

  // 当前文档保存状态对应的中文提示文案。
  const activeSaveLabel = computed<string>(() => {
    const snap = activeSaveSnapshot.value; // 读取当前保存快照。
    if (snap.isConflict) { // 多窗口乐观锁冲突最高优先级展示。
      return '多窗口版本冲突'; // 明确提示版本冲突。
    }
    if (snap.status === 'unsaved') { // 处于防抖等待或未提交状态。
      return '未保存'; // 提示存在未落盘修改。
    }
    if (snap.status === 'saving') { // 正在发送保存请求。
      return '保存中...'; // 提示网络落盘中。
    }
    if (snap.status === 'error') { // 保存失败并附带原因。
      return snap.lastError ? `保存失败：${snap.lastError}` : '保存失败'; // 优先展示具体错误原因。
    }
    if (snap.status === 'local-draft') { // 仅存在本地草稿尚未同步。
      return '仅存本地草稿'; // 提示用户手动同步。
    }
    return '已同步到 SQLite'; // 默认已安全落盘。
  });

  // 当前待处理的多窗口冲突双版本上下文。
  const conflictContext = computed<{ localDoc: DocItem; serverDoc: DocItem } | null>(() => {
    const id = conflictModalDocId.value; // 读取冲突弹窗绑定的文档编号。
    if (!id) { // 未打开弹窗时返回空。
      return null; // 不渲染冲突弹窗。
    }
    const snap = saveSnapshots.value[id]; // 读取对应文档保存快照。
    const localDoc = documents.value.find((item) => item.id === id); // 查找本地内存文档。
    if (!snap?.isConflict || !snap.serverDoc || !localDoc) { // 缺少冲突快照或文档对象时返回空。
      return null; // 避免渲染不完整的对比界面。
    }
    return { localDoc, serverDoc: snap.serverDoc }; // 返回本地与服务端双版本对比对象。
  });

  // 除当前文档外，所有保存失败或仅存草稿的文档列表。
  const otherIssueDocList = computed<IssueDocEntry[]>(() => {
    const currentId = activeDoc.value?.id; // 当前正在查看的文档编号。
    const docMap = new Map(documents.value.map((doc) => [doc.id, doc])); // 构建编号查找表。
    const issueList: IssueDocEntry[] = []; // 结果数组。
    for (const snap of Object.values(saveSnapshots.value)) { // 遍历所有保存快照。
      if (snap.docId === currentId) { // 跳过当前激活文档。
        continue; // 当前文档已在主状态区提示。
      }
      if (snap.status !== 'error' && snap.status !== 'local-draft') { // 仅收集异常或未同步草稿。
        continue; // 忽略正常保存中的文档。
      }
      const doc = docMap.get(snap.docId); // 查找对应文档元数据。
      if (doc) { // 文档仍存在时加入问题列表。
        issueList.push({ doc, snapshot: snap }); // 推入待同步条目。
      }
    }
    return issueList; // 返回异常文档集合。
  });

  // 当前正常存在的全部文件夹列表（供回收站恢复重选目录使用）。
  const activeFolderList = computed<DocItem[]>(() => {
    return documents.value.filter((item) => item.isFolder); // 过滤全部文件夹节点。
  });

  // 当前文档从根目录到直接父目录的祖先路径链。
  const breadcrumbFolderList = computed<DocItem[]>(() => {
    if (!activeDoc.value) { // 无激活文档时返回空路径。
      return []; // 不渲染面包屑目录。
    }
    const nodeMap = new Map<string, DocItem>(); // 构建节点编号查找表。
    for (const item of documents.value) { // 填充全量节点。
      nodeMap.set(item.id, item); // 记录映射关系。
    }
    const chain: DocItem[] = []; // 存放有序祖先目录。
    let cursor = activeDoc.value.parentId; // 从直接父目录开始向上回溯。
    while (cursor) { // 逐级回溯直到根目录。
      const folder = nodeMap.get(cursor); // 查找当前父目录。
      if (!folder) { // 防止断链导致死循环。
        break; // 终止回溯。
      }
      chain.unshift(folder); // 头部插入保持根到叶顺序。
      cursor = folder.parentId; // 继续上移一级。
    }
    return chain; // 返回祖先目录链。
  });

  // 目录与保存修订签名，供反向链接弹窗按需感知文档变化。
  const documentRevision = computed<string>(() => {
    return documents.value.map((item) => `${item.id}:${item.updatedAt}`).join('|'); // 仅拼接编号与时间戳。
  });

  /**
   * 递增正文按需加载序号，使所有在途的旧文档加载响应失效（用于整库恢复隔离）。
   */
  function invalidateContentLoad(): void {
    activeContentLoadSeq += 1; // 递增版本号隔离过期请求。
  }

  /**
   * 显式更新本地草稿恢复弹窗显隐状态。
   * @param visible 是否显示草稿恢复弹窗。
   */
  function setDraftModalVisible(visible: boolean): void {
    draftModalVisible.value = visible; // 通过显式方法变更状态。
  }

  /**
   * 显式更新旧版数据迁移异常状态。
   * @param issue 新的迁移异常对象或空值。
   */
  function setMigrationIssue(issue: MigrationIssueState): void {
    migrationIssue.value = issue; // 通过显式方法变更状态。
  }

  /**
   * 显式设置或关闭冲突弹窗绑定的文档编号。
   * @param docId 冲突文档编号或空值。
   */
  function setConflictModalDocId(docId: string | null): void {
    conflictModalDocId.value = docId; // 通过显式方法变更冲突弹窗状态。
  }

  /**
   * 收集目标节点及其所有子孙节点的编号列表。
   * @param rootId 起始节点编号。
   * @returns 包含自身与全部后代的编号数组。
   */
  function collectSubtreeIds(rootId: string): string[] {
    const idSet = new Set<string>([rootId]); // 初始化包含根节点。
    let expanded = true; // 标记本轮是否发现新后代。
    while (expanded) { // 广度优先迭代扩展子树。
      expanded = false; // 每轮开始重置扩展标记。
      for (const item of documents.value) { // 扫描全量目录节点。
        if (item.parentId && idSet.has(item.parentId) && !idSet.has(item.id)) { // 命中直接子节点。
          idSet.add(item.id); // 加入子树集合。
          expanded = true; // 继续向下层扩展。
        }
      }
    }
    return Array.from(idSet); // 转为数组返回。
  }

  /**
   * 按需拉取单篇文档完整正文，携带序号防止快速切换时的旧响应覆盖，并保护本地未保存脏数据。
   * @param docId 目标文档编号。
   * @param loadOptions 是否为切换当前文档触发的加载选项。
   * @returns 加载后的文档对象，请求过期或不存在时返回空。
   */
  async function ensureDocContentLoaded(
    docId: string, // 目标文档编号。
    loadOptions?: { forActiveSwitch?: boolean }, // 切换场景需参与竞态序号校验。
  ): Promise<DocItem | null> {
    const existing = documents.value.find((doc) => doc.id === docId); // 查找内存中的节点。
    if (!existing || existing.isFolder) { // 节点不存在或为文件夹时直接返回。
      return existing ?? null; // 文件夹无需加载正文。
    }
    if (loadedContentIds.has(docId)) { // 已加载过完整正文时直接复用内存版本。
      return existing; // 避免重复网络请求。
    }

    const reqSeq = loadOptions?.forActiveSwitch ? ++activeContentLoadSeq : activeContentLoadSeq; // 切换文档时分配新序号。
    try { // 向服务端请求单篇完整文档。
      const fullDoc = await fetchDocumentByIdApi(docId); // 拉取完整正文与元数据。
      if (loadOptions?.forActiveSwitch && reqSeq !== activeContentLoadSeq) { // 快速切换后丢弃过期响应。
        return null; // 防止旧正文覆盖新选文档。
      }

      loadedContentIds.add(docId); // 标记该文档正文已就绪。
      serverUpdatedAtMap.set(docId, fullDoc.updatedAt); // 同步最新服务端版本基线。
      const snap = saveManager.getSnapshot(docId); // 检查是否存在未同步本地修改。
      if (!snap.hasPendingChanges) { // 仅无本地脏数据时覆盖为服务端完整内容。
        documents.value = documents.value.map((item) => (item.id === docId ? fullDoc : item)); // 更新内存文档对象。
        return fullDoc; // 返回服务端完整文档。
      }
      return documents.value.find((item) => item.id === docId) ?? fullDoc; // 保留本地未同步修改。
    } catch (err) { // 网络或服务异常时降级保留元数据。
      console.error('按需加载文档正文失败:', err); // 记录错误日志便于排查。
      return existing; // 兜底返回已有节点对象。
    }
  }

  /**
   * 获取指定文档的完整正文内容，加载失败时抛出异常以阻止基于空正文的模板保存或导出。
   * @param docId 目标文档编号。
   * @returns 确认已加载完整正文的文档对象。
   */
  async function getCompleteDocument(docId: string): Promise<DocItem> {
    const source = await ensureDocContentLoaded(docId); // 按需拉取目标文档正文。
    if (!source || !loadedContentIds.has(docId)) { // 校验正文是否真正加载成功。
      throw new Error('未能加载文档正文，请重试'); // 交由调用弹窗保留用户操作并提示。
    }
    return source; // 返回工作区内的完整文档内容。
  }

  /**
   * 首屏初始化文档目录、旧版数据迁移、激活文档正文加载以及本地草稿检测。
   */
  async function initWorkspaceDocuments(): Promise<void> {
    let docList = await fetchDocumentsApi({ metaOnly: true }); // 首屏仅拉取目录元数据提升启动速度。

    const migrationResult = await runLegacyMigration(localStorage, migrateLocalDocsApi); // 执行安全旧数据迁移。
    if (migrationResult.status === 'success') { // 迁移成功时采用服务端返回的完整列表。
      docList = migrationResult.docs; // 替换目录列表。
      for (const doc of docList) { // 标记迁移返回的普通文档正文已加载。
        if (!doc.isFolder) { // 仅处理普通文档。
          loadedContentIds.add(doc.id); // 登记正文缓存状态。
        }
      }
      migrationIssue.value = null; // 清除迁移异常提示。
    } else if (migrationResult.status === 'parse-error' || migrationResult.status === 'request-error') { // 迁移失败保留原数据并提示。
      migrationIssue.value = migrationResult; // 展示顶部迁移告警横幅。
    }

    let editableDocList = docList.filter((item) => !item.isFolder); // 筛选可编辑的普通文档。
    if (editableDocList.length === 0) { // 资料库无文档时自动创建兜底空白文档。
      const created = await createDocumentApi({ title: '无标题文档', isFolder: false, parentId: null }); // 新建兜底文档。
      loadedContentIds.add(created.id); // 新建响应已含完整正文。
      docList = [created, ...docList]; // 写入目录头部。
      editableDocList = [created]; // 更新可编辑文档数组。
    }

    syncServerVersions(docList); // 登记全部文档的服务端版本基线。
    documents.value = docList; // 写入全量目录状态。

    const lastDocId = loadActiveDocId(); // 尝试恢复上次关闭时的文档。
    const matched = Boolean(lastDocId && editableDocList.some((doc) => doc.id === lastDocId)); // 校验上次文档是否仍存在。
    const initialActiveId = matched && lastDocId ? lastDocId : editableDocList[0].id; // 确定首屏打开的目标文档。
    activeDocId.value = initialActiveId; // 设定当前激活编号。
    await ensureDocContentLoaded(initialActiveId, { forActiveSwitch: true }); // 按需加载首屏文档完整正文。

    const rawDraftMap = loadAllDrafts(); // 读取本地未提交草稿集合。
    for (const draftDocId of Object.keys(rawDraftMap)) { // 为有草稿的文档补齐服务端正文以准确对比。
      if (documents.value.some((doc) => doc.id === draftDocId && !doc.isFolder)) { // 仅处理仍存在的普通文档。
        await ensureDocContentLoaded(draftDocId); // 拉取对应服务端正文。
      }
    }
    const candidateList = detectDraftRecoveryCandidates(documents.value, rawDraftMap); // 计算待决策草稿候选清单。
    if (candidateList.length > 0) { // 存在待恢复草稿时打开弹窗由用户决策。
      draftCandidates.value = candidateList; // 写入候选列表。
      draftModalVisible.value = true; // 自动打开草稿恢复弹窗。
    }
  }

  /**
   * 切换当前打开文档：独立冲刷上一篇文档并按需拉取目标正文。
   * @param nextId 目标文档编号。
   */
  function handleSelectDoc(nextId: string): void {
    onCloseDrawer(); // 窄屏下收起临时抽屉露出正文。
    selectedFolderId.value = null; // 主动打开文档后清除手动选中的导入文件夹。
    const wasInTrash = activeView.value === 'trash'; // 记录切换前是否处于回收站页面。
    activeView.value = 'editor'; // 切回文档编辑视图。
    openedDocs.recordOpenedDoc(nextId); // 按最新操作时间置顶左侧已打开记录。
    if (nextId === activeDocId.value && !wasInTrash) { // 已在编辑同一篇文档时无需重复切换。
      return; // 直接结束。
    }
    const prevId = activeDocId.value; // 记录切换前的文档编号。
    if (prevId && prevId !== nextId) { // 独立冲刷上一篇文档的待保存修改。
      void saveManager.flush(prevId); // 异步冲刷，失败不阻断新文档编辑。
    }
    activeDocId.value = nextId; // 立即更新当前激活文档编号。
    failedPopoverVisible.value = false; // 收起顶栏待同步文档浮层。
    void ensureDocContentLoaded(nextId, { forActiveSwitch: true }); // 按需加载目标文档正文。
  }

  /**
   * 乐观更新当前文档内存状态并将补丁入队至按文档隔离的串行保存队列。
   * @param patch 本次变更的标题、图标或正文字段。
   */
  function updateActiveDoc(patch: DocPatch): void {
    const targetId = activeDoc.value?.id; // 固定本次变更归属的真实文档编号。
    if (!targetId) { // 无激活文档时忽略变更。
      return; // 防御性退出。
    }
    openedDocs.recordOpenedDoc(targetId); // 编辑时按操作时间置顶左侧历史栏。
    documents.value = documents.value.map((item) => { // 乐观更新内存以保持输入零延迟。
      return item.id === targetId ? { ...item, ...patch, updatedAt: Date.now() } : item; // 仅更新目标文档。
    });
    saveManager.enqueue(targetId, patch); // 入队当前文档独立的串行防抖队列。
  }

  /**
   * 手动重试或立即同步指定文档。
   * @param docId 目标文档编号。
   */
  async function handleRetrySave(docId: string): Promise<void> {
    await saveManager.retry(docId); // 立即提交该文档保留的全部脏字段。
  }

  /**
   * 定位并切换到指定的失败或草稿文档。
   * @param docId 异常文档编号。
   */
  function handleLocateIssueDoc(docId: string): void {
    handleSelectDoc(docId); // 切换并加载目标文档。
    failedPopoverVisible.value = false; // 收起待同步浮层。
  }

  /**
   * 离开文档编辑页前执行安全保存校验，保存失败或存在版本冲突时留在原页。
   * @returns 是否允许离开当前文档编辑页。
   */
  async function ensureCanLeaveEditor(): Promise<boolean> {
    if (activeView.value !== 'editor' || !activeDoc.value) { // 非编辑视图无需保存拦截。
      return true; // 允许直接切换。
    }
    const docId = activeDoc.value.id; // 当前正在编辑的文档编号。
    await saveManager.flush(docId); // 先冲刷当前文档待提交修改。
    const snap = saveManager.getSnapshot(docId); // 检查冲刷后的真实保存状态。
    if (snap.status === 'error' || snap.isConflict) { // 落盘失败或存在冲突时阻断离开。
      showMessage(
        snap.isConflict ? '当前文档存在版本冲突，请先处理后再切换' : '当前文档保存失败，请先重试保存后再切换',
        'error',
      ); // 明确告知阻断原因。
      return false; // 阻止离开编辑页。
    }
    return true; // 已安全保存，允许离开。
  }

  /**
   * 确认恢复指定文档的本地未提交草稿到编辑器。
   * @param candidate 待恢复的草稿候选条目。
   */
  async function handleRestoreDraft(candidate: DraftRecoveryCandidate): Promise<void> {
    if (candidate.hasNewerServerVersion) { // 服务端有更新版本时要求二次确认。
      const confirmed = await showConfirm('该文档在服务端已有更新版本，确定要用本地草稿覆盖当前内容吗？'); // 弹出确认框。
      if (!confirmed) { // 用户取消时保留原状。
        return; // 终止恢复。
      }
    }
    documents.value = documents.value.map((item) => { // 将草稿补丁合并至内存文档。
      return item.id === candidate.docId ? { ...item, ...candidate.draft.patch } : item; // 仅更新目标文档。
    });
    activeView.value = 'editor'; // 切回文档编辑视图。
    activeDocId.value = candidate.docId; // 激活被恢复草稿的文档。
    saveManager.markLocalDraft(candidate.docId, candidate.draft.patch); // 标记为“仅存本地草稿”等待手动或编辑同步。
    draftCandidates.value = draftCandidates.value.filter((item) => item.docId !== candidate.docId); // 移出待决策候选。
    if (draftCandidates.value.length === 0) { // 所有候选均处理完毕时关闭弹窗。
      draftModalVisible.value = false; // 自动收起草稿弹窗。
    }
  }

  /**
   * 将本地未提交草稿另存为独立新文档副本，保留原文档的服务端版本不受修改（DOC-18）。
   * @param candidate 待另存为副本的草稿候选条目。
   */
  async function handleSaveDraftAsCopy(candidate: DraftRecoveryCandidate): Promise<void> {
    try { // 创建独立副本并清理原文档本地草稿。
      const loadedSource = (await ensureDocContentLoaded(candidate.docId)) ?? candidate.doc; // 确保未改动的正文也被补齐。
      const mergedTitle = candidate.draft.patch.title ?? loadedSource.title ?? '无标题文档'; // 合并草稿标题。
      const mergedIcon = candidate.draft.patch.icon ?? loadedSource.icon; // 合并草稿图标。
      const mergedContent = candidate.draft.patch.content ?? loadedSource.content ?? '<p></p>'; // 合并草稿正文。
      const copy = await createDocumentApi({ // 写入独立草稿副本。
        title: `${mergedTitle || '无标题文档'}（草稿副本）`, // 明确标注为草稿副本。
        icon: mergedIcon, // 保留图标。
        content: mergedContent, // 保留草稿正文。
        isFolder: false, // 文档类型。
        parentId: loadedSource.parentId, // 放置在与原文档相同的目录。
      });
      loadedContentIds.add(copy.id); // 副本已含完整正文。
      serverUpdatedAtMap.set(copy.id, copy.updatedAt); // 登记新副本版本基线。
      documents.value = [copy, ...documents.value]; // 插入目录头部。
      removeLocalDraft(candidate.docId); // 移除已另存的旧本地草稿。
      draftCandidates.value = draftCandidates.value.filter((item) => item.docId !== candidate.docId); // 移出待决策候选。
      if (draftCandidates.value.length === 0) { // 所有候选处理完毕后关闭弹窗。
        draftModalVisible.value = false; // 自动收起草稿弹窗。
      }
      activeView.value = 'editor'; // 切到文档编辑视图。
      activeDocId.value = copy.id; // 立即打开新生成的草稿副本。
      openedDocs.recordDocVisit(copy.id); // 登记新副本访问记录。
      showMessage('已将草稿另存为独立副本', 'success'); // 提示另存成功。
    } catch (err) { // 另存失败时保留原草稿并提示重试。
      showMessage(err instanceof Error ? err.message : '另存草稿副本失败，请重试', 'error'); // 展示可读失败原因。
      console.error('另存草稿副本失败:', err); // 记录错误日志。
    }
  }

  /**
   * 丢弃指定文档的本地草稿并保留服务端版本。
   * @param docId 目标文档编号。
   */
  function handleDiscardDraft(docId: string): void {
    removeLocalDraft(docId); // 从本地存储移除该草稿。
    draftCandidates.value = draftCandidates.value.filter((item) => item.docId !== docId); // 移出待决策候选。
    if (draftCandidates.value.length === 0) { // 候选清空时关闭弹窗。
      draftModalVisible.value = false; // 自动收起草稿弹窗。
    }
  }

  /**
   * 重试旧版 localStorage 文档迁移。
   */
  async function handleRetryLegacyMigration(): Promise<void> {
    if (retryingMigration.value) { // 重试进行中时防重入。
      return; // 忽略重复点击。
    }
    retryingMigration.value = true; // 开启重试加载态。
    try { // 重新执行安全幂等迁移。
      const result = await runLegacyMigration(localStorage, migrateLocalDocsApi); // 调用迁移工具。
      if (result.status === 'success') { // 迁移成功刷新目录与版本基线。
        syncServerVersions(result.docs); // 同步最新服务端时间戳。
        documents.value = result.docs; // 替换目录列表。
        migrationIssue.value = null; // 清除告警横幅。
      } else if (result.status === 'none') { // 无需迁移时直接关闭横幅。
        migrationIssue.value = null; // 清除告警横幅。
      } else { // 仍然失败时更新错误原因。
        migrationIssue.value = result; // 保留告警供再次重试。
      }
    } finally { // 无论成功失败均恢复按钮状态。
      retryingMigration.value = false; // 关闭重试加载态。
    }
  }

  /**
   * 多窗口冲突处理：将本地修改另存为独立副本，原文档恢复为服务端最新版本。
   */
  async function handleConflictSaveAsCopy(): Promise<void> {
    const ctx = conflictContext.value; // 读取当前冲突上下文。
    if (!ctx) { // 无冲突数据时退出。
      return; // 防御性返回。
    }
    try { // 创建新文档保存本地修改。
      const copy = await createDocumentApi({
        title: `${ctx.localDoc.title || '无标题文档'}（冲突副本）`, // 清晰标注冲突副本。
        icon: ctx.localDoc.icon, // 复用原文档图标。
        content: ctx.localDoc.content, // 保留本地完整正文。
        isFolder: false, // 文档类型。
        parentId: ctx.localDoc.parentId, // 放置于同级目录。
      });
      serverUpdatedAtMap.set(copy.id, copy.updatedAt); // 记录副本版本基线。
      serverUpdatedAtMap.set(ctx.serverDoc.id, ctx.serverDoc.updatedAt); // 更新原文档为服务端基线。
      documents.value = [ // 追加副本并恢复原文档为服务端最新版本。
        copy, // 插入新建的冲突副本。
        ...documents.value.map((item) => (item.id === ctx.serverDoc.id ? ctx.serverDoc : item)), // 替换原文档。
      ];
      saveManager.discardPending(ctx.localDoc.id); // 清理原文档冲突与待发补丁。
      conflictModalDocId.value = null; // 关闭冲突弹窗。
      loadedContentIds.add(copy.id); // 副本已含完整正文。
      activeDocId.value = copy.id; // 切换到新副本继续编辑。
    } catch (err) { // 创建副本失败时记录日志。
      console.error('另存冲突副本失败:', err); // 打印错误日志。
    }
  }

  /**
   * 多窗口冲突处理：以本地内容强制覆盖服务端版本。
   */
  async function handleConflictForceOverwrite(): Promise<void> {
    const ctx = conflictContext.value; // 读取当前冲突上下文。
    if (!ctx) { // 无冲突数据时退出。
      return; // 防御性返回。
    }
    conflictModalDocId.value = null; // 关闭冲突弹窗。
    await saveManager.retry(ctx.localDoc.id, { force: true }); // 携带强制覆盖标识重新提交。
  }

  /**
   * 多窗口冲突处理：放弃本地修改并采用服务端最新版本。
   */
  function handleConflictUseServer(): void {
    const ctx = conflictContext.value; // 读取当前冲突上下文。
    if (!ctx) { // 无冲突数据时退出。
      return; // 防御性返回。
    }
    serverUpdatedAtMap.set(ctx.serverDoc.id, ctx.serverDoc.updatedAt); // 更新服务端版本基线。
    documents.value = documents.value.map((item) => { // 用服务端版本替换本地内容。
      return item.id === ctx.serverDoc.id ? ctx.serverDoc : item; // 替换目标文档。
    });
    saveManager.discardPending(ctx.localDoc.id); // 清空待发补丁与本地草稿。
    conflictModalDocId.value = null; // 关闭冲突弹窗。
  }

  /**
   * 在指定父目录或根目录下新建空白文档。
   * @param parentId 目标父目录编号，空值表示根目录。
   */
  async function handleCreateDoc(parentId: string | null = null): Promise<void> {
    const prevId = activeDoc.value?.id; // 记录当前激活文档编号。
    if (prevId) { // 异步冲刷旧文档修改，不阻断新建流程。
      void saveManager.flush(prevId); // 后台冲刷上一篇文档。
    }
    try { // 调用后端接口创建新文档。
      showMessage('创建中...', 'loading'); // 展示创建进度提示。
      const created = await createDocumentApi({ title: '无标题文档', isFolder: false, parentId }); // 写入 SQLite。
      loadedContentIds.add(created.id); // 新建文档已含完整正文。
      serverUpdatedAtMap.set(created.id, created.updatedAt); // 登记版本基线。
      documents.value = [created, ...documents.value]; // 插入目录头部。
      activeView.value = 'editor'; // 切回文档编辑视图。
      activeDocId.value = created.id; // 立即打开新文档。
      showMessage('新建页面成功', 'success'); // 替换进度提示为成功反馈。
    } catch (err) { // 创建失败时提示并记录日志。
      showMessage('新建页面失败', 'error'); // 展示失败提示。
      console.error('新建文档失败:', err); // 打印错误日志。
    }
  }

  /**
   * 校验文件夹名称是否合法且在同级目录下不重名（DOC-03）。
   * @param rawName 用户输入的原始名称。
   * @param parentId 目标父目录编号，null 表示根目录。
   * @param excludeId 可选排除的自身节点编号（重命名场景）。
   * @returns 校验失败时返回中文提示，合法时返回 null。
   */
  function validateFolderName(rawName: string, parentId: string | null, excludeId?: string): string | null {
    const trimmed = rawName.trim(); // 去除首尾空白。
    if (trimmed.length === 0) { // 拦截空白名称。
      return '文件夹名称不能为空'; // 返回空名提示。
    }
    if (/[\\/]/.test(trimmed)) { // 拦截正斜杠与反斜杠。
      return '文件夹名称不能包含斜杠（/ 或 \\）'; // 返回非法字符提示。
    }
    const duplicated = documents.value.some((item) => { // 检查同级是否已有同名文件夹。
      return item.isFolder && item.parentId === parentId && item.id !== excludeId && item.title.trim() === trimmed; // 仅比对同级目录节点。
    });
    if (duplicated) { // 命中同级重名。
      return `同级目录下已存在名为「${trimmed}」的文件夹`; // 返回重名提示。
    }
    return null; // 全部校验通过。
  }

  /**
   * 在指定父目录或根目录下新建文件夹。
   * @param parentId 目标父目录编号，空值表示根目录。
   */
  async function handleCreateFolder(parentId: string | null = null): Promise<void> {
    const folderName = await showPrompt('请输入新建文件夹名称：', '新建文件夹'); // 弹出名称输入框。
    if (folderName === null) { // 用户取消时直接退出。
      return; // 不执行创建。
    }
    const validationError = validateFolderName(folderName, parentId); // 拦截空名、含斜杠或同级重名（DOC-03）。
    if (validationError) { // 名称不合法时拦截并提示。
      showMessage(validationError, 'error'); // 展示具体校验原因。
      return; // 终止创建。
    }
    const trimmed = folderName.trim(); // 使用规整后的合法目录名。
    try { // 持久化新文件夹到 SQLite。
      showMessage('创建中...', 'loading'); // 展示创建进度。
      const created = await createDocumentApi({ title: trimmed, isFolder: true, parentId }); // 创建文件夹节点。
      documents.value = [created, ...documents.value]; // 更新目录树列表。
      showMessage('新建文件夹成功', 'success'); // 反馈创建成功。
    } catch (err) { // 创建失败时提示并记录日志。
      showMessage(err instanceof Error ? err.message : '新建文件夹失败', 'error'); // 展示服务端返回或默认失败提示。
      console.error('新建文件夹失败:', err); // 打印错误日志。
    }
  }

  /**
   * 重命名文件夹或文档并通过串行保存队列落盘。
   * @param payload 目标节点编号与新标题。
   */
  async function handleRenameNode(payload: { id: string; title: string }): Promise<void> {
    const { id, title } = payload; // 解构目标编号与新标题。
    const target = documents.value.find((item) => item.id === id); // 查找目标节点。
    if (!target) { // 节点不存在时直接退出。
      return; // 防御性返回。
    }
    let nextTitle = title; // 默认使用传入标题。
    if (target.isFolder) { // 文件夹重命名执行空名、斜杠与同级重名校验（DOC-03）。
      const validationError = validateFolderName(title, target.parentId, target.id); // 执行目录名校验。
      if (validationError) { // 校验不通过时拦截并提示。
        showMessage(validationError, 'error'); // 展示失败原因。
        return; // 不执行乐观更新与保存。
      }
      nextTitle = title.trim(); // 使用规整后的名称。
    } else { // 重命名普通文档时置顶左侧历史栏。
      openedDocs.recordOpenedDoc(id); // 更新操作顺序。
    }
    documents.value = documents.value.map((item) => { // 乐观更新标题。
      return item.id === id ? { ...item, title: nextTitle, updatedAt: Date.now() } : item; // 仅修改目标节点。
    });
    saveManager.enqueue(id, { title: nextTitle }); // 纳入按文档隔离的保存队列防止与正文冲突。
    await saveManager.flush(id); // 立即冲刷落盘。
  }

  /**
   * 在同级目录下复制指定文档的完整副本。
   * @param source 待复制的源文档对象。
   */
  async function handleDuplicateDoc(source: DocItem): Promise<void> {
    const prevId = activeDoc.value?.id; // 记录当前激活文档编号。
    if (prevId) { // 异步冲刷旧文档修改，不阻断复制。
      void saveManager.flush(prevId); // 后台冲刷上一篇文档。
    }
    const loadedSource = (await ensureDocContentLoaded(source.id)) ?? source; // 复制前确保拉取完整正文。
    try { // 写入新文档副本。
      const copy = await createDocumentApi({
        title: `${loadedSource.title || '无标题文档'}（副本）`, // 构造副本标题。
        icon: loadedSource.icon, // 复用源文档图标。
        content: loadedSource.content, // 完整拷贝正文内容。
        isFolder: false, // 标记为普通文档。
        parentId: loadedSource.parentId, // 保留相同父目录。
      });
      loadedContentIds.add(copy.id); // 副本已含完整正文。
      documents.value = [copy, ...documents.value]; // 插入目录头部。
      serverUpdatedAtMap.set(copy.id, copy.updatedAt); // 登记副本版本基线。
      activeView.value = 'editor'; // 切回文档编辑视图。
      activeDocId.value = copy.id; // 立即打开新建副本。
    } catch (err) { // 复制异常时记录日志。
      console.error('复制文档副本失败:', err); // 打印错误日志。
    }
  }

  /**
   * 拖拽移动文档或文件夹到目标父目录。
   * @param payload 目标节点编号与新的父目录编号。
   */
  async function handleMoveNode(payload: { id: string; targetParentId: string | null }): Promise<void> {
    const { id, targetParentId } = payload; // 解构移动参数。
    try { // 提交后端校验并持久化移动结果。
      const updated = await updateDocumentApi(id, { parentId: targetParentId }); // 写入新父目录。
      documents.value = documents.value.map((item) => (item.id === id ? updated : item)); // 同步内存列表。
    } catch (err) { // 循环移动或无效目录时弹窗提醒。
      await showAlert(err instanceof Error ? err.message : '移动失败'); // 展示失败原因。
    }
  }

  /**
   * 拖拽执行同级手动排序或跨目录精确落点插入，合并元数据且不丢失本地已加载正文。
   * @param payload 拖拽重排位置描述参数。
   */
  async function handleReorderNode(payload: {
    id: string; // 被拖拽节点编号。
    targetParentId: string | null; // 目标父目录编号。
    anchorId: string | null; // 参考锚点编号。
    position: 'before' | 'after' | 'inside'; // 相对锚点的落点位置。
  }): Promise<void> {
    try { // 提交后端原子重排请求。
      const metaList = await reorderDocumentApi(payload); // 取回重排后的有序元数据。
      const metaMap = new Map(metaList.map((meta) => [meta.id, meta])); // 构建查找表。
      documents.value = documents.value.map((item) => { // 仅合并父目录与排序权重。
        const fresh = metaMap.get(item.id); // 读取最新元数据。
        if (!fresh) { // 未在返回列表中的节点保持原样。
          return item; // 兜底保留。
        }
        return { ...item, parentId: fresh.parentId, sortOrder: fresh.sortOrder }; // 保留本地正文与编辑状态。
      });
    } catch (err) { // 非法循环或排序失败时弹窗提醒。
      await showAlert(err instanceof Error ? err.message : '排序失败'); // 展示错误提示。
    }
  }

  /**
   * 将服务端已删除的节点编号同步到保存队列、历史记录、目录列表，并在空库时自动补建兜底文档。
   * @param deletedIdList 服务端实际移入回收站的节点编号列表。
   */
  async function applyDeletedDocuments(deletedIdList: string[]): Promise<void> {
    saveManager.markDeleted(deletedIdList); // 清理已完成删除节点的保存状态。
    openedDocs.removeDeletedDocs(deletedIdList); // 同步清理最近浏览与左侧历史栏。
    const deletedSet = new Set(deletedIdList); // 构建查重集合。
    if (selectedFolderId.value && deletedSet.has(selectedFolderId.value)) { // 导入默认目录被删时清空选择。
      selectedFolderId.value = null; // 避免下次导入写入无效目录。
    }
    const remainingList = documents.value.filter((item) => { // 移除所有被删子树节点。
      return !deletedSet.has(item.id); // 仅保留剩余节点。
    });
    const nextDocument = remainingList.find((item) => { // 寻找下一个可编辑的普通文档。
      return !item.isFolder; // 排除文件夹节点。
    });
    if (!nextDocument) { // 目录删空时按规范自动新建兜底文档。
      const fresh = await createDocumentApi({ title: '无标题文档', isFolder: false, parentId: null }); // 新建兜底文档。
      documents.value = [fresh, ...remainingList]; // 保留剩余文件夹并插入新文档。
      loadedContentIds.add(fresh.id); // 新建响应已含正文。
      syncServerVersions([fresh]); // 登记版本基线。
      activeDocId.value = fresh.id; // 激活兜底文档。
    } else { // 仍有剩余文档时更新列表并按需切换。
      documents.value = remainingList; // 更新内存目录。
      if (deletedSet.has(activeDocId.value)) { // 仅当前文档被删除时自动切换。
        handleSelectDoc(nextDocument.id); // 复用按需加载流程。
      }
    }
    if (activeView.value === 'trash') { // 当前处于回收站页面时实时刷新列表。
      await onRefreshTrash(); // 拉取最新回收站数据。
    }
  }

  /**
   * 删除指定文档或级联删除文件夹及其子项至回收站，删除前先确保子树修改已落盘。
   * @param docId 待删除节点编号。
   */
  async function handleDeleteDoc(docId: string): Promise<void> {
    const target = documents.value.find((item) => item.id === docId); // 查找目标节点。
    const confirmMsg = target?.isFolder // 文件夹明确说明包含子项。
      ? '文件夹及其内部所有子文件夹和文档将进入回收站，可在回收站恢复。'
      : '删除的内容将进入回收站，可在回收站恢复。'; // 按现有回收站能力说明后果。
    if (!(await showConfirm(confirmMsg, {
      title: `是否删除：${target?.title || '无标题文档'}？`, // 标题安全展示完整名称。
      confirmText: '删除', // 按钮明确表达操作。
      danger: true, // 使用公共危险确认样式。
    }))) { // 用户取消时直接退出。
      return; // 不执行删除。
    }

    const subtreeIdList = collectSubtreeIds(docId); // 收集将要被级联删除的全部节点。
    await Promise.all(subtreeIdList.map((key) => saveManager.flush(key))); // 删除前等待子树修改落盘。
    if (subtreeIdList.some((key) => saveManager.getSnapshot(key).hasPendingChanges)) { // 存在保存失败或冲突时阻断删除。
      showMessage('仍有修改未保存，请重试保存后再删除', 'error'); // 保留草稿供重试。
      return; // 终止删除。
    }

    let deleted = false; // 区分服务端删除失败与后续界面更新失败。
    try { // 执行级联软删除。
      showMessage('删除中...', 'loading'); // 展示删除进度。
      const deletedIdList = await deleteDocumentApi(docId); // 请求服务端移入回收站。
      deleted = true; // 服务端已完成提交。
      await applyDeletedDocuments(deletedIdList); // 同步清理工作区状态。
      showMessage('已删除', 'success'); // 展示删除完成提示。
    } catch (err) { // 区分异常阶段给出准确反馈。
      showMessage(deleted ? '已删除，但页面更新失败，请刷新' : '删除失败', 'error'); // 提示失败结果。
      console.error('删除失败:', err); // 打印错误日志。
    }
  }

  /**
   * 切换指定文档的置顶收藏状态并立即通过队列落盘。
   * @param docId 目标文档编号。
   */
  async function handleTogglePin(docId: string): Promise<void> {
    const target = documents.value.find((item) => item.id === docId); // 查找目标节点。
    if (!target) { // 未找到时直接退出。
      return; // 防御性返回。
    }
    const nextPinned = !target.pinned; // 计算目标置顶状态。
    documents.value = documents.value.map((item) => { // 乐观更新置顶标记。
      return item.id === docId ? { ...item, pinned: nextPinned } : item; // 仅更新目标文档。
    });
    saveManager.enqueue(docId, { pinned: nextPinned }); // 入队避免与其他字段保存冲突。
    await saveManager.flush(docId); // 立即落盘。
  }

  /**
   * 将指定文档导出为 Markdown 文件（若正文未加载则先按需拉取，存在格式降级时二次确认）。
   * @param doc 待导出的文档对象。
   */
  async function handleExportSpecificDoc(doc: DocItem): Promise<void> {
    try { // 加载完整正文并转换。
      const fullDoc = await getCompleteDocument(doc.id); // 确保获取完整正文而非空占位。
      const warningSet = new Set<string>(); // 收集 Markdown 转换中的降级提示。
      const markdown = htmlToMarkdown(fullDoc.content, fullDoc.title, warningSet); // 执行 HTML 到 Markdown 转换。
      if (warningSet.size > 0) { // 存在格式降级时征求用户确认。
        const confirmed = await showConfirm(`${[...warningSet].join('\n')}\n继续导出 Markdown 吗？`); // 弹出降级确认框。
        if (!confirmed) { // 取消时中止下载。
          return; // 不生成文件。
        }
      }
      downloadMarkdownFile(fullDoc.title, markdown); // 触发浏览器下载 Markdown 文件。
    } catch (error) { // 捕获加载或转换异常并统一提示。
      showMessage(error instanceof Error ? error.message : '导出失败，请重试', 'error'); // 反馈失败原因。
    }
  }

  /**
   * 导出当前正在编辑的文档为 Markdown 文件。
   */
  function handleExportCurrentMarkdown(): void {
    if (activeDoc.value) { // 存在激活文档时复用单文档导出流程。
      void handleExportSpecificDoc(activeDoc.value); // 执行导出。
    }
  }

  return {
    draftModalVisible, // 暴露草稿恢复弹窗显隐状态。
    migrationIssue, // 暴露旧版数据迁移异常状态。
    retryingMigration, // 暴露迁移重试加载态。
    activeDoc, // 暴露当前激活文档派生状态。
    activeSaveSnapshot, // 暴露当前保存快照派生状态。
    activeSaveLabel, // 暴露当前保存状态中文文案。
    conflictContext, // 暴露多窗口冲突双版本上下文。
    otherIssueDocList, // 暴露其他待同步文档列表。
    activeFolderList, // 暴露正常文件夹列表。
    breadcrumbFolderList, // 暴露当前文档祖先路径链。
    documentRevision, // 暴露全量文档修订签名。
    invalidateContentLoad, // 暴露正文加载竞态失效方法。
    setDraftModalVisible, // 暴露草稿弹窗显隐修改方法。
    setMigrationIssue, // 暴露迁移异常状态修改方法。
    setConflictModalDocId, // 暴露冲突弹窗目标修改方法。
    ensureDocContentLoaded, // 暴露按需正文加载方法。
    getCompleteDocument, // 暴露完整文档读取方法。
    initWorkspaceDocuments, // 暴露首屏文档初始化方法。
    handleSelectDoc, // 暴露文档切换方法。
    updateActiveDoc, // 暴露当前文档乐观更新与入队保存方法。
    handleRetrySave, // 暴露手动重试保存方法。
    handleLocateIssueDoc, // 暴露定位异常文档方法。
    ensureCanLeaveEditor, // 暴露离开编辑页保存校验方法。
    handleRestoreDraft, // 暴露恢复草稿方法。
    handleSaveDraftAsCopy, // 暴露草稿另存副本方法（DOC-18）。
    handleDiscardDraft, // 暴露丢弃草稿方法。
    handleRetryLegacyMigration, // 暴露旧版数据迁移重试方法。
    handleConflictSaveAsCopy, // 暴露冲突另存副本方法。
    handleConflictForceOverwrite, // 暴露冲突强制覆盖方法。
    handleConflictUseServer, // 暴露冲突采用服务端版本方法。
    handleCreateDoc, // 暴露新建文档方法。
    handleCreateFolder, // 暴露新建文件夹方法。
    handleRenameNode, // 暴露重命名节点方法。
    handleDuplicateDoc, // 暴露复制文档副本方法。
    handleMoveNode, // 暴露拖拽移动节点方法。
    handleReorderNode, // 暴露拖拽排序重排方法。
    handleDeleteDoc, // 暴露删除文档或文件夹方法。
    handleTogglePin, // 暴露切换置顶状态方法。
    handleExportSpecificDoc, // 暴露导出指定文档方法。
    handleExportCurrentMarkdown, // 暴露导出当前文档方法。
  };
}
