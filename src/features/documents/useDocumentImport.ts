/** 管理全局文件拖入、确认和串行导入；组件显式启动和释放监听。 */
import { computed, ref } from 'vue'; // 响应式状态归属当前工作区实例。
import { submitImportNode } from './api'; // 单文件和文件夹共享导入接口。
import { createFolderImport } from './folderImport'; // 目录层级和相对资源仅在明确选择文件夹时启用。
import { fetchDocumentsApi } from '../../api/documentApi'; // 提交前刷新结构用于复核目标目录。
import type { DocumentImportItem, DocumentImportOptions } from './types'; // Hook 状态与注入回调集中定义。
import { convertImportFile, validateImportFile, IMPORT_FILE_COUNT, IMPORT_TOTAL_BYTES } from './importFiles'; // 共享边界及转换规则。
import { showMessage } from '../../utils/ui/message'; // 未打开导入窗口时也能显示操作被阻止的原因。

/** options 读取工作区最新状态并接收成功结果；返回只读视图及显式操作。 */
export function useDocumentImport(options: DocumentImportOptions) {
  const itemList = ref<DocumentImportItem[]>([]); // 单批文件和结果列表，关闭后释放文件引用。
  const importVisible = ref(false); // 是否展示确认及结果弹窗。
  const dropVisible = ref(false); // 外部文件进入窗口时展示，不接收指针事件。
  const importLoading = ref(false); // 串行读取与写入期间禁止重复确认和关闭。
  const selectedParentId = ref<string | null>(null); // 松开时确定默认位置，用户可修改。
  const errorMessage = ref(''); // 批次或目录级错误，区别于单文件失败原因。
  let enterDepth = 0; // 嵌套 dragenter/dragleave 深度，防止经过子元素时闪烁。
  let disposed = false; // 卸载后不把旧响应写回工作区。
  let folderImport: ReturnType<typeof createFolderImport> | null = null; // 仅在文件夹批次内持有目录与图片重试缓存。
  const completedCount = computed(() => itemList.value.filter((item) => item.status === 'success').length); // 实际成功数。
  const processedCount = computed(() => itemList.value.filter((item) => ['success', 'error', 'invalid'].includes(item.status)).length); // 实际已处理数。
  const pendingCount = computed(() => itemList.value.filter((item) => ['ready', 'error'].includes(item.status)).length); // 可提交和重试数。

  /** 无参清理拖拽提示，供取消、拖出、松开及卸载共用。 */
  function resetDrag(): void {
    enterDepth = 0;
    dropVisible.value = false;
  }

  /** fileList 来自文件选择或拖入，folder 为真时保留目录结构；打开确认界面，无返回值，确认前不写入。 */
  function openFiles(fileList: File[], folder = false): void {
    if (importLoading.value || importVisible.value || options.isBlocked()) {
      errorMessage.value = '请先完成当前导入、关闭导入窗口或等待数据操作结束'; // 不替换已有队列，也不遗失待重试文件。
      showMessage(errorMessage.value, 'error'); // 工作区加载或备份期间没有导入弹窗，使用公共提示反馈。
      return;
    }
    selectedParentId.value = options.getDefaultParentId(); // 导入位置不会随异步读取期间的页面切换漂移。
    /** file 为选择器提供的原始文件，返回是否作为文档展示，文件夹中忽略其他格式。 */
    const documentList = fileList.filter((file) => {
      return !folder || /\.(md|markdown|txt)$/i.test(file.name); // 普通拖入仍列出不支持的文件。
    });
    if (folder && !documentList.length) { // 目录中无可用文档时不建立空队列。
      showMessage('文件夹中没有 Markdown 或 TXT 文档', 'error'); // 不上传孤立图片。
      return; // 保留原资料库。
    }
    let totalBytes = 0; // 本次选择的文档和支持的图片总字节数。
    for (const file of fileList) { // file 是原选择中的单个文件。
      if (!folder || /\.(md|markdown|txt|png|jpe?g|gif|bmp|webp)$/i.test(file.name)) { // 无关二进制文件不计入。
        totalBytes += file.size; // 使用文件元数据，确认前不读取内容。
      }
    }
    const batchError = documentList.length > IMPORT_FILE_COUNT ? '每批最多 50 个文件，请分批导入' // 限制可提交文档数量。
      : totalBytes > IMPORT_TOTAL_BYTES ? '每批合计不能超过 20 MiB，请分批导入' : ''; // 整批体积包含位图资源。
    folderImport = folder && !batchError ? createFolderImport(fileList, options.onCreated) : null; // 普通导入不解析相邻资源。
    errorMessage.value = batchError; // 整批超限不读取文件内容。
    /** file 为待导入文档，返回带固定编号、校验状态与提示的列表项，不读取文件内容。 */
    itemList.value = documentList.map((file) => { // 只列出文档，不把图片误建成独立文档。
      const message = batchError || validateImportFile(file); // 每项独立保留拒绝原因。
      return { id: `import_${crypto.randomUUID()}`, file, status: message ? 'invalid' : 'ready', message }; // 生成稳定重试编号并保留原文件和校验结果。
    });
    importVisible.value = true; // 只展示确认，用户点击导入前不读取或写库。
  }

  /** parentId 为选择器提交值，空字符串表示根目录；处理中固定本批次目标。 */
  function setSelectedParentId(parentId: string): void {
    if (!importLoading.value) {
      selectedParentId.value = parentId || null;
      errorMessage.value = ''; // 更换目录后清除旧目录级错误。
    }
  }

  /** 无参关闭弹窗；写入中禁止丢弃正在处理的请求或结果。 */
  function close(): void {
    if (importLoading.value) {
      return;
    }
    importVisible.value = false;
    folderImport?.dispose(); // 弹窗关闭后释放文件夹中的图片索引。
    folderImport = null; // 下一批次不得复用原路径。
    itemList.value = []; // 主动释放 File 引用及转换结果。
    errorMessage.value = '';
  }

  /** 无参串行处理 ready/error 项，已成功项永不重新提交；目录错误停止整批等待重新选择。 */
  async function submit(): Promise<void> {
    if (importLoading.value || !pendingCount.value || options.isBlocked()) {
      return; // 防双击及整库恢复期间写入。
    }
    importLoading.value = true; // 在首次 await 前置锁，阻止重复提交及同时恢复备份。
    errorMessage.value = '';
    const parentId = selectedParentId.value; // 本轮重试固定目标，成功项保持原目录。
    try {
      const nodeList = await fetchDocumentsApi({ metaOnly: true }); // 请求最新目录，不用缓存正文覆盖当前输入。
      if (parentId !== null && !nodeList.some((node) => node.id === parentId && node.isFolder && !node.deletedAt)) {
        throw new Error('目标目录已失效，请重新选择目录');
      }
      for (const item of itemList.value) {
        if (disposed || options.isBlocked()) {
          break; // 卸载或数据恢复时停止发起后续请求。
        }
        if (item.status !== 'ready' && item.status !== 'error') {
          continue; // 跳过成功、无效及已在处理的项目。
        }
        item.status = 'importing';
        item.message = '';
        try {
          const converted = folderImport // 仅明确选择目录时读取相对路径图片。
            ? await folderImport.convert(item.file) // 重新关联图片后复用单文件转换。
            : convertImportFile(item.file.name, await item.file.arrayBuffer()); // 普通文件不读取相邻资源。
          const destination = folderImport ? await folderImport.getParentId(item.file, parentId) : parentId; // 仅转换成功后建立所需目录。
          if (disposed || options.isBlocked()) {
            item.status = 'error';
            item.message = '导入已暂停，请重试';
            break;
          }
          const created = await submitImportNode({ // 保留原有单条提交和幂等重试。
            id: item.id, // 本批次固定编号。
            title: converted.title, // 按首行标题或文件名命名。
            content: converted.content, // 已过滤的 HTML 正文。
            parentId: destination, // 相对目录最终位置或用户指定的直接目标。
          });
          item.created = created; // 记录服务端实际创建结果。
          item.status = 'success';
          item.message = converted.warning;
          if (!disposed) {
            options.onCreated(created); // 仅合并新文档，当前文档及其草稿不受影响。
          }
        } catch (error) {
          item.status = 'error';
          item.message = error instanceof Error ? error.message : '读取文件失败，请重试'; // 不吞掉文件读取或 HTTP 错误。
        }
      }
      if (!disposed && itemList.value.length === 1 && itemList.value[0]?.created) {
        options.onOpen(itemList.value[0].created.id); // 通过现有切换入口冲刷前一文档的保存队列。
      }
    } catch (error) {
      errorMessage.value = error instanceof Error ? error.message : '无法检查目标目录，请重试';
    } finally {
      importLoading.value = false; // 成功、部分失败或目录失败都恢复可操作状态。
    }
  }

  /** event 为窗口拖拽事件；只认外部 Files，纯图片交还编辑器现有行为。 */
  function isDocumentDrag(event: DragEvent): boolean {
    const transfer = event.dataTransfer; // 受保护模式下只能读取类型，不能提前读取内容。
    if (!transfer || !Array.from(transfer.types).includes('Files')) {
      return false; // 应用内目录、文本及块移动没有外部文件，不拦截。
    }
    const fileItemList = Array.from(transfer.items).filter((item) => item.kind === 'file');
    return !fileItemList.length || !fileItemList.every((item) => item.type.startsWith('image/')); // 混合文件仍进入逐项确认。
  }

  /** event 为外部拖入事件；阻止浏览器导航，并在捕获阶段避开编辑器默认文件插入。 */
  function handleDragEnter(event: DragEvent): void {
    if (isDocumentDrag(event)) {
      event.preventDefault();
      enterDepth++;
      dropVisible.value = true;
    }
  }

  /** event 为拖动事件；允许当前页面接收文件，但不修改应用内拖拽语义。 */
  function handleDragOver(event: DragEvent): void {
    if (isDocumentDrag(event)) {
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = 'copy'; // 导入复制内容，不移动系统文件。
      }
    }
  }

  /** event 为拖出事件，只有整条嵌套进入路径结束时才隐藏提示。 */
  function handleDragLeave(event: DragEvent): void {
    if (isDocumentDrag(event)) {
      enterDepth = Math.max(0, enterDepth - 1); // 某些系统只发送一次离开，避免深度为负。
      if (!enterDepth || (!event.relatedTarget && event.target === document.documentElement)) {
        resetDrag();
      }
    }
  }

  /** event 为松开事件；同步获取 File，避免事件结束后受保护的数据失效。 */
  function handleDrop(event: DragEvent): void {
    resetDrag();
    if (!isDocumentDrag(event)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation(); // 文档文件不落入当前正文或目录内部拖放处理器。
    openFiles(Array.from(event.dataTransfer?.files ?? []));
  }

  /** event 为键盘事件，Esc 取消全局拖拽提示；确认弹窗由组件管理关闭。 */
  function handleKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      resetDrag();
    }
  }

  /** 无参注册捕获阶段监听；由组件 onMounted 调用一次。 */
  function start(): void {
    window.addEventListener('dragenter', handleDragEnter, true);
    window.addEventListener('dragover', handleDragOver, true);
    window.addEventListener('dragleave', handleDragLeave, true);
    window.addEventListener('drop', handleDrop, true);
    window.addEventListener('dragend', resetDrag, true);
    window.addEventListener('blur', resetDrag);
    window.addEventListener('keydown', handleKeyDown, true);
  }

  /** 无参释放当前实例的监听及文件引用；旧在途响应不会再更新工作区。 */
  function dispose(): void {
    disposed = true;
    window.removeEventListener('dragenter', handleDragEnter, true);
    window.removeEventListener('dragover', handleDragOver, true);
    window.removeEventListener('dragleave', handleDragLeave, true);
    window.removeEventListener('drop', handleDrop, true);
    window.removeEventListener('dragend', resetDrag, true);
    window.removeEventListener('blur', resetDrag);
    window.removeEventListener('keydown', handleKeyDown, true);
    folderImport?.dispose(); // 卸载时取消尚未结束的图片上传。
    folderImport = null; // 丢弃本次路径缓存。
    resetDrag();
    itemList.value = [];
  }

  return { itemList, importVisible, dropVisible, importLoading, selectedParentId, errorMessage,
    completedCount, processedCount, pendingCount, openFiles, setSelectedParentId, close, submit, start, dispose };
}
