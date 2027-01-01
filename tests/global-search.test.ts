/** 全局搜索与折叠栏的真实浏览器回归。 */
import test from 'node:test'; // 复用现有测试框架。
import { browserAvailable, runBrowserFixture } from './browserHarness'; // 隔离浏览器与资料目录。
/** 无参数回调，使用生产组件验证关键交互。 */
test('跨模块搜索与折叠导航入口', { skip: !browserAvailable }, async () => {
  await runBrowserFixture('tests/global-search.browser.ts'); // 由页面断言决定结果。
});
