/** 跨模块搜索结果仅携带定位信息，不包含完整文档正文。 */
export interface GlobalSearchResult {
  id: string; // 目标记录编号。
  category: string; // 所属搜索分类。
  title: string; // 用户可见标题。
  detail: string; // 命中摘要或来源。
  conversationId?: string; // 消息及文件所属会话编号。
}
