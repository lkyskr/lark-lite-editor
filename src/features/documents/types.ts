/** 文档批量变更、导入、反向链接和标签接口契约。 */
import type { DocItem } from '../../types/document'; // 成功结果沿用现有文档模型。

/** 可重试的单个导入节点，复用文档编号、名称、正文及父目录字段。 */
export interface ImportNodeReqParams extends Pick<DocItem, 'id' | 'title' | 'content' | 'parentId'> {
  isFolder?: boolean; // 仅导入路径中的目录为真，普通文件沿用原契约。
}

/** 正常目录内需要在同一事务执行的一组变更。 */
export interface DocumentBatchReqParams {
  operation: 'move' | 'trash'; // 只允许移动和软删除。
  idList: string[]; // 用户确认的完整节点范围，包含所选目录的全部后代。
  parentId: string | null; // 移动目标编号，根目录或软删除使用 null。
}

/** 批量操作实际生效的节点编号。 */
export interface DocumentBatchResInfo {
  changedIdList: string[]; // 移动仅含改变父目录的根节点，回收包含全部后代。
}

/** 文档标签列表中的单一关联，不携带正文。 */
export interface DocumentTagResInfo {
  documentId: string; // 关联的有效文档编号。
  name: string; // 服务端规范化后的标签名。
}

/** 要求服务端将单条标签关联调整至指定状态。 */
export interface DocumentTagReqParams extends DocumentTagResInfo {
  enabled: boolean; // 真为添加，假为解除当前文档上的关联。
}

/** 写入响应会带回实际名称及关联状态。 */
export type DocumentTagChangeResInfo = DocumentTagReqParams; // 与请求共用字段，响应名称已去掉首尾空白。

/** 一项文件在确认、读取、提交及结果展示期间的全部状态。 */
export interface DocumentImportItem {
  id: string; // 本批次固定请求 ID，用于响应丢失后的幂等重试。
  file: File; // 原始文件仅保留到弹窗关闭，不持久化到本地草稿。
  status: 'ready' | 'invalid' | 'importing' | 'success' | 'error'; // invalid 为不可导入，error 可重试。
  message: string; // 校验、失败或图片未导入的可读原因。
  created?: DocItem; // 成功后的结果，用于打开文档及避免重复提交。
}

/** 工作区注入导入队列的状态读取与结果同步回调。 */
export interface DocumentImportOptions {
  getDefaultParentId: () => string | null; // 松开文件时固定默认位置。
  isBlocked: () => boolean; // 启动加载或整库恢复期间禁止导入。
  onCreated: (doc: DocItem) => void; // 接收完整文档并同步正文缓存、版本基线。
  onOpen: (id: string) => void; // 单文件成功后通过现有入口切换文档。
}

/** 反向链接接口返回的来源摘要，不携带整篇来源正文。 */
export interface BacklinkSourceResInfo {
  id: string; // 来源文档稳定 ID。
  title: string; // 来源最新标题。
  icon: string; // 来源图标。
  updatedAt: number; // 最近保存时间，单位毫秒。
  referenceCount: number; // 同一来源内引用目标文档及章节的次数。
  contexts: string[]; // 最多 3 段纯文本引用上下文。
}
