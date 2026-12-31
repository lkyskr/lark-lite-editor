# src/features/lan

消息与任务每 500 毫秒同步本机状态：会话摘要先于当前正文读取，设备仍按两秒刷新。工作区用单个在途标记防止轮询重叠，正文沿用已有增量判断，隐藏消息页不标已读。

`useLanTransfers` 在内存按实际字节增量和单调时间计算字节/秒，聊天卡片与文件中心共享 `transferSpeedMap`。首次采样、重试回退显示零，暂停、离线和终态清除样本，不修改数据库模型。

`transferHelpers.openTransferDirectory` 只向桌面桥提交任务编号；宿主查询已完成任务并调用系统文件管理器，错误统一提示。

局域网工作台前端领域 Hook 与纯函数辅助逻辑。

- `useLanWorkbench.ts`：统一管理本机身份设置、实时网卡、诊断摘要与通讯录设备列表。
# 原文件发送入口

`useLanTransfers` 的 `sendAuthorizedItems` 仅接收桌面授权摘要，固定收件会话后统一展示名称、数量、大小和原文件保留提示。取消确认释放未使用 token，任务创建只提交 JSON，字节传输及资源生命周期均由服务端管理。前端不持有 Node 路径和完整 Blob 副本。
