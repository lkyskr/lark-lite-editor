/** K01 浏览器夹具：真实控制器和模态组件，隔离模拟服务端分页，不访问真实资料库。 */
import { createApp, h, nextTick, ref } from 'vue'; // 渲染实际弹窗并驱动修订变化。
import BacklinksModal from '../src/components/documents/modals/BacklinksModal.vue'; // 使用产品组件验证焦点及结果显示。
import { useBacklinks } from '../src/features/documents/useBacklinks'; // 验证业务异步边界和分页。
import type { BacklinkSourceResInfo } from '../src/types/document'; // 统一从 src/types/ 引入显式契约构造模拟响应。
import '../src/styles/common/theme.css'; // 复用真实主题。
import '../src/styles/documents/backlinks.css'; // 核对窄屏布局及主题应用。

/** condition 为行为条件，message 为失败诊断；不满足时立即终止。 */
function verify(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

/** milliseconds 为等待 UI 防抖及微任务的时长，单位毫秒，返回不阻塞浏览器的 Promise。 */
function pause(milliseconds: number): Promise<void> {
  return new Promise((resolvePause) => setTimeout(resolvePause, milliseconds));
}

/** 无参执行控制器及真实组件检查，结束后恢复所有替换资源。 */
async function runBacklinkChecks(): Promise<void> {
  const originalFetch = window.fetch; // 测试结束恢复请求，不污染其他页面夹具。
  let sourceList: BacklinkSourceResInfo[] = Array.from({ length: 21 }, (_value, index) => ({
    id: `source-${index}`, title: `来源 ${index}`, icon: '📘', updatedAt: index,
    referenceCount: 1, contexts: ['前文 <script>不是脚本</script> 引用标签 后文'], // 摘要必须作为纯文本渲染。
  }));
  let failRequest = false; // 模拟网络失败后重试，旧结果应保留。
  let resolveOld: ((response: Response) => void) | undefined; // 延迟旧文档请求，即便切换后返回也不能串写。
  let requestCount = 0; // 用于证明关闭后窗口激活不会再次请求。
  window.fetch = async (input) => {
    requestCount++;
    const url = new URL(String(input), 'http://fixture'); // 本地模拟接口路径，不发出真实网络请求。
    if (url.pathname.includes('/old/backlinks')) {
      return new Promise<Response>((resolveResponse) => { resolveOld = resolveResponse; }); // 故意不响应 AbortSignal，额外验证序号兜底。
    }
    if (failRequest) {
      throw new Error('模拟连接失败');
    }
    const offset = Number(url.searchParams.get('offset') ?? 0); // 按真实接口每页 20 项返回。
    return Response.json({ items: sourceList.slice(offset, offset + 20), hasMore: sourceList.length > offset + 20 });
  };
  const controller = useBacklinks(); // 单独验证控制器竞态，再验证组件生命周期。
  try {
    controller.setTarget('old');
    const oldRequest = controller.refresh(); // 先发起旧目标查询但暂不完成。
    controller.setTarget('new');
    await controller.refresh();
    resolveOld?.(Response.json({ items: [{ ...sourceList[0]!, id: 'old-result' }], hasMore: false }));
    await oldRequest;
    verify(controller.sourceList.value[0]?.id === 'source-0', '旧目标响应覆盖当前结果');
    await controller.refresh(true); // 加载第二页并保留已展示内容。
    verify(controller.sourceList.value.length === 21 && !controller.hasMore.value, '分页重复或遗漏');
    await controller.refresh(); // 自动刷新不得收起已展开的第二页。
    verify(controller.sourceList.value.length === 21, '刷新丢弃已展开的后续页');
    failRequest = true;
    await controller.refresh();
    verify(Boolean(controller.errorMessage.value) && controller.sourceList.value.length === 21, '失败未提示或清空了旧结果');
    failRequest = false;
    sourceList = [];
    await controller.refresh();
    verify(!controller.errorMessage.value && !controller.sourceList.value.length, '取消引用后仍有来源残留');
  } finally {
    controller.dispose(); // 独立控制器请求结束后回收，防止与界面实例共享状态。
  }
  const root = document.createElement('div'); // 真实 Vue 模态组件挂载点。
  const focusButton = document.createElement('button'); // 模拟稳定存在的更多操作按钮。
  focusButton.textContent = '更多';
  document.body.append(focusButton, root);
  focusButton.focus();
  const revision = ref('1'); // 模拟工作区保存或来源删除后的修订变化。
  const visible = ref(true); // 通过卸载验证计时器与监听释放。
  let openedId = ''; // 实际点击来源后的导航事件。
  sourceList = [{ id: 'click-source', title: '来源标题', icon: '📘', updatedAt: 1,
    referenceCount: 2, contexts: ['<script>纯文本上下文</script>'] }];
  const app = createApp({ render: () => visible.value ? h(BacklinksModal, {
    docId: 'target', title: '目标', revision: revision.value, returnFocus: focusButton,
    onClose: () => { visible.value = false; }, // 与工作区相同，关闭即卸载。
    'onOpen-document': (id: string) => { openedId = id; }, // render 函数按 emit 原始事件名注册，核对稳定 ID。
  }) : null });
  let eventError = ''; // 记录真实组件事件异常，避免只看到导航断言失败。
  app.config.errorHandler = (error: unknown) => { eventError = error instanceof Error ? error.message : String(error); };
  try {
    app.mount(root);
    await pause(350); // 等待首次 250 毫秒防抖和 Vue 渲染。
    const dialog = root.querySelector('dialog')!; // 浏览器原生模态元素。
    verify(dialog.open && dialog.contains(document.activeElement), '弹窗首次打开未获得焦点');
    verify(root.querySelectorAll('.backlinks-list li').length === 1, '来源未展示');
    verify(!root.querySelector('script') && root.textContent?.includes('<script>纯文本上下文</script>') === true, '上下文未按纯文本渲染');
    const sourceButton = root.querySelector<HTMLButtonElement>('.backlinks-list button')!; // 用户点击来源跳转。
    sourceButton.click();
    verify(openedId === 'click-source' && !eventError, `来源跳转失败：${eventError || openedId}`);
    sourceList = [];
    revision.value = '2'; // 模拟保存取消引用，组件应重新加载而非缓存旧列表。
    await pause(350);
    verify(!root.querySelectorAll('.backlinks-list li').length && root.textContent?.includes('暂无其他文档') === true, '来源删除后界面未更新');
    sourceList = [{ id: 'other-window', title: '另一窗口新增来源', icon: '📘', updatedAt: 2, referenceCount: 1, contexts: ['新上下文'] }];
    window.dispatchEvent(new Event('focus')); // 模拟重新激活窗口，主动检查其他窗口保存的引用。
    await pause(50);
    verify(root.textContent?.includes('另一窗口新增来源') === true, '窗口重新激活后未更新来源');
    document.documentElement.dataset.theme = 'dark';
    verify(getComputedStyle(dialog).backgroundColor === 'rgb(35, 38, 45)' && dialog.getBoundingClientRect().width <= window.innerWidth, '窄屏或暗色主题异常');
    dialog.dispatchEvent(new Event('cancel', { cancelable: true })); // 与 Esc 相同的原生关闭路径。
    await nextTick();
    verify(!root.querySelector('dialog') && document.activeElement === focusButton, '关闭后未卸载或焦点未恢复');
    const countAfterClose = requestCount; // 关闭后的重新激活不能发起查询。
    window.dispatchEvent(new Event('focus'));
    await pause(50);
    verify(requestCount === countAfterClose, '关闭后仍残留自动刷新监听');
  } finally {
    app.unmount(); // 释放组件及防抖、轮询、在途请求。
    root.remove();
    focusButton.remove();
    window.fetch = originalFetch;
  }
}

void runBacklinkChecks().then(() => {
  document.body.dataset.result = 'passed'; // 所有异步操作完成后才报告成功。
}).catch((error: unknown) => {
  document.body.dataset.result = 'failed';
  document.body.textContent = error instanceof Error ? error.message : String(error); // 只输出纯文本诊断。
});
