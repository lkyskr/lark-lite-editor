/** 置顶分区的真实组件回归。 */
import test from 'node:test'; // 使用现有运行器。
import { browserAvailable, runBrowserFixture } from './browserHarness'; // 隔离资料与浏览器。
/** 无参数异步回调，验证置顶、打开、取消和回收站相邻场景。 */
test('置顶文档独立展示且取消后恢复原目录', { skip: !browserAvailable }, async () => {
  await runBrowserFixture('tests/sidebar-pins.browser.ts'); // 以真实DOM结果验收。
});
