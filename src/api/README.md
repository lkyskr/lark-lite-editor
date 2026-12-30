# 接口客户端

统一收口全部前端 HTTP 接口封装，禁止在 `src/features/` 内散落 `api.ts`。`client.ts` 负责公共传输、取消与错误解析，各业务模块按领域维护接口函数。

- [client.ts](client.ts) · 公共请求客户端与 JSON 响应解析
- [documentApi.ts](documentApi.ts) · 文档、目录、历史、回收站、标签、批量操作、导入、反向链接与图片清理接口
- [taskApi.ts](taskApi.ts) · 任务清单、任务项与提醒接口

[返回上级目录](../README.md)
