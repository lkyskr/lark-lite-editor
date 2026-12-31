/** 一级导航协作入口回归：只挂载真实组件，事件使用隔离父级装配，不连接真实设备。 */
import { createApp, h, nextTick, ref } from 'vue'; // 使用真实 DOM 和异步挂载生命周期。
import AppRail from '@/components/layout/AppRail.vue'; // 验证头像、加号按钮及公共菜单。
import MessagesWorkspace from '@/components/messages/MessagesWorkspace.vue'; // 打开原有三种弹窗，不复制业务实现。
import type { AppModuleKey } from '@/types/document'; // 父级导航使用生产模块契约。
import type { LanCollabAction } from '@/types/lan'; // 单次协作请求使用生产类型。
import '@/styles/index.css'; // 使用实际菜单、头像与侧栏样式。

/** condition 为行为断言，message 为诊断说明；失败抛错，成功无副作用。 */
function verify(condition: boolean, message: string): void {
  if (!condition) { // 行为不符合预期时立即终止。
    throw new Error(message); // 将说明交给统一结束回调。
  }
}

/** 无参数异步入口；覆盖普通/窄栏菜单、键盘和三种既有弹窗，结束后清理所有组件。 */
async function run(): Promise<void> {
  const root = document.createElement('div'); // 本测试专用的挂载点。
  document.body.append(root); // 与实际浏览器 DOM 连接。
  const activeModule = ref<AppModuleKey>('settings'); // 从非消息模块进入，验证请求跨挂载传递。
  const pendingAction = ref<LanCollabAction | null>(null); // 与产品装配相同的一次性请求。
  const compact = ref(false); // 验证普通侧栏和紧凑侧栏。
  const resizing = ref(false); // 普通拖动应跟手，形态切换才启用吸附动画。
  const expandedWidth = ref(180); // 模拟应用层合法的展开宽度，单位逻辑像素。
  const actionList: LanCollabAction[] = []; // 捕获真实菜单派发的动作。
  const app = createApp({ // 只装配导航和消息工作区，不加载其他业务模块。
    /** 无参数渲染回调；返回真实组件并以最小隔离状态绑定事件。 */
    render: () => h('div', {
      style: { display: 'flex', height: '800px', '--rail-width': `${expandedWidth.value}px` }, // 与应用层使用相同的宽度变量。
    }, [
      h(AppRail, {
        theme: 'light', // 初始浅色，沿用真实主题变量。
        activeModule: activeModule.value, // 响应用户导航。
        activeDocId: '', // 无打开文档。
        isTaskStatsActive: false, // 不进入任务统计。
        compact: compact.value, // 测试中可切换窄栏。
        resizing: resizing.value, // 将真实拖动状态传给生产导航组件。
        openedDocs: [], // 不引用用户文档历史。
        profileName: '测试用户姓名', // 姓名可用于头像提示，但不能作为可见标签出现。
        profileStatus: 'online', // 头像在线指示点。
        /** target 为真实导航事件的模块；更新隔离父级，不请求网络。 */
        onSelectModule: (target: AppModuleKey) => {
          activeModule.value = target; // 模拟应用层正常导航成功。
        },
        /** action 为真实菜单动作；记录后切到消息并传递待打开弹窗请求。 */
        onOpenCollab: (action: LanCollabAction) => {
          actionList.push(action); // 不直接操作消息组件的私有方法。
          activeModule.value = 'messages'; // 验证下一轮挂载即可打开。
          pendingAction.value = action; // 无需固定延时或事件总线。
        },
      }),
      activeModule.value === 'messages' ? h(MessagesWorkspace, {
        conversationList: [], // 无真实聊天历史。
        activeConversation: null, // 没有选中私聊也可以打开建群入口。
        messageList: [], // 不访问用户消息。
        messagesLoading: false, // 没有在途消息请求。
        draftMap: {}, // 无真实草稿。
        scrollTopMap: {}, // 无历史滚动位置。
        highlightMessageId: '', // 无消息定位。
        nudgeMessageId: '', // 不触发震动。
        deviceList: [], // 群发和广播列表使用空合成设备。
        transferMap: {}, // 不创建真实传输。
        transferSpeedMap: {}, // 无传输速度。
        documentList: [], // 无可分享文档。
        taskList: [], // 无真实任务。
        allowWindowNudge: false, // 不调用桌面提醒。
        localIp: '127.0.0.1', // 合成回环地址。
        sidebarOpen: true, // 展示消息标题，确认旧快捷按钮已移除。
        collabAction: pendingAction.value, // 从一级栏传递真实动作。
        /** action 为已打开的请求；消费后防止重新挂载重播。 */
        onCollabHandled: (action: LanCollabAction) => {
          if (pendingAction.value === action) { // 不消费更新的其他请求。
            pendingAction.value = null; // 模拟生产装配的一次性确认。
          }
        },
      }) : null, // 其他模块无需挂载完整业务 UI。
    ]),
  });
  /** 无参数查询；返回真实导航加号按钮，找不到时抛错。 */
  function trigger(): HTMLButtonElement {
    const button = root.querySelector<HTMLButtonElement>('.rail-create-btn'); // 用产品稳定样式类定位入口。
    verify(Boolean(button), '头像右侧没有加号入口'); // 不绕过菜单状态。
    return button!; // 已确认存在的原生按钮。
  }
  /** 无参数打开菜单；模拟真实 mousedown 再 click，以覆盖公共菜单捕获关闭行为。 */
  async function toggle(): Promise<void> {
    const button = trigger(); // 每轮读取仍在页面中的按钮。
    button.focus(); // 与真实鼠标按下后的按钮焦点一致。
    button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); // 外点监听位于捕获阶段。
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })); // 明确模拟鼠标来源，不能用零计数伪装键盘触发。
    await nextTick(); // 等待 Teleport 菜单挂载或移除。
  }
  /** milliseconds 为等待的真实毫秒数；用于观察浏览器实际过渡中间帧，不修改组件状态。 */
  async function pause(milliseconds: number): Promise<void> {
    /** resolve 为计时完成回调；交还主线程让浏览器执行布局和动画。 */
    await new Promise((resolve) => setTimeout(resolve, milliseconds)); // 不以假定帧数冒充实际动画。
  }
  try { // 断言失败也卸载浮层及其全局事件监听。
    app.mount(root); // 初始为设置模块，消息尚未挂载。
    await nextTick(); // 等待头像与菜单按钮呈现。
    verify(!root.querySelector('.rail-profile-name'), '仍存在用户姓名标签'); // 只保留头像。
    verify(!root.querySelector('.rail-profile-header')!.textContent!.includes('测试用户姓名'), '头像区域仍显示全名'); // title 提示允许保留。
    const avatarRect = root.querySelector('.rail-profile-avatar')!.getBoundingClientRect(); // 实际头像布局矩形。
    verify(avatarRect.width === 30 && avatarRect.height === 30, '头像没有采用参考的三十像素比例'); // 避免重新放大头像。
    verify(trigger().getBoundingClientRect().left >= avatarRect.right, '加号没有放在头像右侧'); // 确认普通栏左右布局。
    await toggle(); // 初次打开菜单。
    const labels = Array.from(document.querySelectorAll('.context-menu-label')).map((item) => item.textContent); // item 为真实公共菜单标签。
    verify(JSON.stringify(labels) === JSON.stringify(['创建群组', '群发', '广播']), '菜单加入了额外功能或遗漏原入口'); // 三项且仅三项。
    verify(!document.activeElement?.classList.contains('context-menu-item'), '鼠标打开菜单不应自动给首项添加键盘焦点框'); // 与参考菜单的默认外观一致。
    verify(document.querySelector('.is-rail-menu')!.getBoundingClientRect().width === 156, '导航菜单仍沿用过宽的右键菜单尺寸'); // 专用比例不影响其他菜单。
    await toggle(); // 重复点击同一加号必须关闭。
    verify(!document.querySelector('.lark-context-menu'), '重复点击加号没有关闭菜单'); // 防止捕获阶段关闭后立即重开。
    await toggle(); // 再打开，验证 Escape。
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); // 走公共菜单键盘入口。
    await nextTick(); // 等待关闭并恢复焦点。
    verify(!document.querySelector('.lark-context-menu') && document.activeElement === trigger(), 'Escape 未关闭并返回加号焦点'); // 保留可用键盘访问。
    await toggle(); // 再次打开以验证外部点击关闭。
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); // 菜单外点击不能触发业务。
    await nextTick(); // 等待监听器派发关闭。
    verify(!document.querySelector('.lark-context-menu') && actionList.length === 0, '外部关闭触发了业务或未关闭'); // 关闭不等同于发送。
    for (const [label, expected] of [['创建群组', '新建局域网群聊'], ['群发', '独立群发'], ['广播', '局域网广播']]) { // label 为入口名称，expected 为原弹窗标题。
      await toggle(); // 每一项都从加号菜单进入。
      /** item 为菜单按钮；按真实可见标签选择原有业务入口。 */
      const item = Array.from(document.querySelectorAll<HTMLButtonElement>('.context-menu-item')).find((button) => button.textContent?.includes(label!)); // button 为候选操作。
      verify(Boolean(item), `菜单缺少 ${label}`); // 先保证实际入口存在。
      item!.click(); // 执行公共菜单的关闭、焦点恢复及业务回调。
      await nextTick(); // 挂载消息组件并消费请求。
      await nextTick(); // 等待父级清除一次性请求后的 DOM 稳定。
      verify(root.querySelector('.lark-modal-backdrop')?.textContent?.includes(expected!) === true, `没有打开原有 ${label} 弹窗`); // 检查真实原弹窗。
      verify(pendingAction.value === null, '一次性弹窗请求未消费'); // 下次进入消息不能重播。
      verify(!root.querySelector('.lan-conv-quick-btns'), '消息标题仍保留原快捷按钮'); // 入口已经迁移。
      /** button 为原弹窗按钮；关闭不提交群聊、群发或广播。 */
      const close = Array.from(root.querySelectorAll<HTMLButtonElement>('.lark-modal-backdrop button')).find((button) => button.textContent?.trim() === '关闭'); // 使用原有关闭入口。
      close!.click(); // 保留原弹窗取消交互。
      activeModule.value = 'settings'; // 离开消息模块，下一轮重新挂载。
      await nextTick(); // 确认弹窗随业务模块卸载。
    }
    verify(JSON.stringify(actionList) === JSON.stringify(['create_group', 'mass_send', 'broadcast']), '菜单派发了错误业务动作'); // 原三种业务一一对应。
    activeModule.value = 'messages'; // 不带请求单纯重新进入消息页。
    await nextTick(); // 挂载新的消息组件。
    verify(!root.querySelector('.lark-modal-backdrop'), '返回消息页面重播旧弹窗'); // 一次性动作不留残影。
    resizing.value = true; // 普通拖动先验证不滞后。
    expandedWidth.value = 170; // 只调宽度，不切换形态。
    await nextTick(); // 提交真实宽度变化。
    verify(root.querySelector('.lark-app-rail')!.getBoundingClientRect().width === 170, '普通拖动出现不必要的动画滞后'); // 普通拖动应立即跟手。
    await pause(25); // 让上一轮无过渡的拖动布局先提交到浏览器渲染帧。
    compact.value = true; // 模拟拖过收起阈值。
    await nextTick(); // 浏览器开始执行真实收起过渡。
    await pause(55); // 在过渡尚未结束时测量。
    const shrinkingWidth = root.querySelector('.lark-app-rail')!.getBoundingClientRect().width; // 当前真实中间帧宽度。
    const motionReduced = matchMedia('(prefers-reduced-motion: reduce)').matches; // 系统减少动画时终态立即生效属于正确行为。
    verify(motionReduced || (shrinkingWidth > 68 && shrinkingWidth < 170), `收起没有真实中间帧：${shrinkingWidth}，${root.querySelector('.lark-app-rail')!.className}，${getComputedStyle(root.querySelector('.lark-app-rail')!).transitionDuration}`); // 输出实际帧及生产过渡状态便于定位。
    await pause(240); // 等待吸附完成后核对最终布局。
    const railRect = root.querySelector('.lark-app-rail')!.getBoundingClientRect(); // 测量窄栏实际边界。
    const plusRect = trigger().getBoundingClientRect(); // 测量缩窄后的加号位置。
    const compactAvatarRect = root.querySelector('.rail-profile-avatar')!.getBoundingClientRect(); // 折叠后头像位置。
    verify(railRect.width === 68 && compactAvatarRect.width === 30, '收起宽度或头像比例错误'); // 头像不随收起压缩变形。
    verify(plusRect.top > compactAvatarRect.bottom, '收起时加号仍挤在头像右侧'); // 与实机一致，收起后上下排列。
    verify(plusRect.right <= railRect.right && plusRect.left > railRect.left, '窄栏加号溢出或不可见'); // 头像与加号均应可用。
    resizing.value = false; // 接下来验证手动展开也有相同动画。
    compact.value = false; // 点击展开按钮后的目标状态。
    await nextTick(); // 启动反向过渡。
    await pause(55); // 测量展开中间帧。
    const growingWidth = root.querySelector('.lark-app-rail')!.getBoundingClientRect().width; // 真实展开过程中的宽度。
    verify(motionReduced || (growingWidth > 68 && growingWidth < 170), '展开没有真实中间帧'); // 常规偏好下两个方向均必须平滑。
    await pause(240); // 等待最终展开状态。
    verify(root.querySelector('.lark-app-rail')!.getBoundingClientRect().width === 170, '展开没有恢复拖动前宽度'); // 不能展开时重置用户宽度。
  } finally { // 清理测试挂载及公共菜单监听。
    app.unmount(); // 卸载两组件，释放浮层和拖放监听。
    root.remove(); // 不保留测试 DOM。
  }
}

/** 无参数成功回调；通知统一浏览器运行器全部行为断言通过。 */
void run().then(() => {
  document.body.dataset.result = 'passed'; // 只在全部异步操作完成后标记成功。
/** error 为任意失败原因；输出纯文本诊断，不注入 HTML。 */
}).catch((error: unknown) => {
  document.body.dataset.result = 'failed'; // 明确报告失败。
  document.body.textContent = error instanceof Error ? error.message : String(error); // 向 Node 运行器返回可读说明。
});
