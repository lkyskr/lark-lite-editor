# 维护脚本

用于备份校验、SQLite 基准、孤立历史检查以及桌面便携包构建验证。运行前确认资料库位置。

- [backup-verify.ts](backup-verify.ts)
- [bench-sqlite.ts](bench-sqlite.ts)
- [bench-long-doc.ts](bench-long-doc.ts)
- [orphan-history.ts](orphan-history.ts)
- [build-desktop.mjs](build-desktop.mjs) · 将离线前端、主进程、便携路径模块及后端打包到隔离程序目录。
- [verify-desktop.mjs](verify-desktop.mjs) · 按 T02 独立数据目录布局在临时库验证构建后的首页、API、完整性与重启回读。
- [verify-lan-desktop-launch.mjs](verify-lan-desktop-launch.mjs) · 用项目 Electron 启动隐藏文件桥接验证，负责进程超时与退出后的隔离目录清理。先运行 build-desktop.mjs，再用 Node 运行此脚本。
- [verify-lan-desktop.cjs](verify-lan-desktop.cjs) · 真实 sandbox/contextIsolation preload、授权摘要与 Chromium 文件拖入夹具；自动化用固定合成文件替代人工选择器，不代表原生对话框和托盘已经人工验收。
- [assemble-portable.mjs](assemble-portable.mjs) · 将程序目录整理为 `app/` 及同级 `data/`、`backups/`、`userData/` 便携结构并打包 ZIP（类型声明见 [assemble-portable.d.mts](assemble-portable.d.mts)）。

[返回上级目录](../README.md)
