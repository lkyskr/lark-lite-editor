# 领域类型

`emoji.ts` 定义本地表情元数据、正文解析片段与常用统计契约，供消息面板、正文渲染和表情领域方法共用。

统一收口跨文件共享的业务领域模型与接口请求/响应契约，禁止在 `src/features/` 内另建 `types.ts`。

`DocumentImportItem.uploadedBytes` 是按真实请求上传比例换算的源文件等效字节，仅用于当前内存队列，不写数据库。网络进度到 100% 仍可能等待服务端响应，只有 `status: success` 才表示实际完成；暂停保留原始 File 与幂等编号供继续。

桌面桥契约位于 `src/env.d.ts`：`DesktopNudgePayload` 只包含本机实时接收消息的会话编号和消息编号；`onReceivedNudge` 注册工作区级监听并返回解绑方法，不包含正文、系统事件或任意路径。

- [document.ts](document.ts) · 文档、历史版本、大纲、批量操作、导入、标签与反向链接类型定义
- [task.ts](task.ts) · 任务清单、任务项、提醒与统计视图类型定义

[返回上级目录](../README.md)
# 文件协议契约

共享发布参数 `sourceToken` 来自桌面文件或目录选择器，本机发布不接受手输名称代替授权。`LanFileShare.isFolder` 保存真实目录标记；公开对象只含名称、字节数和类型，不返回私有源路径。旧名称、大小字段仅用于内部元数据兼容。

`lan.ts` 的设备 fileProto 保存最近发现的文件协议，缺失/零表示未知；任务 fileProto 区分历史只读记录。manifest 使用根目录内相对路径，isDirectory 保留空目录；原文件绝对路径、修改时间与身份快照只存服务端私有字段，不进入公共任务、消息 meta 或网络报文。限速配置沿用 speedLimitMbps 字段名，业务单位仍为 MB/s。
