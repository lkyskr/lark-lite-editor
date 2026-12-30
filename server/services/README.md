# 业务服务

按一级业务模块（`documents`、`tasks`、`storage`）与路由层对齐，隔离文件操作、定时作业与业务流程，HTTP 参数处理留在路由层。

- [documents/](documents/README.md) · 文档导入与文档业务编排服务
- [tasks/](tasks/README.md) · 任务与提醒业务服务
- [storage/](storage/README.md) · 资料库备份调度、图片上传落盘与无引用图片清理服务

[返回上级目录](../README.md)
