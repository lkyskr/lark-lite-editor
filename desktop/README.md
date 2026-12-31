# Windows 桌面端

实时震动由内置 `lanPeer.onReceivedNudge` 在接收事务提交后通知宿主，仅首次接收且设置允许时触发。宿主复用 `restoreAndFocusMainWindow` 恢复最小化或托盘隐藏的窗口，再向已就绪工作区发送会话与消息编号。页面初始化或重载期间只暂存最新实时提醒，监听安装后握手补发；退出时解除订阅并清空暂存，不读取或重放历史。Windows 前台焦点行为受操作系统约束，本机原生窗口实测已确认显示、还原及聚焦。

显式 A/B 验收模式的父子进程 IPC 额外支持仅本窗口的状态读取、隐藏及最小化，用来验证真实系统窗口唤起；正式启动不注册该测试通道，页面和网络均不能访问。

文件传输完成后的“打开目录”通过受限 `revealTransfer(id)` 桥调用主进程。宿主只接受当前主页面的任务编号，查询本机已完成记录和文件存在性，再调用 `shell.showItemInFolder`；发送端定位原文件，接收端定位保存文件，不执行文件内容。未完成、未知编号、无来源历史发送记录或已移动文件均返回失败。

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

## 本机双实例手工测试

源码项目在根目录运行 `npm run dev:lan-dual`。命令会构建真实桌面程序，打开左侧 A、右侧 B 两个窗口。到 A 的“通讯录”选择“本机测试 B”，点击发消息进入私聊，再发文件或拖入消息区域；B 在对应消息中点接收。两个实例通过真实 UDP 定向发现，文件和普通消息通过各自 TCP 服务传输。

便携包双击根目录 `flyNote-双实例测试.cmd`，不需要安装 Node.js。普通 `flyNote.cmd` 仍为正式单实例入口；同一测试槽位也仍有单实例锁，不能重复打开同一个资料库。

| 项目 | A | B |
| --- | --- | --- |
| 本机管理端口 | 44187 | 44188 |
| 文件/消息 TCP 端口 | 44236 | 44237 |
| 定向发现 UDP 端口 | 44234 | 44235 |
| 源码模式资料根 | `.lan-test/A/` | `.lan-test/B/` |
| 默认接收位置 | `.lan-test/A/received/` | `.lan-test/B/received/` |

便携模式的资料改在便携根目录 `lan-test/A/`、`lan-test/B/`；数据库、接收文件、备份和 Chromium 配置均与正式资料隔离。再次启动保留测试资料和设备身份。测试通信只绑定回环地址，不向真实网卡广播；修改测试窗口的网卡设置也不会切到真实局域网。

测试窗口点关闭会退出该端，不隐藏到托盘。源码模式关闭 A 后，可以运行 `node scripts/start-lan-dual.mjs --instance=A` 单独重开，B 同理；另一端约五秒显示离线，重开后自动上线。终端 Ctrl+C 会请求当前启动器拥有的窗口优雅退出。端口占用时先关闭旧测试窗口，不要把两个实例指向同一个目录。

`npm run verify:lan-dual` 使用临时资料和两个隐藏的真实窗口自动验证，不打开正式库；覆盖 UDP 自动发现、不同身份、普通消息、原生拖入确认、真实 UI 接收、字节一致以及单端退出重连。随机回环调试端口只在该隐藏验证中启用，人工入口不开启调试端口。回环验证不能替代两台电脑的防火墙和吞吐测试。
