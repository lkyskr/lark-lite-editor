# 领域类型

统一收口跨文件共享的业务领域模型与接口请求/响应契约，禁止在 `src/features/` 内另建 `types.ts`。

- [document.ts](document.ts) · 文档、历史版本、大纲、批量操作、导入、标签与反向链接类型定义
- [task.ts](task.ts) · 任务清单、任务项、提醒与统计视图类型定义

[返回上级目录](../README.md)
# 文件协议契约

`lan.ts` 的设备 fileProto 保存最近发现的文件协议，缺失/零表示未知；任务 fileProto 区分历史只读记录。manifest 使用根目录内相对路径，isDirectory 保留空目录；原文件绝对路径、修改时间与身份快照只存服务端私有字段，不进入公共任务、消息 meta 或网络报文。限速配置沿用 speedLimitMbps 字段名，业务单位仍为 MB/s。
