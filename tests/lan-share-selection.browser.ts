/** 文件中心共享选择的真实浏览器组件回归；按 .browser.ts 归入 DOM 类型检查，不访问用户目录。 */
import { createApp, h, nextTick } from 'vue'; // 挂载生产组件并等待 DOM 更新。
import FilesWorkspace from '@/components/files/FilesWorkspace.vue'; // 验证实际表单及生命周期。
import type { CreateLanShareReqParams } from '@/types/lan'; // 发布接口使用生产契约。

/** condition 为行为结果，message 为失败说明；失败抛异常终止夹具，无其他副作用。 */
function verify(condition: boolean, message: string): void {
  if (!condition) { // 只在结果不符合预期时终止。
    throw new Error(message); // 将可读说明交给统一结束处理。
  }
}

/** 无参数异步入口；挂载组件并模拟选择、取消和发布，完成后清理宿主测试桩。 */
async function run(): Promise<void> {
  const root = document.createElement('div'); // 本夹具专用挂载元素。
  document.body.append(root); // 真实 DOM 上触发按钮点击。
  let nextItemList: DesktopAuthorizedItem[] = []; // 系统选择器下一次返回的合成摘要，空数组表示取消。
  const releasedList: string[] = []; // 捕获临时令牌释放，不触碰磁盘。
  const submittedList: CreateLanShareReqParams[] = []; // 捕获生产表单的实际发布参数。
  let success = false; // 首次模拟发布失败，再测试重试成功。
  const fileItem: DesktopAuthorizedItem = { // 合成文件授权摘要。
    sourceToken: 'file-token', // 不是真实能力令牌。
    name: '实际文件.txt', // 只读展示名称。
    totalBytes: 1234, // 字节数，故意不使用旧默认 1 MB。
    isFolder: false, // 文件类型。
  };
  const folderItem: DesktopAuthorizedItem = { // 合成目录摘要。
    ...fileItem, // 复用合成字节数，测试不依赖实际磁盘。
    sourceToken: 'folder-token', // 与普通文件不同的临时授权。
    name: '实际目录', // 目录展示名。
    isFolder: true, // 使用目录图标和类型。
  };
  const originalBridge = window.larkDesktop; // 结束时恢复原宿主引用。
  Object.defineProperty(window, 'larkDesktop', { // 浏览器夹具只提供本用例所需能力。
    configurable: true, // 允许 finally 恢复，不影响其他夹具。
    value: {
      /** 无参数；返回本轮测试指定的文件摘要，不打开系统对话框。 */
      chooseFilesForSend: async () => nextItemList, // 验证组件使用文件选择入口。
      /** 无参数；返回本轮测试指定的目录摘要，不访问磁盘。 */
      chooseFolderForSend: async () => nextItemList, // 验证组件使用目录选择入口。
      /** tokens 为待释放摘要编号；记录到数组，返回完成 Promise。 */
      releaseSources: async (tokens: string[]) => {
        releasedList.push(...tokens); // 只记录释放请求，不删除任何源文件。
      },
    }, // 其余桌面能力不会被文件中心调用。
  });
  const app = createApp({ // 本用例只挂载文件中心，不启动整个资料库。
    /** 无参数渲染回调；返回生产文件中心，发布桩模拟确定的成功或失败。 */
    render: () => h(FilesWorkspace, {
      transferList: [], // 不加载用户传输历史。
      transferSpeedMap: {}, // 无活动传输。
      pendingAcceptCount: 0, // 无待接收任务。
      shareList: [], // 不读取已有共享。
      selfDeviceId: 'test-self', // 合成设备编号。
      shareOwnerFilter: '', // 展示所有合成共享。
      /** params 为组件实际提交的参数；记录后返回当前配置的发布结果，不发送 HTTP。 */
      onCreateShare: async (params: CreateLanShareReqParams) => {
        submittedList.push(params); // 保存提交内容供契约断言。
        return success; // 失败时应保留选择，成功才允许清空。
      },
    }),
  });
  /** label 为按钮可见文本；点击后等待组件异步处理及 Vue 更新，无返回值。 */
  async function click(label: string): Promise<void> {
    /** item 为候选按钮；忽略分类按钮尾部的计数，仅匹配用户可见名称前缀。 */
    const button = Array.from(root.querySelectorAll('button')).find((item) => item.textContent?.trim().startsWith(label)); // 分类按钮含独立计数文本。
    verify(Boolean(button), `未找到按钮：${label}`); // 缺少生产入口时立即失败。
    button!.click(); // 使用真实 DOM 点击事件执行组件逻辑。
    await new Promise((resolve) => setTimeout(resolve, 0)); // resolve 为计时完成回调，等待宿主 Promise 链清空。
    await nextTick(); // 等待响应式视图更新。
  }
  try { // 无论断言是否通过都卸载组件。
    app.mount(root); // 触发生产 setup 与生命周期注册。
    await click('局域网共享'); // 按用户操作进入共享表单。
    verify(!root.querySelector('input[placeholder*="输入共享"]'), '仍要求用户手输名称'); // 不允许旧虚构名称入口。
    await click('发布共享'); // 未选文件时按钮应被禁用。
    verify(submittedList.length === 0, '未选择时仍提交发布'); // 禁用必须阻断事件。
    nextItemList = [fileItem]; // 下一次原生文件选择成功。
    await click('选择文件'); // 执行文件选择入口。
    verify(root.textContent!.includes(fileItem.name), '未显示真实所选文件名称'); // 摘要来自宿主。
    nextItemList = []; // 模拟系统对话框取消。
    await click('选择目录'); // 取消不应清空旧选择。
    verify(root.textContent!.includes(fileItem.name), '取消选择丢失原文件'); // 保留用户之前选择。
    await click('发布共享'); // 首次接口失败。
    verify(root.textContent!.includes(fileItem.name), '发布失败提前清空选择'); // 用户可以直接重试。
    verify(submittedList[0]?.sourceToken === fileItem.sourceToken && !submittedList[0]?.name, '没有通过授权发布'); // 不提交伪造名称。
    success = true; // 下一次接口成功。
    await click('发布共享'); // 重试相同授权。
    verify(!root.textContent!.includes(fileItem.name), '发布成功未清空选择'); // 成功才清空摘要。
    verify(releasedList.includes(fileItem.sourceToken), '成功后没有释放短期授权'); // 持久化共享不依赖令牌。
    nextItemList = [folderItem]; // 选择真实目录摘要。
    await click('选择目录'); // 使用独立目录入口。
    verify(root.textContent!.includes(folderItem.name), '未展示所选目录'); // 目录名称正确。
  } finally { // 清理组件与测试宿主。
    app.unmount(); // 触发未发布目录令牌清理。
    root.remove(); // 移除本夹具 DOM。
    Object.defineProperty(window, 'larkDesktop', { configurable: true, value: originalBridge }); // 恢复宿主引用。
  }
  verify(releasedList.includes(folderItem.sourceToken), '离页未释放待发布目录授权'); // 不覆盖前面真正失败的断言原因。
}

/** 无参数成功回调；通知运行器全部断言完成，无返回值。 */
void run().then(() => {
  document.body.dataset.result = 'passed'; // 浏览器运行器据此结束。
/** error 为任意失败原因；输出纯文本诊断，不注入 HTML。 */
}).catch((error: unknown) => {
  document.body.dataset.result = 'failed'; // 标记行为回归失败。
  document.body.textContent = error instanceof Error ? error.message : String(error); // 向 Node 运行器返回错误说明。
});
