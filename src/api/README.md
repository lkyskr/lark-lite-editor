# 接口客户端

统一收口全部前端 HTTP 接口封装，禁止在 `src/features/` 内散落 `api.ts`。`client.ts` 负责公共传输、取消与错误解析，各业务模块按领域维护接口函数。

`request` 的第三个可选回调接收原生上传的已发送/总请求体字节；仅需要进度时使用 XHR 并转换为标准 Response，其余请求保持 fetch。取消保留 AbortError 语义并释放信号监听。`submitImportNode` 允许传入取消信号和上传回调，暂停后重试沿用原节点编号，避免回执丢失时重复创建；API 层不弹 UI。

- [client.ts](client.ts) · 公共请求客户端与 JSON 响应解析
- [documentApi.ts](documentApi.ts) · 文档、目录、历史、回收站、标签、批量操作、导入、反向链接与图片清理接口
- [taskApi.ts](taskApi.ts) · 任务清单、任务项与提醒接口

[返回上级目录](../README.md)
# 桌面文件 API

`lanApi.createLanTransferApi` 使用现有 request/readJson 传输层提交包含 sourceToken 的 JSON，不再调用 `/source`。内部 progress、fail 和 complete 均不对前端 action 开放；窗口生命周期不控制后台传输引擎。
