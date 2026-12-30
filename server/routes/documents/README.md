# 文档路由

处理文档读写、版本历史、搜索和回收站请求。

- [documents.ts](documents.ts)
- [history.ts](history.ts)
- [search.ts](search.ts)
- [trash.ts](trash.ts)

`POST /api/docs/batch` 接收 operation（move 或 trash）、idList（展开后代的完整确认范围）与 parentId（移动目标，根目录和回收传 null）。响应 changedIdList 仅含实际写入的节点。空名单返回 400，缺失后代、目标失效或目录循环返回 409。

`GET /api/document-tags` 返回有效文档的 tagList，不含正文。`PUT /api/document-tags` 提交 documentId、name 与布尔值 enabled，按目标状态增删单个关联并返回规范化结果。标签去掉首尾空白后限 1 至 40 个 UTF-16 码元，不接受控制字符。

`POST /api/docs/import-file` 接收固定导入 ID、标题、转换后正文和目标父目录，返回完整 `doc`。同一 ID 重试返回已有文档，不覆盖其内容；失效目录返回 400，ID 被回收站占用返回 409，转换后正文超限返回 413。

`GET /api/docs/:id/backlinks?offset=0` 返回其他文档已保存正文中的来源摘要 `items` 和 `hasMore`，每页 20 个。来源字段为 id、title、icon、updatedAt（毫秒）、referenceCount 和 contexts（最多 3 段纯文本）；非法偏移返回 400，目标无效、已删除或为文件夹返回 404。列表不返回来源正文。

文件夹导入沿用 import-file，可选 isFolder 为真时创建路径目录，正文必须为空。重复编号仅允许复用同类节点，类型冲突返回 409。

[返回上级目录](../README.md)
