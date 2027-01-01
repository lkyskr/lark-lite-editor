/** 公共删除确认弹窗浏览器回归。 */
import test from 'node:test'; // 现有测试框架。
import { browserAvailable, runBrowserFixture } from './browserHarness'; // 独立浏览器与资料。
/** 无参数异步回调，验证公共弹窗真实操作。 */
test('删除确认复用公共弹窗并保留既有输入确认行为', { skip: !browserAvailable }, async () => {
  await runBrowserFixture('tests/delete-dialog.browser.ts'); // 使用生产组件和主题样式。
});
