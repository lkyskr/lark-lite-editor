# 存储与备份服务

负责资料库备份与恢复、定时备份调度、图片上传落盘以及无引用图片扫描清理。

- [backup.ts](backup.ts) · 资料库备份打包、校验与整库恢复
- [backupSchedule.ts](backupSchedule.ts) · 后台定时备份调度器
- [upload.ts](upload.ts) · 图片文件校验与落盘保存
- [imageCleanup.ts](imageCleanup.ts) · 受管图片引用核对与清理

[返回上级目录](../README.md)
