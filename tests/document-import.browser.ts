/** K15 浏览器夹具：真实 Vue 弹窗、全局拖拽和 File API，所有 HTTP 都在本页面隔离模拟。 */
import { createApp, h, nextTick } from 'vue'; // 渲染实际组件并等待响应式 DOM 更新。
import DocumentImport from '@/components/documents/modals/DocumentImport.vue'; // 不复制模板或导入控制逻辑。
import { useDocumentImport } from '@/features/documents/useDocumentImport'; // 覆盖生产队列及监听的完整生命周期。
import { convertImportFile, validateImportFile } from '@/features/documents/importFiles'; // 覆盖类型与空文件边界。
import { htmlToMarkdown } from '@/features/documents/editor/markdown'; // 从实际编辑器 HTML 导出，再经文件导入入口回读。
import type { DocItem } from '@/types/document'; // 模拟 API 返回的明确结构。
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
  const app = createApp({ render: () => h(DocumentImport, { state: controller, documentList: [folder] }) }); // 使用实际确认弹窗。
  app.mount(root);
  controller.start(); // 与工作区组件相同的显式启动入口。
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
    root.dispatchEvent(drag([markdown], 'dragenter')); // 外部文件进入页面。
    root.dispatchEvent(drag([markdown], 'dragenter')); // 进入子元素不应闪烁。
    root.dispatchEvent(drag([markdown], 'dragleave'));
    verify(controller.dropVisible.value, '经过子元素时提示消失');
    root.dispatchEvent(drag([markdown], 'dragleave'));
    verify(!controller.dropVisible.value, '拖出后提示残留');
    const enter = drag([markdown], 'dragover');
    root.dispatchEvent(enter);
    verify(enter.defaultPrevented, '浏览器默认文件导航未被阻止');
    root.dispatchEvent(drag([markdown], 'drop'));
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
    root.dispatchEvent(drag([markdown, plain, invalid], 'drop'));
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
    root.dispatchEvent(imageDrag);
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

void runImportChecks().then(() => {
  document.body.dataset.result = 'passed'; // 只有全部异步断言完成后才报告成功。
}).catch((error: unknown) => {
  document.body.dataset.result = 'failed';
  document.body.textContent = error instanceof Error ? error.message : String(error); // 作为纯文本输出诊断。
});
