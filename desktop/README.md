# Windows 桌面端

`main.cjs` 管理 Electron 窗口、系统托盘常驻、Windows 系统级任务通知（便携版优先走不依赖开始菜单 AUMID 快捷方式的托盘系统通知通道）、单实例唤醒与内置 Express 服务，`preload.cjs` 通过 `contextBridge` 仅向前端暴露受限的系统通知与点击定位任务接口，`icon.png` 通过内存缓冲加载作为窗口、托盘与通知复用图标，`icon.ico` 作为 Windows 多分辨率打包图标，`portablePaths.cjs` 解析并初始化 T02 独立数据目录布局，`builder.cjs` 定义 Windows x64 纯程序目录白名单打包（产物名 `flyNote`，对应flyNote飞笺）。

点击窗口关闭按钮默认隐藏至右下角系统托盘以保持任务到期提醒持续运行（开启 `backgroundThrottling: false` 防止渲染进程轮询被挂起），无论前台还是后台到点均会弹出 Windows 系统通知，点击通知自动唤醒置顶主窗口并定位到对应任务；升级或迁移前请在托盘图标右键选择「彻底退出」。

构建顺序为 `npm run check`、`node scripts/build-desktop.mjs`、`node scripts/verify-desktop.mjs`、`npx electron-builder --config desktop/builder.cjs --win`、`node scripts/assemble-portable.mjs`。开发依赖须先安装 `electron`、`electron-builder`、`esbuild`。分发机无需 Node.js 或网络。

`npm run build:desktop` 依次执行前后端检查、前端构建、后端打包、隔离资料库验证、Electron 程序目录打包及 T02 便携目录组装（输出 `release/portable/` 与便携 ZIP）。根 package.json 中 `build:desktop` 字段即上述顺序入口；electron 与 electron-builder 分别提供桌面运行时与打包器，esbuild 显式声明后端打包依赖，实际版本由 package-lock.json 锁定。

构建中间目录为 `.desktop-build/`，最终便携目录与 ZIP 输出到 `release/`。生成的 package.json 字段依次为内部名称、仓库版本、启动入口、程序描述和作者；无运行依赖，Express 已打包，SQLite 由 Electron 提供。

T02 便携目录采用程序与数据完全分离结构：程序文件位于 `app/`（主程序 `flyNote.exe`），数据库及图片、备份、配置及草稿分别位于同级的 `data/`、`backups/`、`userData/`；根目录提供 `flyNote.cmd` 快捷启动脚本与说明文档。固定端口 43187 保持草稿与配置来源不变；被占用时停止启动，不连接其他服务。升级时退出程序后仅替换 `app/`，迁移时退出程序后复制整个便携目录即可。关闭时等待在途请求完成，再关闭 SQLite。未配置应用签名及离线升级功能。

实际验证与未完成项见 [桌面验证记录](../docs/desktop-regression.md)。

[返回上级目录](../README.md)
# 文件直传宿主桥接

文件/目录选择调用受限 IPC，由主进程异步扫描并颁发无路径 sourceToken。真实拖入由 preload 的原生 DOM drop 事件调用 webUtils 解析 File，不把 File 跨 contextBridge 传递，也不向页面提供任意路径授权方法。扫描期间切换会话会释放未使用授权，避免误发。窗口关闭入托盘不停止文件任务，真正退出在关库前等待文件流清理。
