/** K01 界面回归入口，与 E10/K15 共用隔离浏览器运行器。 */
import { test } from 'node:test'; // 显式加入项目测试列表。
import { browserAvailable, runBrowserFixture } from './browserHarness'; // 使用独立临时目录和浏览器配置。

test('K01: 反向链接请求隔离、失败重试、分页刷新和弹窗焦点清理', {
  skip: browserAvailable ? false : '未找到 Edge；可设置 LARK_TEST_BROWSER 指向 Chromium',
}, async () => {
  await runBrowserFixture('tests/backlinks.browser.ts'); // 页面完成异步断言后才报告成功。
});
