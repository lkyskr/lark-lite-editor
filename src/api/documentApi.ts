import { request, readJson } from './client'; // 共享 JSON 传输、错误解析与取消处理。
import type {
  BacklinkSourceResInfo, // 反向链接分页来源摘要类型。
  DocItem, // 文档与文件夹节点类型。
  DocVersionItem, // 历史版本快照类型。
  DocumentBatchReqParams, // 批量移动或回收请求参数类型。
  DocumentBatchResInfo, // 批量操作响应类型。
  DocumentTagChangeResInfo, // 标签写入响应类型。
  DocumentTagReqParams, // 标签写入请求参数类型。
  DocumentTagResInfo, // 标签列表单项响应类型。
  ImportNodeReqParams, // 单节点导入请求参数类型。
} from '../types/document'; // 统一从 src/types/document 引入文档领域类型。

/**
 * 从本地 SQLite 后端拉取文件夹与文档节点列表（支持 metaOnly 仅拉取目录元数据 M05）
 */
export async function fetchDocumentsApi(options?: { metaOnly?: boolean }): Promise<DocItem[]> { // 导出拉取节点列表接口
  const query = options?.metaOnly ? '?metaOnly=1' : ''; // 拼接按需加载查询参数
  const res = await request(`/api/docs${query}`); // 发起 GET 请求
  const data = (await readJson(res, '拉取文档列表失败')) as { docs: DocItem[] }; // 解析 JSON 响应体
  return data.docs; // 返回节点数组
} // 拉取列表结束

/**
 * 按文档 ID 按需拉取单篇文档的完整正文内容（M05）
 */
export async function fetchDocumentByIdApi(id: string): Promise<DocItem> { // 导出单文档详情接口
  const res = await request(`/api/docs/${encodeURIComponent(id)}`); // 发起 GET 请求
  const data = (await readJson(res, '拉取文档正文失败')) as { doc: DocItem }; // 解析完整文档
  return data.doc; // 返回文档对象
} // 单文档详情接口结束

/**
 * 在 SQLite 中新建一个文件夹或文档节点（支持指定父文件夹 parentId）
 */
export async function createDocumentApi(
  input?: Partial<Pick<DocItem, 'title' | 'icon' | 'content' | 'pinned' | 'isFolder' | 'parentId'>>, // 节点初始字段
): Promise<DocItem> { // 导出新建节点接口
  const res = await request('/api/docs', { // 发起 POST 请求
    method: 'POST', // 请求方法
    body: JSON.stringify(input ?? {}), // 序列化初始字段
  }); // 请求结束
  const data = (await readJson(res, '新建节点失败')) as { doc: DocItem }; // 解析新建节点对象
  return data.doc; // 返回新建节点
} // 新建接口结束

/**
 * 前端多窗口版本冲突异常类（对应后端 HTTP 409 Conflict 响应 S08）
 */
export class DocumentConflictClientError extends Error { // 导出客户端版本冲突异常类
  public readonly isConflict = true as const; // 冲突特征标识位（供 saveManager 识别）
  public readonly serverDoc?: DocItem; // 服务端返回的最新文档快照

  constructor(message: string, serverDoc?: DocItem) { // 构造函数
    super(message); // 传入错误消息
    this.name = 'DocumentConflictClientError'; // 设置异常名称
    this.serverDoc = serverDoc; // 保存服务端文档
  } // 构造函数结束
} // 客户端冲突异常类结束

/**
 * 局部更新 SQLite 中指定节点的字段（含重命名、移动父目录、正文、置顶与乐观锁版本校验 S08）
 */
export async function updateDocumentApi(
  id: string, // 目标节点 ID
  patch: Partial<Pick<DocItem, 'title' | 'icon' | 'content' | 'pinned' | 'parentId'>>, // 局部更新字段
  options?: { expectedUpdatedAt?: number; force?: boolean }, // 可选乐观锁参数
): Promise<DocItem> { // 导出更新节点接口
  const payload: Record<string, unknown> = { ...patch }; // 组装请求体
  if (options?.expectedUpdatedAt !== undefined) payload.expectedUpdatedAt = options.expectedUpdatedAt; // 携带基线版本号
  if (options?.force) payload.force = true; // 携带强制覆盖标识

  const res = await request(`/api/docs/${encodeURIComponent(id)}`, { // 发起 PUT 请求
    method: 'PUT', // 请求方法
    body: JSON.stringify(payload), // 序列化更新内容与控制参数
  }); // 请求结束
  if (res.status === 409) { // 检测到多窗口版本冲突（S08）
    const conflictBody = (await res.json().catch(() => ({}))) as { error?: string; serverDoc?: DocItem }; // 解析冲突响应
    throw new DocumentConflictClientError(conflictBody.error || '文档已在其他窗口更新', conflictBody.serverDoc); // 抛出冲突异常
  } // 冲突判断结束
  const data = (await readJson(res, '保存失败')) as { doc: DocItem }; // 解析更新后的节点
  return data.doc; // 返回结果
} // 更新接口结束

/**
 * 同级手动排序或跨目录精确插入节点（M06）
 */
export async function reorderDocumentApi(params: {
  id: string; // 被移动节点 ID
  targetParentId: string | null; // 目标父目录 ID
  anchorId?: string | null; // 参考锚点节点 ID
  position?: 'before' | 'after' | 'inside'; // 落点位置
}): Promise<DocItem[]> { // 导出目录重排客户端接口
  const res = await request(`/api/docs/${encodeURIComponent(params.id)}/reorder`, { // 发起 POST 请求
    method: 'POST', // 请求方法
    body: JSON.stringify({
      targetParentId: params.targetParentId, // 目标父目录
      anchorId: params.anchorId ?? null, // 锚点 ID
      position: params.position ?? 'inside', // 落点方向
    }), // 序列化参数
  }); // 请求结束
  const data = (await readJson(res, '排序失败')) as { docs: DocItem[] }; // 解析最新目录元数据
  return data.docs; // 返回列表
} // 目录重排接口结束

/**
 * 从 SQLite 中删除指定文档或文件夹（文件夹会级联删除所有后代并返回被删 ID 列表）
 */
export async function deleteDocumentApi(id: string): Promise<string[]> { // 导出删除节点接口
  const res = await request(`/api/docs/${encodeURIComponent(id)}`, { // 发起 DELETE 请求
    method: 'DELETE', // 请求方法
  }); // 请求结束
  const data = (await readJson(res, '删除失败')) as { deletedIds?: string[] }; // 解析被删 ID 数组
  return data.deletedIds ?? [id]; // 返回被删 ID 列表
} // 删除接口结束

/**
 * 将旧版 localStorage 文档一次性批量迁移至 SQLite
 */
export async function migrateLocalDocsApi(docs: DocItem[]): Promise<DocItem[]> { // 导出批量迁移接口
  const res = await request('/api/docs/import-batch', { // 发起批量导入请求
    method: 'POST', // 请求方法
    body: JSON.stringify({ docs }), // 传入旧文档数组
  }); // 请求结束
  if (res.status === 400) { // 服务端拒绝整批时沿用迁移横幅展示原因。
    const detail = await res.json() as { error?: string }; // error 指明出错字段或目录关系。
    throw new Error(detail.error || '旧文档数据无效'); // 由迁移流程保留原始数据并允许重试。
  }
  const data = (await readJson(res, '迁移旧文档失败')) as { docs: DocItem[] }; // 解析迁移后完整列表
  return data.docs; // 返回最新列表
} // 批量迁移结束

/**
 * 上传 dataUrl 图片数据，signal 用于用户取消或切换文档时中止请求。
 * 返回本地图片路径的 Promise，网络失败、取消、接口拒绝或缺少路径时抛错。
 */
export async function uploadImageApi(dataUrl: string, signal: AbortSignal): Promise<string> {
  const res = await request('/api/upload', { // 向本地服务提交图片。
    method: 'POST', // 使用上传接口要求的提交方式。
    body: JSON.stringify({ dataUrl }), // 序列化图片数据。
    signal, // 关联当前任务的取消信号。
  });
  if (res.status === 413) throw new Error('单张图片不能超过 10 MiB'); // 请求体过大时服务可能没有返回 JSON。
  if (res.status === 400) { // 展示服务端的图片格式校验结果。
    const detail = await res.json() as { error?: string }; // error 为服务端提供的可读提示。
    throw new Error(detail.error || '图片格式无效'); // 交给上传队列展示，保留重试入口。
  }
  const data = await readJson(res, '图片上传失败，请重试') as { url?: string }; // url 为服务端落盘后的访问路径。
  if (!data.url) throw new Error('缺少图片路径'); // 缺失路径时允许用户重试。
  return data.url; // 交给来源编辑器插入。
}

/**
 * 备份清单类型定义（供前端备份与恢复弹窗展示 B02/B03）
 */
export interface BackupManifestItem { // 导出备份清单类型
  formatVersion: number; // 格式版本
  backupId: string; // 备份目录标识
  createdAt: string; // 创建时间
  backupDir: string; // 目录路径
  integrityCheck: string; // 完整性状态
  totalNodes: number; // 总节点数
  folderCount: number; // 文件夹数
  documentCount: number; // 文档数
  taskListCount?: number; // 任务清单数
  taskCount?: number; // 任务数
  uploadFileCount: number; // 图片数
  referencedUploads: string[]; // 引用图片
  missingUploads: string[]; // 缺失图片
} // 清单类型结束

/**
 * 备份校验结果类型定义（B03）
 */
export interface BackupInspectItem { // 导出校验结果类型
  valid: boolean; // 是否有效可恢复
  backupId: string; // 备份标识
  error?: string; // 损坏原因
  manifest?: BackupManifestItem; // 详细清单
} // 校验类型结束

/**
 * 无参获取本地备份清单 backups 和定时任务状态 scheduleStatus，返回响应对象的 Promise，网络和解析失败时抛错。
 */
export async function listBackupsApi(): Promise<{ backups: BackupInspectItem[]; scheduleStatus: string }> { // 一次请求获取列表和最新任务结果。
  const res = await request('/api/backups'); // 发起 GET 请求
  return readJson(res, '读取备份列表失败'); // 保留服务端返回的任务状态。
} // 备份列表接口结束

/**
 * 一键创建完整备份快照（B02）
 */
export async function createBackupApi(): Promise<BackupManifestItem> { // 导出创建备份接口
  const res = await request('/api/backups', { method: 'POST' }); // 发起 POST 请求
  const data = (await readJson(res, '创建备份失败')) as { manifest: BackupManifestItem }; // 解析清单
  return data.manifest; // 返回清单
} // 创建备份接口结束

/**
 * 恢复前校验指定备份的完整性、文档数与缺失图片（B03）
 */
export async function inspectBackupApi(backupId: string): Promise<BackupInspectItem> { // 导出校验接口
  const res = await request(`/api/backups/${encodeURIComponent(backupId)}/inspect`); // 发起 GET 请求
  return (await res.json()) as BackupInspectItem; // 返回校验结果
} // 校验接口结束

/**
 * 从指定备份安全恢复（后端自动先备份当前库再恢复，返回最新文档列表 B03）
 */
export async function restoreBackupApi(backupId: string): Promise<{ docs: DocItem[]; safetyBackup: BackupManifestItem }> { // 导出恢复接口
  const res = await request(`/api/backups/${encodeURIComponent(backupId)}/restore`, { method: 'POST' }); // 发起 POST 请求
  return (await readJson(res, '恢复备份失败')) as { docs: DocItem[]; safetyBackup: BackupManifestItem }; // 返回最新文档列表与安全备份信息
} // 恢复接口结束

/**
 * 彻底删除影响范围统计类型（M02）
 */
export interface TrashImpactInfo { // 导出影响范围接口
  total: number; // 受影响总节点数
  folderCount: number; // 受影响文件夹数
  documentCount: number; // 受影响文档数
  ids: string[]; // 受影响节点 ID 列表
} // 影响范围接口结束

/**
 * 获取回收站全部节点列表（M01）
 */
export async function fetchTrashApi(): Promise<DocItem[]> { // 导出回收站查询接口
  const res = await request('/api/trash'); // 发起 GET 请求
  const data = (await readJson(res, '读取回收站失败')) as { items: DocItem[] }; // 解析 JSON
  return data.items; // 返回回收站节点数组
} // 回收站查询结束

/**
 * 查询彻底删除某回收站节点受影响的文档和文件夹数量（M02）
 */
export async function fetchTrashImpactApi(id: string): Promise<TrashImpactInfo> { // 导出影响统计接口
  const res = await request(`/api/trash/${encodeURIComponent(id)}/impact`); // 发起 GET 请求
  return (await readJson(res, '获取删除影响范围失败')) as TrashImpactInfo; // 返回统计对象
} // 影响统计结束

/**
 * 从回收站恢复指定节点及整棵子树（支持原父目录缺失时重选目标目录 M01）
 */
export async function restoreTrashApi(
  id: string, // 目标回收站节点 ID
  targetParentId?: string | null, // 可选新目标父目录 ID
): Promise<{ docs: DocItem[]; trash: DocItem[]; restoredIds: string[] }> { // 导出回收站恢复接口
  const body = targetParentId !== undefined ? { targetParentId } : {}; // 组装可选目标位置
  const res = await request(`/api/trash/${encodeURIComponent(id)}/restore`, { // 发起 POST 请求
    method: 'POST', // POST
    body: JSON.stringify(body), // 序列化参数
  }); // 请求结束
  return (await readJson(res, '恢复失败')) as { docs: DocItem[]; trash: DocItem[]; restoredIds: string[] }; // 返回最新列表
} // 回收站恢复结束

/**
 * 彻底永久删除回收站中的节点及整棵子树（M02）
 */
export async function purgeTrashApi(id: string): Promise<{ trash: DocItem[]; purgedIds: string[] }> { // 导出彻底删除接口
  const res = await request(`/api/trash/${encodeURIComponent(id)}/purge`, { method: 'DELETE' }); // 发起 DELETE 请求
  return (await readJson(res, '彻底删除失败')) as { trash: DocItem[]; purgedIds: string[] }; // 返回剩余回收站
} // 彻底删除结束

/**
 * 全文搜索命中结果接口（M04）
 */
export interface SearchHitItem { // 导出搜索命中项类型
  id: string; // 节点 ID
  title: string; // 标题
  icon: string; // 图标
  isFolder: boolean; // 是否为文件夹
  parentId: string | null; // 父目录 ID
  updatedAt: number; // 更新时间
  matchedInTitle: boolean; // 标题命中
  matchedInContent: boolean; // 正文命中
  snippet: string; // 正文纯文本摘要
} // 搜索命中项类型结束

/**
 * 调用后端全文搜索接口检索标题与正文（排除 HTML 标签与回收站 M04）
 */
export async function searchDocumentsApi(query: string, scope: string, offset = 0): Promise<{ hits: SearchHitItem[]; hasMore: boolean }> {
  const params = new URLSearchParams({ q: query.trim(), scope, offset: String(offset), docsOnly: '1' }); // 按范围和已加载条数请求下一页。
  return readJson(await request('/api/search?' + params), '全文搜索失败'); // 返回本页摘要与翻页状态。
} // 全文搜索接口结束

/**
 * 获取指定文档的历史记录与手动命名版本列表（M03）
 */
export type VersionSummary = Omit<DocVersionItem, 'content'>; // 列表不含正文，禁止直接预览。

/** 查询 docId 的摘要，before 为上一页末条时间戳（毫秒），首次省略。 */
export async function fetchDocVersionsApi(docId: string, before?: number): Promise<{ versions: VersionSummary[]; hasMore: boolean }> {
  const suffix = before ? '?before=' + before : ''; // 沿时间游标向旧记录翻页。
  return readJson(await request('/api/docs/' + encodeURIComponent(docId) + '/versions' + suffix), '读取历史记录失败');
}

/** 按摘要 item 获取详情，compare 控制是否附上对比基线，signal 用于切换时取消请求。 */
export async function fetchVersionDetailApi(item: VersionSummary, compare: boolean, signal: AbortSignal): Promise<{ version: DocVersionItem; previous: DocVersionItem | null }> {
  const url = '/api/docs/' + encodeURIComponent(item.docId) + '/versions/' + encodeURIComponent(item.id); // 双重定位。
  return readJson(await request(url + (compare ? '?compare=1' : ''), { signal }), '读取版本正文失败');
} // 历史列表接口结束

/**
 * 手动将当前文档另存为命名版本（M03）
 */
export async function createManualVersionApi(
  docId: string, // 文档 ID
  versionName: string, // 版本名称
): Promise<{ version: DocVersionItem; versions: VersionSummary[]; hasMore: boolean }> { // 导出另存为版本接口
  const res = await request(`/api/docs/${encodeURIComponent(docId)}/versions`, { // 发起 POST 请求
    method: 'POST', // POST
    body: JSON.stringify({ versionName }), // 传入版本名
  }); // 请求结束
  return (await readJson(res, '另存为版本失败')) as { version: DocVersionItem; versions: VersionSummary[]; hasMore: boolean }; // 返回结果
} // 另存为版本接口结束

/**
 * 还原指定历史版本（后端恢复前自动保留当前版本，返回更新后的文档与最新历史列表 M03）
 */
export async function restoreDocVersionApi(
  docId: string, // 文档 ID
  versionId: string, // 目标版本 ID
): Promise<{ doc: DocItem; preRestoreVersion: DocVersionItem; versions: VersionSummary[]; hasMore: boolean }> { // 导出版本还原接口
  const res = await request(`/api/docs/${encodeURIComponent(docId)}/versions/${encodeURIComponent(versionId)}/restore`, {
    method: 'POST', // POST 请求
  }); // 请求结束
  return (await readJson(res, '还原历史记录失败')) as { doc: DocItem; preRestoreVersion: DocVersionItem; versions: VersionSummary[]; hasMore: boolean }; // 返回最新数据
} // 版本还原接口结束

/** 图片空间预览响应，字段与服务端扫描结果一致。 */
interface ImagePreviewResInfo {
  totalCount: number; // 受管图片总数，包含受保护图片。
  totalBytes: number; // 全部受管图片的逻辑大小，单位为字节。
  files: Array<{ // 已排除引用及近期上传文件的候选列表。
    name: string; // 上传目录内的文件名，用于确认清理范围。
    bytes: number; // 当前候选文件大小，单位为字节。
  }>;
}

/** 图片清理执行响应，以服务端再次核对后的结果为准。 */
interface ImageCleanupResInfo {
  count: number; // 本次实际移除的文件数。
  backupId?: string; // 执行删除前生成的备份编号，无需删除时省略。
}

/** 无参只读预览，返回图片总占用和候选列表，请求失败时拒绝。 */
export function manageImagesApi(): Promise<ImagePreviewResInfo>;
/** 提交已确认的文件名列表 selectedNameList，返回备份与删除结果，失败时拒绝。 */
export function manageImagesApi(selectedNameList: string[]): Promise<ImageCleanupResInfo>;
/** 省略 selectedNameList 时只预览，传入名单时复核后删除，返回对应结果并向调用方传播请求异常。 */
export async function manageImagesApi(
  selectedNameList?: string[], // 用户已确认的候选文件名，预览时不发送该字段。
): Promise<ImagePreviewResInfo | ImageCleanupResInfo> {
  const response = await request('/api/uploads/cleanup', { // 使用统一请求入口获取预览或执行响应。
    method: 'POST', // 使用 JSON 提交预览名单和草稿检查结果。
    body: JSON.stringify({ // 序列化草稿检查结果和可选的确认名单。
      names: selectedNameList, // 保持服务端既有字段名，预览时自动省略。
      draftsClear: true, // 调用前由备份模块核对当前浏览器草稿与保存队列。
    }),
  });
  return readJson(response, '图片空间管理失败'); // 统一处理 HTTP 错误。
}

const TAG_ENDPOINT = '/api/document-tags'; // 文档标签集合的本地服务路径。

/** params 包含批量动作、完整编号范围和目标目录，返回实际变更编号；范围失效或网络失败时拒绝。 */
export async function submitDocumentBatch(params: DocumentBatchReqParams): Promise<DocumentBatchResInfo> {
  const response = await request('/api/docs/batch', { // 所有节点只提交一次，由服务端事务保证原子性。
    method: 'POST', // 请求服务端修改目录。
    body: JSON.stringify(params), // 不包含文档正文，保留独立保存队列。
  });
  return readJson(response, '批量操作失败，请刷新后重试'); // 交由弹窗显示具体失败原因。
}

/** params 含导入编号、节点类型和内容，返回已创建节点，超限或服务失败时拒绝，重试使用同一编号。 */
export async function submitImportNode(params: ImportNodeReqParams): Promise<DocItem> {
  const response = await request('/api/docs/import-file', { // 目录和普通文档共用服务端的重名保护。
    method: 'POST', // 每条节点单独提交，保留逐项重试能力。
    body: JSON.stringify(params), // 文档携带转换后的 HTML，目录正文为空。
  });
  if (response.status === 413) { // 兼容服务端请求解析器返回的非 JSON 超限错误。
    throw new Error('转换后的文档过大，不能超过 20 MiB'); // 由导入队列显示原因。
  }
  const result = await readJson<{ doc: DocItem }>(response, '导入失败，请重试'); // doc 是服务端实际命名后的完整节点。
  return result.doc; // 交由工作区登记。
}

/** signal 由弹窗在关闭时取消，返回当前库标签关联列表，取消或读取失败时拒绝。 */
export async function fetchDocumentTags(signal: AbortSignal): Promise<DocumentTagResInfo[]> {
  const response = await request(TAG_ENDPOINT, { signal }); // 仅在弹窗打开时加载标签元数据。
  const data = await readJson<{ tagList: DocumentTagResInfo[] }>(response, '读取标签失败'); // tagList 为正常文档的标签关联。
  return data.tagList; // 不加载文档正文。
}

/** params 指定单个文档、标签和目标状态，返回保存后的实际关联，写入失败时拒绝。 */
export async function submitDocumentTag(params: DocumentTagReqParams): Promise<DocumentTagChangeResInfo> {
  const response = await request(TAG_ENDPOINT, { // 复用统一请求与异常处理。
    method: 'PUT', // 目标状态可重复提交，不反转现有值。
    body: JSON.stringify(params), // 仅提交变更项，避免覆盖其他窗口写入。
  });
  return readJson(response, '保存标签失败'); // 返回服务端确认的名称和状态。
}

/** id 为目标文档，offset 为来源文档偏移数量，signal 隔离过期请求；返回纯文本摘要分页。 */
export async function fetchBacklinksApi(id: string, offset: number, signal: AbortSignal): Promise<{
  items: BacklinkSourceResInfo[]; // 当前页来源摘要，最多 20 个。
  hasMore: boolean; // 是否还有后续来源。
}> {
  const response = await request(`/api/docs/${encodeURIComponent(id)}/backlinks?offset=${offset}`, { signal }); // 参数编码后交给后端独立校验。
  return readJson(response, '读取反向链接失败，请重试'); // 不重复展示错误，由所属弹窗提供重试操作。
}
