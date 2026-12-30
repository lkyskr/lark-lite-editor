# Windows 桌面端

`main.cjs` 管理 Electron 窗口与内置 Express 服务，`builder.cjs` 定义 Windows x64 ZIP 白名单打包。

构建顺序为 `npm run check`、`node scripts/build-desktop.mjs`、`npx electron-builder --config desktop/builder.cjs --win`。开发依赖须先安装 `electron`、`electron-builder`、`esbuild`。分发机无需 Node.js 或网络。

构建中间目录为 `.desktop-build/`，ZIP 输出到 `release/`。生成的 package.json 字段依次为内部名称、仓库版本、启动入口、程序描述和作者；无运行依赖，Express 已打包，SQLite 由 Electron 提供。

当前实现将 data、backups、userData 放在 exe 同级。固定端口 43187 保持草稿与配置来源不变；被占用时停止启动，不连接其他服务。关闭时等待在途请求完成，再关闭 SQLite。未配置应用签名及离线升级功能。

实际验证与未完成项见 [桌面验证记录](../docs/desktop-regression.md)。

[返回上级目录](../README.md)
