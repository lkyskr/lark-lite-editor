/** 管理全局文件拖入、确认和串行导入；组件显式启动和释放监听。 */
import { computed, ref } from 'vue'; // 响应式状态归属当前工作区实例。
import { request, readJson } from '../../api/client'; // 复用统一传输及错误提示解析。
import { fetchDocumentsApi } from '../../api/documentApi'; // 提交前刷新结构用于复核目标目录。
import type { DocItem } from '../../types/document'; // 成功响应的完整文档契约。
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
  const completedCount = computed(() => itemList.value.filter((item) => item.status === 'success').length); // 实际成功数。
  const processedCount = computed(() => itemList.value.filter((item) => ['success', 'error', 'invalid'].includes(item.status)).length); // 实际已处理数。
  const pendingCount = computed(() => itemList.value.filter((item) => ['ready', 'error'].includes(item.status)).length); // 可提交和重试数。

  /** 无参清理拖拽提示，供取消、拖出、松开及卸载共用。 */
  function resetDrag(): void {
    enterDepth = 0;
    dropVisible.value = false;
  }

  /** files 为外部文件列表；目录项无法由扩展名识别，统一在条目中拒绝。 */
  function openFiles(files: File[]): void {
    if (importLoading.value || importVisible.value || options.isBlocked()) {
      errorMessage.value = '请先完成当前导入、关闭导入窗口或等待数据操作结束'; // 不替换已有队列，也不遗失待重试文件。
      showMessage(errorMessage.value, 'error'); // 工作区加载或备份期间没有导入弹窗，使用公共提示反馈。
      return;
    }
    selectedParentId.value = options.getDefaultParentId(); // 导入位置不会随异步读取期间的页面切换漂移。
    const batchError = files.length > IMPORT_FILE_COUNT ? '每批最多 50 个文件，请分批导入'
      : files.reduce((total, file) => total + file.size, 0) > IMPORT_TOTAL_BYTES ? '每批合计不能超过 20 MiB，请分批导入' : '';
    errorMessage.value = batchError; // 整批超限不读取文件内容。
    itemList.value = files.map((file) => {
      const message = batchError || validateImportFile(file); // 每项独立保留拒绝原因。
      return { id: `import_${crypto.randomUUID()}`, file, status: message ? 'invalid' : 'ready', message };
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
          const converted = convertImportFile(item.file.name, await item.file.arrayBuffer()); // 严格 UTF-8 读取、转换并过滤格式。
          if (disposed || options.isBlocked()) {
            item.status = 'error';
            item.message = '导入已暂停，请重试';
            break;
          }
          const response = await request('/api/docs/import-file', {
            method: 'POST', // 单项固定 ID 在网络失败后的重试中保持不变。
            body: JSON.stringify({ id: item.id, title: converted.title, content: converted.content, parentId }),
          });
          if (response.status === 413) {
            throw new Error('转换后的文档过大，不能超过 20 MiB'); // 兼容全局请求解析器的非 JSON 错误页。
          }
          const result = await readJson<{ doc: DocItem }>(response, '导入失败，请重试'); // 错误停留在该条目，不重复弹窗。
          item.created = result.doc;
          item.status = 'success';
          item.message = converted.warning;
          if (!disposed) {
            options.onCreated(result.doc); // 仅合并新文档，当前文档及其草稿不受影响。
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
    resetDrag();
    itemList.value = [];
  }

  return { itemList, importVisible, dropVisible, importLoading, selectedParentId, errorMessage,
    completedCount, processedCount, pendingCount, openFiles, setSelectedParentId, close, submit, start, dispose };
}
