/** E10 入口：保留独立测试名称，浏览器夹具复用隔离运行器。 */
import { test } from 'node:test'; // 使用与服务端测试相同的 Node 运行器。
import { browserAvailable, runBrowserFixture } from './browserHarness'; // 共用浏览器启动与清理，不复制实现。

test('E10: HTML 格式清理、纯文本粘贴与相邻编辑的独立撤销重做', {
  skip: browserAvailable ? false : '未找到 Edge；可设置 LARK_TEST_BROWSER 指向 Chromium',
}, async () => {
  await runBrowserFixture('tests/clipboard.browser.ts'); // 页面中的所有断言成功后才通过。
});
