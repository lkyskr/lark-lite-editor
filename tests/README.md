# 自动化测试

按数据库集成、保存恢复和任务行为划分测试。调整业务模块时同步检查相关用例。

- [db-integration.test.ts](db-integration.test.ts)
- [save-recovery.test.ts](save-recovery.test.ts)
- [tasks.test.ts](tasks.test.ts)
- [clipboard.test.ts](clipboard.test.ts) · 在临时目录构建并运行 Edge 无头粘贴回归；未安装 Edge 时明确跳过，可用 `LARK_TEST_BROWSER` 指向 Chromium。已加入 `npm test` 的显式列表。
- [clipboard.browser.ts](clipboard.browser.ts) · 浏览器侧夹具，只创建独立编辑器，不访问后端或真实资料库。
- [document-import.test.ts](document-import.test.ts) · K15 浏览器回归入口，已加入 `npm test` 的显式列表
- [document-import.browser.ts](document-import.browser.ts) · 实际导入组件、合成文件拖拽、读取及 HTTP 失败、重试、焦点和窄屏暗色主题
- [browserHarness.ts](browserHarness.ts) · E10/K15/K01 共用的 Vite 构建与隔离 Edge 运行器，显式关闭浏览器并删除临时文件
- [backlinks.test.ts](backlinks.test.ts) · K01 浏览器回归入口，已加入 `npm test` 的显式列表
- [backlinks.browser.ts](backlinks.browser.ts) · K01 实际弹窗、请求竞态、分页、更新及焦点清理；真实 HTTP 与持久化由数据库集成测试补充
- [desktop-portable.test.ts](desktop-portable.test.ts) · T02 独立数据目录路径解析、便携包组装、仅替换 `app/` 升级与跨目录复制迁移回归，已加入 `npm test` 的显式列表

配置说明：`tsconfig.server.json` 排除 `tests/**/*.browser.ts`，这些使用 DOM 的夹具改由 `tsconfig.json` 与前端代码一起检查；服务端检查保留 Node 测试及共用运行器。`package.json` 的显式测试列表新增 K15 入口；配置文件不支持注释，故在这里记录变更含义。

[返回上级目录](../README.md)

## 局域网原路径直传

- `lan-stream.test.ts`：授权伪造/幂等、进度与完成分离、源变化、UDP 能力更新/失效、离线等待，以及两个独立进程的真实 HTTP 传输、双方暂停继续、接收端重启续传、完成回执、取消清理、空文件和空目录。
- `lan-stream-worker.ts`：仅由该集成测试 fork 的隔离服务端；不加入默认测试入口，不连接真实资料库。
- `lan-peer-storage.test.ts`：同名 rename/overwrite/ask 和空文件回归改为新原路径存储入口，普通消息测试保持原行为。

`package.json` 的 `scripts.test` 显式追加 `tests/lan-stream.test.ts`，不增加第三方依赖。限速业务单位为十进制 MB/s，1 表示每秒 1,000,000 字节；测试允许首块突发及计时误差，不把回环测试作为真实局域网性能证明。

## 桌面双实例启动

云文档上传验收覆盖区域外不触发、区域内松开自动上传、真实 XHR 进度、暂停中止后相同编号继续、已提交但回执丢失不重复、关闭列表不取消后台队列、重开列表及主动打开成功文档。浏览器夹具隔离传输边界；真实桌面验证分别在通讯录、文件、任务、设置页原生拖入而不写库，再在云文档原生拖入并限速观察实际进度、暂停继续和成功计数。截图为 `cloud-drop-overlay.png`、`cloud-upload-progress.png` 和 `cloud-upload-success.png`。暂停实际请求时服务端可能记录正常的 request aborted 诊断，该情况不作为业务失败或伪造成功。

聊天文件拖入的真实 UI 验收通过 `verify-lan-dual.mjs` 执行：原生拖入文本文件和目录，核对蓝边覆盖层、收件人、名称、大小与目录图标；确认前不创建任务；取消、关闭及 Escape 不留任务；文件和包含空子目录的目录确认后真实发送、接收及核对；混合文件/目录取消不重复建任务。聊天拖入不得出现全局文档导入提示或弹窗。设置 `LARK_LAN_UI_CAPTURE_DIR` 可保存实际拖入覆盖层及文件、目录确认截图；默认不生成截图，不访问用户资料。

`lan-transfer-display.browser.ts` 使用前端 DOM 类型检查生产 Hook，由 Node 测试运行器执行合成 HTTP 响应和单调时钟桩，覆盖字节/秒换算、暂停恢复、重试进度回退、完成清理；加入 `scripts.test`。

`lan-stream.test.ts` 增加本机目录定位边界，覆盖未知/未完成任务、发送原路径、接收保存位置以及缺少来源的旧发送记录。

真实双实例验证还观察双向消息正文到达耗时、限速传输期间聊天卡片和文件中心的实际速度显示、完成隐藏，以及系统目录桥的有效任务、无效任务和文件移走行为。系统定位测试会唤起资源管理器选中临时合成文件；不运行文件内容。

震动验收通过真实按钮发送，在 HTML 根监听实际 CSS 动画事件，跨页面卸载消息组件后仍能核对播放与结束复位。覆盖接收端位于其它页面、原生窗口最小化、模拟托盘隐藏三种情况，检查自动定位发送人以及真实 `isVisible/isMinimized/isFocused` 状态。接收设置通过真实 API 关闭和恢复，验证禁用时不唤起、重新启用后新提醒有效；直接重投相同消息验证不重复唤起。普通文字作为对照，不弹窗或抢占页面；切页重开历史震动不重播。未模拟文档保存失败或 Windows 全屏应用的焦点限制。

`desktop-lan-test.test.ts` 纳入 `npm test`：验证显式启用、A/B 六个端口互补、资料与单实例锁目录分离、覆盖继承的真实路径、非法参数拒绝、便携启动器参数及已用测试资料的覆盖保护。严格 JSON 的测试脚本字段仅追加此文件，保留现有用例。

真实窗口验收另运行 `npm run verify:lan-dual`，共用人工启动器和实际主进程；该脚本使用临时目录和隐藏窗口完成 UI 拖入确认、接收、文件核对及同身份重连。不会把自动验证样本放入人工使用的 `.lan-test/`。
