# 文档路由

处理文档读写、版本历史、搜索和回收站请求。

- [documents.ts](documents.ts)
- [history.ts](history.ts)
- [search.ts](search.ts)
- [trash.ts](trash.ts)

`POST /api/docs/import-file` 接收固定导入 ID、标题、转换后正文和目标父目录，返回完整 `doc`。同一 ID 重试返回已有文档，不覆盖其内容；失效目录返回 400，ID 被回收站占用返回 409，转换后正文超限返回 413。

`GET /api/docs/:id/backlinks?offset=0` 返回其他文档已保存正文中的来源摘要 `items` 和 `hasMore`，每页 20 个。来源字段为 id、title、icon、updatedAt（毫秒）、referenceCount 和 contexts（最多 3 段纯文本）；非法偏移返回 400，目标无效、已删除或为文件夹返回 404。列表不返回来源正文。

文件夹导入沿用 import-file，可选 isFolder 为真时创建路径目录，正文必须为空。重复编号仅允许复用同类节点，类型冲突返回 409。

[返回上级目录](../README.md)
