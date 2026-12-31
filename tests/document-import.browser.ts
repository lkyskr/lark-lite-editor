/** K15 浏览器夹具：真实 Vue 弹窗、全局拖拽和 File API，所有 HTTP 都在本页面隔离模拟。 */
import { createApp, h, nextTick } from 'vue'; // 渲染实际组件并等待响应式 DOM 更新。
import DocumentImport from '@/components/documents/modals/DocumentImport.vue'; // 不复制模板或导入控制逻辑。
import DocumentDropZone from '@/components/documents/DocumentDropZone.vue'; // 验证区域组件的真实 DOM 事件绑定。
import DocumentUploadPanel from '@/components/documents/DocumentUploadPanel.vue'; // 验证自动上传、暂停和成功列表。
import { useDocumentImport } from '@/features/documents/useDocumentImport'; // 覆盖生产队列及监听的完整生命周期。
import { convertImportFile, validateImportFile } from '@/features/documents/importFiles'; // 覆盖类型与空文件边界。
import { htmlToMarkdown } from '@/features/documents/editor/markdown'; // 从实际编辑器 HTML 导出，再经文件导入入口回读。
import type { DocItem, ImportNodeReqParams } from '@/types/document'; // 模拟 API 返回与上传提交的明确结构。
import '@/styles/common/theme.css'; // 使用实际明暗主题变量。
import '@/styles/documents/import.css'; // 核对实际弹窗布局和拖入遮罩。

/** condition 为行为断言，message 为失败诊断；不满足时终止夹具。 */
function verify(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

/** files 为外部拖入文件，type 为拖拽阶段，返回可用于核对默认导航是否被阻止的事件。 */
function drag(files: File[], type: string): DragEvent {
  const transfer = new DataTransfer(); // 使用真实浏览器 DataTransfer，模拟系统文件来源。
  for (const file of files) {
    transfer.items.add(file); // 保留文件 MIME，核对纯图片和混合文件的分流。
  }
  return new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true });
}

/** 无参执行全部异步回归；成功后由统一结束处理写入页面结果。 */
async function runImportChecks(): Promise<void> {
  const sourceHtml = [ // 完整样本包含表格、待办、代码、提示块和独立图片。
    '<table><tbody><tr><th>项目</th><th>备注</th></tr><tr><td>A|B</td><td></td></tr></tbody></table>', // 分隔符和空单元格。
    '<ul data-type="taskList"><li data-checked="true">完成</li><li data-checked="false">待办</li></ul>', // 两种勾选状态。
    '<pre><code class="language-typescript">const ok = 1 &lt; 2;</code></pre>', // 语言与转义字符。
    '<div data-callout="true" data-theme="green" data-emoji="🎯"><p>目标</p><p>进度</p></div>', // 图标、主题和多段。
    '<img src="/uploads/1700000000000_abcdef123456.png" alt="示意图" data-scale="50">', // 图片路径和不可恢复的排版。
  ].join(''); // 合并为单篇文档。
  const warningSet = new Set<string>(); // 保存本次导出的降级提示。
  const markdownText = htmlToMarkdown(sourceHtml, '往返验证', warningSet); // 使用生产转换逻辑生成 Markdown。
  const encoded = new TextEncoder().encode(markdownText); // 构造 UTF-8 文件内容。
  const imported = convertImportFile('验证.md', encoded.buffer); // 执行真实标题识别、转换与清理。
  const plainBytes = new TextEncoder().encode('# 原样标题\n<script>alert(1)</script>').buffer; // 构造含 Markdown 与 HTML 标签的样例。
  const plainImported = convertImportFile('原样.md', plainBytes, { plainTextOnly: true }); // 验证 DOC-06 纯文本导入选项。
  verify(plainImported.title === '原样', 'DOC-06 纯文本模式应保留文件名作为标题'); // 校验纯文本标题兜底。
  verify(plainImported.content.includes('# 原样标题'), 'DOC-06 纯文本模式不应解析 Markdown 标题'); // 校验保留 Markdown 符号。
  verify(plainImported.content.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'DOC-06 纯文本模式应保留 HTML 字面文本'); // 校验 HTML 转义。
  const body = new DOMParser().parseFromString(imported.content, 'text/html').body; // 以离线 DOM 校验语义节点。
  verify(imported.title === '往返验证', '标题丢失'); // 核对首行标题。
  verify(body.querySelectorAll('th').length === 2 && body.querySelectorAll('td').length === 2, '表格列错位'); // 包括空单元格。
  verify(body.querySelector('td')?.textContent === 'A|B', '表格竖线未还原'); // 检查管道转义。
  verify(body.querySelector('li[data-checked="true"]')?.textContent === '完成', '待办勾选丢失'); // 已完成项。
  verify(body.querySelector('li[data-checked="false"]')?.textContent === '待办', '待办未勾选状态丢失'); // 未完成项。
  verify(body.querySelector('pre code.language-typescript')?.textContent === 'const ok = 1 < 2;', '代码语言或正文改变'); // 代码内容。
  const callout = body.querySelector('[data-callout="true"][data-theme="green"][data-emoji="🎯"]'); // 使用主题和图标定位。
  verify(callout?.querySelectorAll('p').length === 2 && callout.textContent === '目标进度', '提示块丢失'); // 核对段落。
  const image = body.querySelector('img'); // 检查原库引用，避免触发实际图片读取。
  verify(image?.getAttribute('src') === '/uploads/1700000000000_abcdef123456.png' && image.alt === '示意图', '图片引用丢失'); // 路径与描述。
  verify(warningSet.size === 1 && Boolean(imported.warning), '图片排版或文件限制未提示'); // 导入导出均须说明限制。
  htmlToMarkdown('<table><tr><td colspan="2">合并</td></tr></table>', '', warningSet); // 额外生成不能保持合并的表格。
  verify([...warningSet].join('').includes('合并单元格'), '表格降级未提示'); // 明确复杂格式损失。
  const folder: DocItem = { id: 'folder', title: '目标目录', content: '', icon: '📁', isFolder: true,
    parentId: null, pinned: false, createdAt: 1, updatedAt: 1 }; // 真实目录模型的最小有效样本。
  let directoryAvailable = true; // 控制目录在确认期间被其他窗口删除的场景。
  let writesBlocked = false; // 模拟工作区正在进行整库恢复，导入必须拒绝。
  let failTextOnce = true; // 第二个有效文件首次请求模拟服务故障。
  const sentIdList: string[] = []; // 记录写入次数和 ID，验证只重试失败项。
  const createdList: DocItem[] = []; // 收集实际成功回调，避免把失败提示误当成创建成功。
  const savedMap = new Map<string, DocItem>(); // 模拟固定 ID 的服务端幂等响应。
  let openedId = ''; // 单文件导入后的实际导航目标。
  const originalFetch = window.fetch; // 夹具结束后恢复请求实现。
  window.fetch = async (_url, init) => {
    if (!init?.body) {
      return Response.json({ docs: directoryAvailable ? [folder] : [] }); // 元数据预检不返回正文。
    }
    const payload = JSON.parse(String(init.body)); // 请求由生产队列生成，记录完整创建参数。
    sentIdList.push(payload.id);
    if (payload.title === '纯文本' && failTextOnce) {
      failTextOnce = false;
      return Response.json({ error: '模拟服务断开' }, { status: 500 }); // 部分失败后应继续保留成功项。
    }
    const doc = savedMap.get(payload.id) ?? { ...folder, ...payload, isFolder: false }; // 同一 ID 再请求仅返回旧结果。
    savedMap.set(payload.id, doc);
    return Response.json({ doc }, { status: 201 });
  };
  const controller = useDocumentImport({
    getDefaultParentId: () => folder.id, // 松开时固定默认位置。
    isBlocked: () => writesBlocked, // 与产品相同的互斥注入，避免恢复期间发起新写入。
    onCreated: (doc) => { createdList.push(doc); }, // 成功才追加结果。
    onOpen: (id) => { openedId = id; }, // 使用回调核对单文件自动打开。
  });
  const root = document.createElement('div'); // 独立挂载点，不包含真实工作区。
  const focusButton = document.createElement('button'); // 导入前的焦点位置，关闭后应恢复。
  focusButton.textContent = '原操作';
  document.body.append(focusButton, root);
  const app = createApp({ render: () => h('div', [h(DocumentImport, { state: controller, documentList: [folder] }), h(DocumentDropZone, { state: controller })]) }); // 实际手动确认与云文档区域共用一个控制器。
  app.mount(root);
  const zone = root.querySelector('[data-document-drop]')!; // 仅该真实区域绑定拖入事件，工作区外不再注册全局监听。
  try {
    verify(!validateImportFile({ name: '边界.MD', size: 100 * 1024 * 1024 }), '大文件或大写扩展名不应被拒绝');
    verify(Boolean(validateImportFile({ name: '空.txt', size: 0 })), '空文件未拒绝');
    let encodingRejected = false; // 非法 UTF-8 必须失败而非乱码创建。
    try {
      convertImportFile('编码.txt', new Uint8Array([255]).buffer);
    } catch {
      encodingRejected = true;
    }
    verify(encodingRejected, '非法 UTF-8 未拒绝');
    const markdown = new File(['# 测试标题\n\n## 小节\n**粗体**\n![图](./图.png)'], '大写.MARKDOWN');
    const plain = new File(['<script>你好</script>\n第二行'], '纯文本.txt'); // HTML 必须按文本显示。
    const invalid = new File(['invalid'], '不支持.pdf'); // 混合导入应保留独立失败原因。
    const plainResult = convertImportFile(plain.name, await plain.arrayBuffer());
    verify(plainResult.content.includes('&lt;script&gt;') && plainResult.content.includes('<br>'), 'TXT 被当成 HTML 或换行丢失');
    const mdResult = convertImportFile(markdown.name, await markdown.arrayBuffer());
    verify(mdResult.title === '测试标题' && mdResult.content.includes('<strong>') && Boolean(mdResult.warning), 'Markdown 格式、标题或图片提示丢失');
    focusButton.focus();
    root.dispatchEvent(drag([markdown], 'drop')); // 云文档区域以外不能触发上传或确认。
    verify(!controller.importVisible.value && !controller.uploadVisible.value, '区域外仍触发全局导入'); // 验证旧全局监听已删除。
    zone.dispatchEvent(drag([markdown], 'dragenter')); // 文件只在云文档区域出现提示。
    zone.dispatchEvent(drag([markdown], 'dragenter')); // 进入子元素不应闪烁。
    zone.dispatchEvent(drag([markdown], 'dragleave')); // 区域事件由真实组件接收。
    verify(controller.dropVisible.value, '经过子元素时提示消失');
    zone.dispatchEvent(drag([markdown], 'dragleave')); // 离开最后一层时隐藏。
    verify(!controller.dropVisible.value, '拖出后提示残留');
    const enter = drag([markdown], 'dragover');
    zone.dispatchEvent(enter); // 只在云文档区域阻止浏览器文件导航。
    verify(enter.defaultPrevented, '浏览器默认文件导航未被阻止');
    controller.openFiles([markdown]); // 手动选择文件仍走既有确认，不混用自动拖入上传。
    await nextTick();
    await nextTick(); // 等待原生 dialog.showModal 完成焦点迁移。
    const dialog = root.querySelector('dialog')!; // 真实原生模态弹窗。
    verify(dialog.open && dialog.contains(document.activeElement), '首次打开未获得模态焦点');
    verify(controller.selectedParentId.value === folder.id && sentIdList.length === 0, '确认前已写入或默认目录错误');
    const cancelButton = Array.from(dialog.querySelectorAll('button')).find((button) => button.textContent?.trim() === '取消'); // 实际点击公共按钮，不能只调用控制器绕过属性透传。
    verify(Boolean(cancelButton), '取消按钮未显示');
    cancelButton!.click();
    await nextTick();
    verify(!dialog.open && document.activeElement === focusButton && !sentIdList.length, '取消未恢复焦点或发生写入');
    controller.openFiles([markdown, plain, invalid]); // 继续覆盖原有手动导入的部分失败与重试。
    await controller.submit();
    verify(createdList.length === 1 && controller.itemList.value[1]?.status === 'error'
      && controller.itemList.value[2]?.status === 'invalid', '混合文件或部分失败状态错误');
    const failedId = controller.itemList.value[1]!.id; // 首次失败项重试必须保持同一 ID。
    await controller.submit();
    verify(createdList.length === 2 && sentIdList.length === 3 && sentIdList[2] === failedId, '重试重复创建成功项或修改了 ID');
    verify(createdList.every((doc) => doc.parentId === folder.id), '创建位置偏离确认目录');
    verify(!openedId, '多文件导入不应自动离开结果列表');
    controller.close();
    controller.openFiles([markdown]);
    directoryAvailable = false; // 确认之后目录失效，预检必须阻止整批。
    await controller.submit();
    verify(Boolean(controller.errorMessage.value) && sentIdList.length === 3, '目录失效仍写入');
    controller.setSelectedParentId(''); // 用户重新选择根目录后才能继续。
    await controller.submit();
    verify(Boolean(openedId) && createdList[createdList.length - 1]?.parentId === null, '单文件打开或根目录选择失败');
    controller.close();
    directoryAvailable = true;
    const unreadableFile = new File(['内容'], '读取失败.txt'); // 模拟系统拒绝读取，不能产生空文档。
    Object.defineProperty(unreadableFile, 'arrayBuffer', { value: () => Promise.reject(new Error('读取权限被拒绝')) });
    const sentBeforeRead = sentIdList.length; // 读取失败前记录写入次数，核对未发送错误正文。
    controller.openFiles([unreadableFile]);
    await controller.submit();
    verify(controller.itemList.value[0]?.status === 'error' && sentIdList.length === sentBeforeRead, '读取失败仍提交或未保留重试状态');
    controller.close();
    writesBlocked = true; // 工作区恢复期间即便用户拖入，也不允许创建新队列。
    controller.openFiles([plain]);
    verify(!controller.importVisible.value && sentIdList.length === sentBeforeRead, '恢复期间仍允许导入');
    writesBlocked = false;
    controller.openFiles(Array.from({ length: 51 }, () => plain)); // 不读文件即拒绝超出数量上限。
    await nextTick(); // 按钮禁用状态必须真正落到原生元素。
    const submitButton = Array.from(dialog.querySelectorAll('button')).find((button) => button.textContent?.trim() === '导入');
    verify(Boolean(submitButton?.disabled), '无可导入文件时公共按钮未透传禁用属性');
    verify(controller.pendingCount.value === 0 && controller.itemList.value.every((item) => item.status === 'invalid'), '数量超限未拒绝');
    controller.close();
    const largeFile = new File(['占位'], '大.md'); // 伪造超大 size 元数据，验证已取消单文件及整批体积限制。
    Object.defineProperty(largeFile, 'size', { value: 50 * 1024 * 1024 });
    controller.openFiles([largeFile, largeFile, largeFile, largeFile, plain]);
    verify(controller.pendingCount.value === 5, '取消大小限制后大文件批次应全部允许导入');
    controller.close();
    const internalDrag = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() });
    root.dispatchEvent(internalDrag);
    verify(!internalDrag.defaultPrevented, '应用内拖动被全局导入拦截');
    const imageDrag = drag([new File(['image'], '图.png', { type: 'image/png' })], 'drop');
    zone.dispatchEvent(imageDrag); // 云文档编辑器内的纯图片仍交还原有插入流程。
    verify(!imageDrag.defaultPrevented && !controller.importVisible.value, '纯图片拖入被导入入口接管');
    document.documentElement.dataset.theme = 'dark'; // 切换主题，确认原生 dialog 使用共享颜色。
    controller.openFiles([plain]);
    await nextTick();
    await nextTick();
    verify(dialog.getBoundingClientRect().width <= window.innerWidth && dialog.scrollHeight >= dialog.clientHeight, '弹窗超出窗口宽度');
    verify(getComputedStyle(dialog).backgroundColor === 'rgb(35, 38, 45)', '暗色主题未应用到导入弹窗');
    controller.close();
  } finally {
    controller.dispose(); // 卸载后全局拖拽应恢复默认行为。
    const afterDispose = drag([new File(['a'], 'a.md')], 'drop');
    root.dispatchEvent(afterDispose);
    verify(!afterDispose.defaultPrevented, '卸载后仍存在文件监听');
    app.unmount(); // 释放 Vue watch 和模态资源。
    root.remove();
    focusButton.remove();
    window.fetch = originalFetch; // 不污染后续浏览器夹具。
  }
}

/** condition 为异步队列的可观察条件；两秒内满足则返回，否则抛错，避免假定固定网络耗时。 */
async function waitForUpload(condition: () => boolean): Promise<void> {
  const deadline = performance.now() + 2000; // 当前状态等待上限，单位单调毫秒。
  while (!condition()) { // 只观察生产队列状态，不直接修改它。
    if (performance.now() > deadline) { // 异常必须使夹具失败。
      throw new Error('等待上传队列状态超时'); // 保留明确诊断。
    }
    await new Promise((resolve) => setTimeout(resolve, 10)); // resolve 为短暂让出事件循环后的继续回调。
  }
  await nextTick(); // 等真实上传面板完成对应 DOM 更新。
}

/** 无参数；用可控原生 XHR 子类验证实际公共上传接口、暂停及幂等继续，不访问真实网络或资料库。 */
async function runScopedUploadChecks(): Promise<void> {
  const NativeXHR = window.XMLHttpRequest; // 夹具结束后恢复浏览器构造器。
  const nativeFetch = window.fetch; // 元数据预检也限定在本夹具内。
  const sent: UploadRequest[] = []; // 当前真实 API 创建的可控请求对象。
  const committed = new Map<string, DocItem>(); // 模拟服务端已提交但响应可能丢失的幂等记录。
  const created: DocItem[] = []; // 工作区实际收到的成功通知。
  let openedId = ''; // 自动拖入完成不应抢占页面，只有用户点击才打开。

  /** 只替换传输边界，保留公共 request、JSON 响应解析及真实队列逻辑。 */
  class UploadRequest extends NativeXHR {
    payload: ImportNodeReqParams | null = null; // 该请求实际提交的固定编号和正文。
    /** _method/_url 为生产 API 的方法和地址，其余参数为原生可选值；夹具不连接真实网络。 */
    override open(_method: string, _url: string | URL, _async = true, _username?: string | null, _password?: string | null): void {
      // 传输由测试显式完成，不调用原生网络打开方法。
    }
    /** _name/_value 为公共层设置的头；夹具无实际网络，因此不向原生未打开请求写头。 */
    override setRequestHeader(_name: string, _value: string): void {
      // 保留生产调用顺序，只隔离网络副作用。
    }
    /** 无参数；返回与真实导入接口相同的 JSON 响应类型。 */
    override getAllResponseHeaders(): string {
      return 'Content-Type: application/json\r\n'; // 仍经过公共 Response 构造和 readJson 解析。
    }
    /** body 为生产 API 提交的 JSON；保存请求并报告一半真实传输边界进度，等待测试完成或取消。 */
    override send(body?: Document | XMLHttpRequestBodyInit | null): void {
      const payload = JSON.parse(String(body)) as ImportNodeReqParams; // 测试只接受生产接口的 JSON 请求体。
      this.payload = payload; // 保留提交编号用于后续幂等断言。
      sent.push(this); // 记录真实队列发出的请求次数。
      if (!committed.has(payload.id)) { // 模拟服务端已经写入、回执尚未返回。
        committed.set(payload.id, { ...payload, icon: '', pinned: false, isFolder: false, createdAt: 1, updatedAt: 1 }); // 同编号永不创建第二份文档。
      }
      this.upload.dispatchEvent(new ProgressEvent('progress', { lengthComputable: true, loaded: 50, total: 100 })); // 公共层必须把上传比例送到真实面板。
    }
    /** 无参数；模拟用户取消当前网络请求，已提交的服务端记录仍保留。 */
    override abort(): void {
      this.dispatchEvent(new Event('abort')); // 触发公共层的 AbortError，禁止按业务错误处理。
    }
    /** 无参数；交付真实契约的成功响应，测试不直接更改队列或组件状态。 */
    finish(): void {
      if (!this.payload) { // 不允许完成尚未提交的请求。
        throw new Error('测试请求缺少提交数据'); // 夹具故障也应明确失败。
      }
      Object.defineProperty(this, 'status', { value: 201, configurable: true }); // 服务端成功状态。
      Object.defineProperty(this, 'responseText', { value: JSON.stringify({ doc: committed.get(this.payload.id) }), configurable: true }); // 返回同编号已提交的文档。
      this.dispatchEvent(new Event('load')); // 由生产公共层解析后更新队列。
    }
  }

  window.XMLHttpRequest = UploadRequest; // 所有上传请求只进入当前可控传输边界。
  window.fetch = async () => Response.json({ docs: [] }); // 无参数元数据桩，只返回当前隔离根目录。
  const state = useDocumentImport({ // 使用生产 Hook，不复制上传状态机。
    getDefaultParentId: () => null, // 无参数，固定根目录，避免关联真实资料。
    isBlocked: () => false, // 无参数，当前夹具没有备份或恢复操作。
    onCreated: (doc) => created.push(doc), // doc 为服务端成功响应，记录实际合并次数。
    onOpen: (id) => { openedId = id; }, // id 为单文件手动导入的自动导航，拖入不得调用。
  });
  const root = document.createElement('div'); // 本夹具独占挂载节点。
  document.body.append(root); // 不复用其它测试节点。
  const app = createApp({ render: () => h('div', [h(DocumentDropZone, { state }), h(DocumentUploadPanel, { state, onOpenDocument: (id: string) => { openedId = id; } })]) }); // id 为用户从完成列表主动打开的编号。
  app.mount(root); // 渲染真实接收区域和上传面板。
  const zone = root.querySelector('[data-document-drop]')!; // 只向该区域发送文件拖放。
  const first = new File(['# 区域上传\n内容!'], 'SKILL.md'); // 偶数字节的 UTF-8 样本，能准确核对一半上传比例。
  const second = new File(['另一个文档'], '第二份.txt'); // 第二项用于证明暂停后不继续提交。
  try { // 所有资源成败均由 finally 恢复。
    root.dispatchEvent(drag([first], 'drop')); // 模拟在其它模块或空白处松开。
    verify(!state.uploadVisible.value && sent.length === 0, '区域外拖入仍发起上传'); // 旧全局入口必须消失。
    zone.dispatchEvent(drag([first], 'dragenter')); // 进入真实云文档接收区。
    await nextTick(); // 等遮罩实际渲染。
    verify(root.textContent?.includes('上传到 云盘') === true, '缺少参考图上传目标'); // 核对可见提示。
    zone.dispatchEvent(drag([first, second], 'drop')); // 松开直接自动上传，不打开原导入确认。
    await waitForUpload(() => sent.length === 1); // 当前项开始后才能测试暂停。
    verify(!state.importVisible.value && state.uploadVisible.value && root.textContent?.includes('50%') === true, '自动上传或真实比例进度错误'); // 验证真实面板消费进度。
    state.closeUploadPanel(); // 上传进行中关闭列表不能取消任务或丢失文件。
    verify(!state.uploadVisible.value && state.importLoading.value && state.itemList.value.length === 2, '关闭面板丢失在途队列'); // 区分隐藏面板和取消上传。
    zone.dispatchEvent(drag([first], 'drop')); // 再次拖入找回旧上传列表，而不是覆盖在途批次。
    verify(state.uploadVisible.value && sent.length === 1 && !state.errorMessage.value, '重新打开当前列表误建任务或污染成功状态'); // 不把操作提醒当作批次失败。
    const id = sent[0].payload!.id; // 当前已经提交但尚无响应的幂等编号。
    state.pauseUploads(); // 通过生产动作取消当前请求。
    await waitForUpload(() => !state.importLoading.value); // 等取消清理完成，禁止并行继续。
    verify(state.uploadPaused.value && sent.length === 1 && state.itemList.value[0].status === 'ready', '暂停仍提交下一项或误标失败'); // 暂停不能推进第二份文档。
    state.resumeUploads(); // 恢复同一批次。
    await waitForUpload(() => sent.length === 2); // 第一项必须用原编号重新提交。
    verify(sent[1].payload?.id === id, '继续时修改编号导致重复创建'); // 回执丢失场景依靠相同 ID 保护。
    sent[1].finish(); // 返回第一份已提交文档。
    await waitForUpload(() => sent.length === 3); // 队列随后才处理第二份。
    sent[2].finish(); // 返回第二份成功结果。
    await waitForUpload(() => state.completedCount.value === 2 && !state.importLoading.value); // 只有真实响应都成功才完成。
    verify(committed.size === 2 && created.length === 2 && !openedId, '重复创建、重复合并或上传完成抢占页面'); // 自动上传应留在列表。
    verify(root.textContent?.includes('全部上传成功') === true && root.textContent.includes('已上传 2 个任务'), '成功汇总没有显示真实任务结果'); // 核对截图中的完成态。
    (root.querySelector('.document-upload-open') as HTMLButtonElement).click(); // 实际点击完成项的打开按钮。
    verify(openedId === id, '完成列表不能打开真实文档'); // 必须使用服务端编号。
    state.closeUploadPanel(); // 完成后关闭可以释放原始文件引用。
    verify(state.itemList.value.length === 0 && !state.uploadVisible.value, '关闭完成面板未释放文件引用'); // 防止隐藏状态残留旧批次。
  } finally {
    state.dispose(); // 中止可能仍在途的本夹具请求。
    app.unmount(); // 移除区域监听及面板。
    root.remove(); // 清理当前挂载节点。
    window.XMLHttpRequest = NativeXHR; // 恢复原生网络构造器。
    window.fetch = nativeFetch; // 恢复其它测试的请求边界。
  }
}

void runImportChecks().then(runScopedUploadChecks).then(() => {
  document.body.dataset.result = 'passed'; // 只有全部异步断言完成后才报告成功。
}).catch((error: unknown) => {
  document.body.dataset.result = 'failed';
  document.body.textContent = error instanceof Error ? error.message : String(error); // 作为纯文本输出诊断。
});
