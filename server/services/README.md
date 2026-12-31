# 业务服务

按一级业务模块（`documents`、`tasks`、`storage`）与路由层对齐，隔离文件操作、定时作业与业务流程，HTTP 参数处理留在路由层。

- [documents/](documents/README.md) · 文档导入与文档业务编排服务
- [tasks/](tasks/README.md) · 任务与提醒业务服务
- [storage/](storage/README.md) · 资料库备份调度、图片上传落盘与无引用图片清理服务

[返回上级目录](../README.md)
# 局域网文件传输生命周期

`lan/` 拥有原路径授权、文件状态机、控制协议、拉流与同盘落盘。`storage/backup.ts` 在整库恢复前停止发现并等待所有文件流，恢复后使源授权和临时路径失效，再按恢复前状态重启发现。业务操作复用同一个 SQLite 事务，网络和文件 IO 不进入数据库事务。
