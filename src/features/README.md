# 业务逻辑

一级业务目录与界面组件、样式及服务端保持对齐，仅存放业务 Hook 与领域业务逻辑；HTTP 接口统一归入 `src/api/`，跨文件共享类型统一归入 `src/types/`，跨模块通用工具放到 `src/utils/`。

- [documents/](documents/README.md) · 文档模块逻辑（含编辑、历史、回收站子目录）
- [tasks/](tasks/README.md) · 任务管理与提醒逻辑
- [storage/](storage/README.md) · 备份与存储管理逻辑

[返回上级目录](../README.md)
