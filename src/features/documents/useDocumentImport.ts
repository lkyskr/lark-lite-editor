/** 云文档范围内的文件拖入、确认及串行上传；DOM 拖放事件由云文档区域组件绑定，不监听全局窗口。 */
import { computed, ref } from 'vue'; // 响应式状态归属当前工作区实例。
import { fetchDocumentsApi, submitImportNode } from '@/api/documentApi'; // 统一从 src/api/ 引入文档与导入接口。
import {
  collectDroppedFolderFiles, // 递归读取拖入文件夹的全部文件并绑定相对路径。
  type DroppedFileSystemEntry, // 浏览器拖拽文件系统条目接口。
} from './droppedFolder'; // 引入拖入目录递归收集工具。
import { createFolderImport } from './folderImport'; // 目录层级和相对资源仅在文件夹导入批次内启用。
import type { DocumentImportItem, DocumentImportOptions } from '@/types/document'; // 统一从 src/types/ 引入文档导入类型定义。
import { convertImportFile, validateImportFile, IMPORT_FILE_COUNT } from './importFiles'; // 共享边界及转换规则。
import { showMessage } from '@/utils/ui/message'; // 未打开导入窗口时也能显示操作被阻止的原因。

/** options 读取工作区最新状态并接收成功结果；返回只读视图及显式操作。 */
export function useDocumentImport(options: DocumentImportOptions) {
  const itemList = ref<DocumentImportItem[]>([]); // 单批文件和结果列表，关闭后释放文件引用。
  const importVisible = ref(false); // 是否展示确认及结果弹窗。
  const dropVisible = ref(false); // 文件进入云文档接收区时展示，视觉覆盖层不接收指针事件。
  const importLoading = ref(false); // 串行读取与写入期间禁止重复确认和关闭。
  const uploadVisible = ref(false); // 自动拖入上传的右下角任务面板，与手动导入确认分开显示。
  const uploadPaused = ref(false); // 用户暂停当前批次后保留文件和幂等编号，等待明确继续。
  const uploadSpeed = ref(0); // 当前文档请求体的真实发送速度，单位字节/秒，不用模拟计时进度。
  let automaticUpload = false; // 当前批次是否由云文档拖入自动开始，手动选择仍保留导入确认。
  let uploadController: AbortController | null = null; // 当前提交轮次的取消句柄，同时传入目录资源处理。
  const selectedParentId = ref<string | null>(null); // 松开时确定默认位置，用户可修改。
  const importMode = ref<'markdown' | 'plain'>('markdown'); // 导入解析模式：默认解析 Markdown，可选纯文本保留字面内容（DOC-06）。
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

  /** fileList 为源文件，folder 表示目录结构，automatic 为拖入自动上传，targetParentId 在松开时固定；手动选择仍先确认，不替换在途批次。 */
  function openFiles(fileList: File[], folder = false, automatic = false, targetParentId: string | null = options.getDefaultParentId()): void {
    if (importLoading.value || uploadPaused.value || importVisible.value || options.isBlocked()) {
      if (automaticUpload && itemList.value.length) { // 用户再次拖入时能找回被关闭的当前上传列表。
        uploadVisible.value = true; // 不替换尚未完成或暂停中的文件。
        showMessage('当前上传尚未结束，请先处理上传列表中的任务', 'info'); // 拒绝新批次只提示，不把当前队列误标为失败。
        return; // 不覆盖当前队列的服务端错误或进度信息。
      }
      errorMessage.value = '请先完成当前导入、关闭导入窗口或等待数据操作结束'; // 不替换已有队列，也不遗失待重试文件。
      showMessage(errorMessage.value, 'error'); // 工作区加载或备份期间没有导入弹窗，使用公共提示反馈。
      return;
    }
    selectedParentId.value = targetParentId; // 目录扫描期间切换页面也不会改变本批次目标。
    folderImport?.dispose(); // 新批次接受后释放上一批已完成的目录资源缓存。
    automaticUpload = automatic; // 固定本批次的交互方式，不受页面切换影响。
    uploadPaused.value = false; // 新批次没有遗留暂停状态。
    uploadSpeed.value = 0; // 不沿用上一轮请求速度。
    /** file 为选择器或拖入提供的原始文件，返回是否作为文档展示，文件夹中忽略其他格式。 */
    const documentList = fileList.filter((file) => {
      return !folder || /\.(md|markdown|txt)$/i.test(file.name); // 普通拖入仍列出不支持的文件。
    });
    if (folder && !documentList.length) { // 目录中无可用文档时不建立空队列。
      showMessage('文件夹中没有 Markdown 或 TXT 文档', 'error'); // 不上传孤立图片。
      return; // 保留原资料库。
    }
    const batchError = documentList.length > IMPORT_FILE_COUNT ? '每批最多 50 个文件，请分批导入' : ''; // 仅限制单批文件数量，已取消文件大小限制。
    folderImport = folder && !batchError ? createFolderImport(fileList, options.onCreated) : null; // 普通导入不解析相邻资源。
    errorMessage.value = batchError; // 整批超限时阻断读取。
    /** file 为待导入文档，返回带固定编号、校验状态与提示的列表项，不读取文件内容。 */
    itemList.value = documentList.map((file) => { // 只列出文档，不把图片误建成独立文档。
      const message = batchError || validateImportFile(file); // 每项独立保留拒绝原因。
      return { id: `import_${crypto.randomUUID()}`, file, status: message ? 'invalid' : 'ready', message, uploadedBytes: 0 }; // 固定编号支持暂停或错误重试，确认前进度为零。
    });
    importVisible.value = !automatic; // 只有手动选择使用既有确认弹窗。
    uploadVisible.value = automatic; // 拖入云文档后显示截图中的上传列表。
    if (automatic) { // 松开即开始，不再要求二次确认。
      void submit(); // 队列内部捕获异常并保留失败项。
    }
  }

  /** parentId 为选择器提交值，空字符串表示根目录；处理中固定本批次目标。 */
  function setSelectedParentId(parentId: string): void {
    if (!importLoading.value) {
      selectedParentId.value = parentId || null;
      errorMessage.value = ''; // 更换目录后清除旧目录级错误。
    }
  }

  /** mode 为导入解析方式（markdown 解析或 plain 纯文本）；导入进行中禁止切换（DOC-06）。 */
  function setImportMode(mode: 'markdown' | 'plain'): void {
    if (!importLoading.value) { // 仅在非导入中允许调整解析选项。
      importMode.value = mode; // 更新当前批次导入解析模式。
    }
  }

  /** 无参关闭弹窗；写入中禁止丢弃正在处理的请求或结果。 */
  function close(): void {
    if (importLoading.value || uploadPaused.value) { // 在途和暂停批次都不能被关闭操作丢弃。
      return;
    }
    importVisible.value = false;
    uploadVisible.value = false; // 完成或手动取消时同时关闭任务面板。
    folderImport?.dispose(); // 弹窗关闭后释放文件夹中的图片索引。
    folderImport = null; // 下一批次不得复用原路径。
    itemList.value = []; // 主动释放 File 引用及转换结果。
    errorMessage.value = '';
  }

  /** 无参数；关闭上传面板只隐藏在途列表，完成批次则释放文件引用；不会取消已经提交的文档。 */
  function closeUploadPanel(): void {
    uploadVisible.value = false; // 用户关闭列表后后台队列继续处理。
    if (!importLoading.value && !uploadPaused.value) { // 没有在途或暂停任务时可安全释放文件。
      close(); // 沿用已有批次清理方法。
    }
  }

  /** 无参数；暂停当前提交轮次并保留幂等编号，无法撤销服务端已经提交的内容。 */
  function pauseUploads(): void {
    if (!importLoading.value) { // 已结束或尚未开始的批次不能被置为永久暂停。
      return; // 保持完成态和备份互斥状态正确。
    }
    uploadPaused.value = true; // 先阻止队列继续发出后续请求。
    uploadSpeed.value = 0; // 暂停不能继续显示旧速度。
    uploadController?.abort(); // 中止当前文档或目录资源的在途请求。
  }

  /** 无参数；当前请求结束后继续本批次，已成功项跳过，当前文档使用相同编号重新提交。 */
  function resumeUploads(): void {
    if (importLoading.value) { // 等待被中止的轮次清理完成，避免两个提交循环并行。
      return; // 暂停状态保留，稍后可以继续。
    }
    uploadPaused.value = false; // 允许下一轮继续处理未完成文件。
    void submit(); // 复用已有重试入口，不重复创建成功文档。
  }

  /** 无参串行处理 ready/error 项，已成功项永不重新提交；目录错误停止整批等待重新选择。 */
  async function submit(): Promise<void> {
    if (importLoading.value || uploadPaused.value || !pendingCount.value || options.isBlocked()) { // 暂停时不允许间接重复提交。
      return; // 防双击及整库恢复期间写入。
    }
    importLoading.value = true; // 在首次 await 前置锁，阻止重复提交及同时恢复备份。
    errorMessage.value = '';
    const parentId = selectedParentId.value; // 本轮重试固定目标，成功项保持原目录。
    const controller = new AbortController(); // 本轮所有网络请求共用取消信号。
    uploadController = controller; // 暂停和卸载只取消当前轮次。
    try {
      const nodeList = await fetchDocumentsApi({ metaOnly: true }, controller.signal); // 同一暂停信号也覆盖目录预检，不用缓存正文覆盖当前输入。
      if (parentId !== null && !nodeList.some((node) => node.id === parentId && node.isFolder && !node.deletedAt)) {
        throw new Error('目标目录已失效，请重新选择目录');
      }
      for (const item of itemList.value) {
        if (disposed || controller.signal.aborted || options.isBlocked()) { // 暂停后不再发出下一项请求。
          break; // 卸载或数据恢复时停止发起后续请求。
        }
        if (item.status !== 'ready' && item.status !== 'error') {
          continue; // 跳过成功、无效及已在处理的项目。
        }
        item.status = 'importing';
        item.message = '';
        item.uploadedBytes = 0; // 当前 JSON 请求重新提交时从真实零进度开始。
        try {
          const plainTextOnly = importMode.value === 'plain'; // 读取用户选择的纯文本导入选项（DOC-06）。
          const converted = folderImport // 仅文件夹导入批次读取相对路径图片。
            ? await folderImport.convert(item.file, plainTextOnly, controller.signal) // 相对资源也遵守当前轮次的暂停信号。
            : convertImportFile(item.file.name, await item.file.arrayBuffer(), { plainTextOnly }); // 普通文件按选定模式转换。
          const destination = folderImport ? await folderImport.getParentId(item.file, parentId, controller.signal) : parentId; // 目录创建与文档使用同一个可取消轮次。
          if (disposed || controller.signal.aborted || options.isBlocked()) { // 本地读取完成后再次核对暂停和资料库互斥。
            item.status = 'ready'; // 保留原编号，继续时重新读取和提交。
            item.message = ''; // 用户暂停不展示为上传失败。
            break;
          }
          let previousLoaded = 0; // 本次请求上次观察到的实际发送字节数。
          let previousTime = performance.now(); // 使用单调毫秒时钟计算请求体发送速度。
          /** loaded/total 为浏览器实际上传请求体字节；只换算当前文件展示进度，不提前标记成功。 */
          const onUploadProgress = automaticUpload ? (loaded: number, total: number): void => {
            if (disposed || controller.signal.aborted) { // 不接受暂停或卸载后的旧事件。
              return; // 保留当前批次状态。
            }
            const now = performance.now(); // 当前上传事件的单调时间。
            item.uploadedBytes = total > 0 ? Math.min(item.file.size, Math.round(item.file.size * loaded / total)) : 0; // 按上传比例折算原文件等效字节。
            uploadSpeed.value = loaded < total && now > previousTime ? Math.round((loaded - previousLoaded) * 1000 / (now - previousTime)) : 0; // 请求体发完后等待响应时速度归零。
            previousLoaded = loaded; // 保存本轮真实发送基线。
            previousTime = now; // 保存下一轮测速时间。
          } : undefined; // 手动导入不需要进度时继续使用原 fetch 请求。
          const created = await submitImportNode({ // 保留原有单条提交和幂等重试。
            id: item.id, // 本批次固定编号。
            title: converted.title, // 按首行标题或文件名命名。
            content: converted.content, // 已过滤的 HTML 正文。
            parentId: destination, // 相对目录最终位置或用户指定的直接目标。
          }, controller.signal, onUploadProgress); // 真实上传进度经过公共 API 层，暂停中止当前请求。
          item.created = created; // 记录服务端实际创建结果。
          item.status = 'success';
          item.uploadedBytes = item.file.size; // 服务端确认成功后才保留完整完成进度。
          item.message = converted.warning;
          if (!disposed) {
            options.onCreated(created); // 仅合并新文档，当前文档及其草稿不受影响。
          }
        } catch (error) {
          if (controller.signal.aborted) { // 暂停或卸载导致的中止不是业务失败。
            item.status = 'ready'; // 相同编号在继续时安全重试。
            item.message = ''; // 不向用户显示取消异常。
            break; // 不继续下一项。
          }
          item.status = 'error';
          item.message = error instanceof Error ? error.message : '读取文件失败，请重试'; // 不吞掉文件读取或 HTTP 错误。
        }
      }
      if (!disposed && !automaticUpload && itemList.value.length === 1 && itemList.value[0]?.created) { // 拖入上传成功后留在列表，用户通过打开按钮主动导航。
        options.onOpen(itemList.value[0].created.id); // 通过现有切换入口冲刷前一文档的保存队列。
      }
    } catch (error) {
      if (!disposed && !controller.signal.aborted) { // 暂停或卸载导致的预检取消不是目录错误。
        errorMessage.value = error instanceof Error ? error.message : '无法检查目标目录，请重试'; // 只展示本轮仍有效的真实失败。
      }
    } finally {
      uploadController = null; // 当前轮次已经结束，不再持有取消句柄。
      uploadSpeed.value = 0; // 成功、暂停或失败后均清除旧实时速度。
      importLoading.value = false; // 成功、部分失败或目录失败都恢复可操作状态。
    }
  }

  /** event 必须由云文档区域绑定的 DOM 事件提供；只认外部 Files，纯图片交还编辑器原有行为。 */
  function isDocumentDrag(event: DragEvent): boolean {
    if (disposed || !(event.currentTarget instanceof Element) || !event.currentTarget.hasAttribute('data-document-drop')) { // 卸载后或未进入云文档区域的事件没有导入权限。
      return false; // 导航栏、其它模块及窗口空白处均不触发上传。
    }
    if (event.target instanceof Element && event.target.closest('[data-lan-drop]')) { // 消息附件由桌面文件引擎处理，不再同时导入云文档。
      return false; // 保留文档模块原来的其他拖入路径。
    }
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

  /** event 为松开事件；同步获取 File 与目录条目，避免事件结束后受保护的数据失效。 */
  function handleDrop(event: DragEvent): void {
    resetDrag();
    if (!isDocumentDrag(event)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation(); // 文档与文件夹不落入当前正文或目录内部拖放处理器。
    const transfer = event.dataTransfer; // 读取拖拽传输对象。
    const fallbackFiles = Array.from(transfer?.files ?? []); // 同步保存普通文件列表作为非目录拖入的默认数据。
    const targetParentId = options.getDefaultParentId(); // 松开时固定目标，递归目录扫描后不重新读取页面状态。
    const entryList: DroppedFileSystemEntry[] = []; // 同步收集支持 webkitGetAsEntry 的文件系统条目。
    if (transfer?.items) { // 仅在浏览器暴露 DataTransferItemList 时检测目录条目。
      for (const item of Array.from(transfer.items)) { // 遍历每一项拖入数据。
        const getter = (item as DataTransferItem & { webkitGetAsEntry?: () => DroppedFileSystemEntry | null }).webkitGetAsEntry; // 读取主流浏览器通用的目录探测接口。
        const entry = typeof getter === 'function' ? getter.call(item) : null; // 同步获取条目，异步后将失效。
        if (entry) { // 记录有效文件或目录条目。
          entryList.push(entry); // 加入待检测集合。
        }
      }
    }
    if (entryList.some((entry) => entry.isDirectory)) { // 存在至少一个目录时按文件夹导入模式递归收集文件。
      void collectDroppedFolderFiles(entryList)
        .then((collectedFiles) => { // 收集完成后在组件未卸载时进入文件夹导入确认弹窗。
          if (!disposed) { // 避免卸载后触发界面状态变更。
            openFiles(collectedFiles, true, true, targetParentId); // 保留目录及图片解析并立即开始上传。
          }
        })
        .catch((error) => { // 读取目录失败时通过统一提示反馈。
          if (!disposed) { // 仅在存活期间提示错误。
            showMessage(error instanceof Error ? error.message : '读取拖入的文件夹失败，请重试', 'error'); // 展示可读原因。
          }
        });
      return; // 交由异步目录遍历结果触发确认弹窗。
    }
    openFiles(fallbackFiles, false, true, targetParentId); // 松开后直接展示非模态上传列表，不弹导入确认。
  }

  /** 无参数；中止当前请求并释放文件引用，区域 DOM 监听由对应组件卸载，不再管理窗口监听。 */
  function dispose(): void {
    disposed = true;
    uploadController?.abort(); // 卸载时中止当前网络请求，不留下全局拖拽监听。
    folderImport?.dispose(); // 卸载时取消尚未结束的图片上传。
    folderImport = null; // 丢弃本次路径缓存。
    resetDrag();
    itemList.value = [];
  }

  return { itemList, importVisible, dropVisible, importLoading, selectedParentId, importMode, errorMessage,
    completedCount, processedCount, pendingCount, openFiles, setSelectedParentId, setImportMode, close, submit, dispose,
    uploadVisible, uploadPaused, uploadSpeed, pauseUploads, resumeUploads, closeUploadPanel, resetDrag, // 队列和区域组件的显式操作，不暴露窗口监听。
    handleDragEnter, handleDragOver, handleDragLeave, handleDrop }; // 仅由云文档接收区域绑定这些 DOM 事件。
}
