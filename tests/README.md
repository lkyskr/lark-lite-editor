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
