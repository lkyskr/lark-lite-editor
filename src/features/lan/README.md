# src/features/lan

局域网工作台前端领域 Hook 与纯函数辅助逻辑。

- `useLanWorkbench.ts`：统一管理本机身份设置、实时网卡、诊断摘要与通讯录设备列表。
# 原文件发送入口

`useLanTransfers` 的 `sendAuthorizedItems` 仅接收桌面授权摘要，固定收件会话后统一展示名称、数量、大小和原文件保留提示。取消确认释放未使用 token，任务创建只提交 JSON，字节传输及资源生命周期均由服务端管理。前端不持有 Node 路径和完整 Blob 副本。
