import type { Editor, Range } from '@tiptap/core'; // 引入 TipTap 编辑器与选区范围类型

/**
 * 单个文档的完整数据结构定义
 */
export interface DocItem { // 导出文档/文件夹节点接口
  id: string; // 节点全局唯一标识
  title: string; // 文档大标题或文件夹名称
  icon: string; // 文档顶部显示的 Emoji 图标
  content: string; // 文档正文的 HTML 持久化内容（文件夹为空串）
  pinned: boolean; // 是否置顶收藏在同级顶部
  isFolder: boolean; // 是否为目录文件夹（true 表示文件夹，false 表示文档）
  parentId: string | null; // 所属父文件夹 ID（null 表示根目录）
  sortOrder?: number | null; // 同级手动排序权重（M06，null/undefined 表示沿用默认排序）
  createdAt: number; // 节点创建时间戳（毫秒）
  updatedAt: number; // 节点最后更新时间戳（毫秒）
  deletedAt?: number | null; // 移入回收站的时间戳（null/undefined 表示正常文档，M01）
} // 节点接口结束

/**
 * 文档历史版本快照数据结构（M03）
 */
export interface DocVersionItem { // 导出历史版本项接口
  id: string; // 版本快照唯一 ID
  docId: string; // 所属文档 ID
  title: string; // 该版本对应的文档标题
  icon: string; // 该版本对应的文档图标
  content: string; // 该版本对应的正文 HTML
  versionName: string | null; // 手动命名版本名称（自动快照为 null）
  summary: string; // 变更说明（如：创建了文档、文档命名为 xxx、编辑了正文、还原前自动保存）
  kind: 'create' | 'auto' | 'manual' | 'pre-restore'; // 快照来源类型
  createdAt: number; // 快照创建时间戳（毫秒）
} // 历史版本项接口结束

/**
 * 右侧文档大纲中的标题节点结构
 */
export interface OutlineHeading { // 导出大纲标题项接口
  id: string; // 标题节点唯一标识（用于定位与 React Key）
  level: number; // 标题级别（1 对应 H1，2 对应 H2，3 对应 H3）
  text: string; // 标题纯文本内容
  pos: number; // 标题在 ProseMirror 文档中的字符位置索引
} // 大纲标题项接口结束

/**
 * 斜杠菜单（/）中的单条命令配置结构
 */
export interface SlashCommandItem { // 导出斜杠命令项接口
  id: string; // 命令唯一标识
  title: string; // 菜单主标题（中文）
  description: string; // 菜单副标题简要说明
  keywords: string[]; // 支持中英文模糊搜索的关键词列表
  group: string; // 所属分组名称（如基础文本、列表与任务、高级块）
  iconName: string; // 对应的图标名称标识
  action: (params: { editor: Editor; range: Range }) => void; // 选中该命令后执行的编辑器插入逻辑
} // 斜杠命令项接口结束

/**
 * 高亮块（Callout）支持的主题色类型
 */
export type CalloutTheme = 'blue' | 'yellow' | 'green' | 'red' | 'gray'; // 导出高亮块五种语义主题联合类型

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
