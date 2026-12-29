/** 文档导入队列及反向链接契约；业务状态由所属 Hook 管理，组件只调用公开操作。 */
import type { DocItem } from '../../types/document'; // 成功结果沿用现有文档模型。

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
