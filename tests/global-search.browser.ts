/** 在隔离浏览器中验证生产搜索、错误重试和折叠栏几何位置。 */
import { createApp, h, nextTick } from 'vue'; // 挂载真实组件。
import GlobalSearch from '../src/components/layout/GlobalSearch.vue'; // 生产搜索入口。
import AppRail from '../src/components/layout/AppRail.vue'; // 生产导航。
import '../src/styles/common/theme.css'; // 真实主题变量。
import '../src/styles/layout/rail.css'; // 真实侧栏定位。

/** value 为条件，message 为失败诊断，失败时抛出断言。 */
function verify(value: unknown, message: string): void {
  if (!value) {
    throw new Error(message); // 将失败交给运行器。
  }
}
/** 无参数异步验收，所有资料与 HTTP 响应仅在本夹具内。 */
async function run(): Promise<void> {
  /** url 为本次接口路径，返回固定消息和文档摘要。 */
  window.fetch = async (url) => {
    return Response.json(String(url).includes('/api/search')
      ? { hits: [{ id: 'doc', title: '项目文档', snippet: '搜索正文' }], hasMore: false }
      : { hits: [{ message: { id: 'msg', conversationId: 'group', content: '项目消息', kind: 'text', senderName: '同事' }, conversationTitle: '项目群' }] }); // 不访问用户资料库。
  };
  const root = document.createElement('div'); // 当前夹具容器。
  document.body.append(root); // 提供真实布局。
  const rail = createApp({ render: () => h(AppRail, { theme: 'light', activeModule: 'messages', activeDocId: '', isTaskStatsActive: false, compact: true, openedDocs: [{ id: 'doc', title: '测试文档' }], profileName: '测' }) }); // 使用包含快捷导航的实际收起状态。
  rail.mount(root); // 挂载生产导航。
  await nextTick(); // 等待布局生成。
  const search = root.querySelector('.rail-search-btn')!.getBoundingClientRect(); // 实际搜索按钮边界。
  const plus = root.querySelector('.rail-create-btn')!.getBoundingClientRect(); // 实际加号位置。
  const avatar = root.querySelector('.rail-profile-chip')!.getBoundingClientRect(); // 实际头像位置。
  verify(Math.abs(avatar.left - search.left) < 1 && avatar.bottom <= search.top, '头像应居中并位于搜索上方'); // 覆盖旧绝对定位回归。
  verify(search.width === search.height && search.width === 32, '搜索按钮应为32px圆形'); // 防止宽框残留。
  verify(plus.top >= search.bottom, '加号必须在搜索下方'); // 按用户指定顺序。
  verify(!root.querySelector('.rail-fold-btn'), '底部仍有折叠按钮'); // 对齐原型。
  for (const compact of [false, true]) { // compact 覆盖展开与折叠样式。
    root.querySelector('.lark-app-rail')!.classList.toggle('is-compact', compact); // 核对两套网格定位。
    const historyTop = root.querySelector('.rail-history-section')!.getBoundingClientRect().top; // 快捷导航顶部。
    const modulesBottom = root.querySelector('.rail-module-list')!.getBoundingClientRect().bottom; // 模块菜单底部。
    const toolsTop = root.querySelector('.rail-bottom-fold')!.getBoundingClientRect().top; // 底部工具顶部。
    verify(historyTop >= modulesBottom && historyTop < toolsTop, '快捷导航必须位于模块之后和底部工具之前'); // 防止隐式网格将其排至底部。
    const icons = root.querySelectorAll('.rail-bottom-fold > button > svg'); // 主题与设置的实际图标。
    const themeRect = icons[0]!.getBoundingClientRect(); // 当前主题图标边界。
    const settingsRect = icons[1]!.getBoundingClientRect(); // 设置图标边界。
    verify(Math.abs(themeRect.left + themeRect.width / 2 - settingsRect.left - settingsRect.width / 2) < 1, '主题和设置图标中心线未对齐'); // 覆盖展开和折叠定位。
  }
  rail.unmount(); // 释放动画监听。
  let selected = ''; // 记录实际选择事件。
  const app = createApp({ render: () => h(GlobalSearch, {
    items: [{ id: 'group', category: '群组', title: '项目群', detail: '' }, { id: 'person', category: '联系人', title: '测试同事', detail: '127.0.0.1' }],
    onSelect: (row) => { selected = row.id; }, // 只记录，不导航真实库。
  }) }); // 挂载搜索生产组件。
  app.mount(root); // 首次挂载自动聚焦。
  await nextTick(); // 等待原生弹窗。
  verify(document.activeElement === root.querySelector('input'), '首次打开没有输入焦点'); // 验证实际可输入性。
  const input = root.querySelector<HTMLInputElement>('input')!; // 实际搜索输入框。
  input.value = '项目'; // 合成搜索词。
  input.dispatchEvent(new Event('input', { bubbles: true })); // 走生产防抖入口。
  await new Promise((resolve) => setTimeout(resolve, 400)); // 等待本地异步响应。
  verify(root.textContent!.includes('项目文档') && root.textContent!.includes('项目消息'), '远端跨模块结果未显示'); // 核对两个接口真实映射。
  root.querySelector<HTMLButtonElement>('.search-result')!.click(); // 走生产选择事件。
  verify(selected !== '', '结果点击没有交付目标'); // 定位信息必须上报。
  verify(localStorage.getItem('flynote_search_history')?.includes('项目'), '实际选择后未保存历史'); // 历史只记录有效操作。
  const successFetch = window.fetch; // 保留本夹具的成功响应，不接触外部接口。
  /** 无参数失败桩，模拟现有接口返回不可用。 */
  window.fetch = async () => { throw new Error('搜索接口暂不可用'); }; // 验证显式失败反馈。
  input.value = '失败'; // 触发下一次实际防抖查询。
  input.dispatchEvent(new Event('input', { bubbles: true })); // 仍沿生产入口处理。
  await new Promise((resolve) => setTimeout(resolve, 400)); // 等待失败响应展示。
  verify(root.querySelector('[role=alert]')?.textContent?.includes('连接本地服务失败'), '失败没有可重试反馈'); // 公共请求层统一网络错误文案。
  window.fetch = successFetch; // 恢复成功桩供实际重试使用。
  const retry = root.querySelector<HTMLButtonElement>('[role=alert] button')!; // 当前可见重试按钮。
  retry.click(); // 生产查询重试。
  await new Promise((resolve) => setTimeout(resolve, 50)); // 等待成功桩返回。
  verify(!root.querySelector('[role=alert]'), '重试成功后没有清理错误'); // 错误状态可恢复。
  app.unmount(); // 清理模态、定时器和焦点。
  root.remove(); // 移除本次 DOM。
}
/** 成功回调，只有完整交互通过后报告完成。 */
void run().then(() => {
  document.body.dataset.result = 'passed'; // 告知隔离运行器成功。
}).catch((error: unknown) => { // error 为断言或运行错误。
  document.body.dataset.result = 'failed'; // 明确报告失败。
  document.body.textContent = String(error); // 以纯文本输出诊断。
});
