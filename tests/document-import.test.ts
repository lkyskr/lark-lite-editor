/** K15 浏览器入口：使用真实组件和文件拖拽事件，HTTP 响应由夹具隔离模拟。 */
import { test } from 'node:test'; // 将新用例纳入显式测试列表。
import { browserAvailable, runBrowserFixture } from './browserHarness'; // 复用独立配置目录，绝不接触用户浏览器。

test('K15: 全局文件拖入、确认焦点、类型与体积边界、部分失败和重试', {
  skip: browserAvailable ? false : '未找到 Edge；可设置 LARK_TEST_BROWSER 指向 Chromium',
}, async () => {
  await runBrowserFixture('tests/document-import.browser.ts'); // 真实服务端幂等与持久化由数据库集成测试覆盖。
});
