# 自动化测试

按数据库集成、保存恢复和任务行为划分测试。调整业务模块时同步检查相关用例。

- [db-integration.test.ts](db-integration.test.ts)
- [save-recovery.test.ts](save-recovery.test.ts)
- [tasks.test.ts](tasks.test.ts)
- [clipboard.test.ts](clipboard.test.ts) · 在临时目录构建并运行 Edge 无头粘贴回归；未安装 Edge 时明确跳过，可用 `LARK_TEST_BROWSER` 指向 Chromium。已加入 `npm test` 的显式列表。
- [clipboard.browser.ts](clipboard.browser.ts) · 浏览器侧夹具，只创建独立编辑器，不访问后端或真实资料库。

[返回上级目录](../README.md)
