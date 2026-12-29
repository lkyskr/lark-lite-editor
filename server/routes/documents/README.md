# 文档路由

处理文档读写、版本历史、搜索和回收站请求。

- [documents.ts](documents.ts)
- [history.ts](history.ts)
- [search.ts](search.ts)
- [trash.ts](trash.ts)

`POST /api/docs/import-file` 接收固定导入 ID、标题、转换后正文和目标父目录，返回完整 `doc`。同一 ID 重试返回已有文档，不覆盖其内容；失效目录返回 400，ID 被回收站占用返回 409，转换后正文超限返回 413。

[返回上级目录](../README.md)
