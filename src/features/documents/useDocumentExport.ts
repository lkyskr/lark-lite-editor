/** K11-K14 文档导出与下载编排 Hook：统一管理顶部导出反馈、下载确认、PDF 预览与右下角下载任务面板。 */
import { computed, ref, shallowRef } from 'vue'; // 管理响应式界面状态与非代理文件系统句柄。
import type { DocItem } from '../../types/document'; // 文档节点模型。
import { exportDocumentToDocx } from './docxExport'; // 引入 K08 Word 导出器。

/** 清洗导出文件名中的跨平台非法字符，空值或保留名回退为 fallback。 */
export function sanitizeExportName(rawName: string, fallback: string): string {
  const cleaned = rawName
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_') // 替换各平台文件系统禁止的字符。
    .replace(/\.+$/g, '') // 去除 Windows 禁止的末尾句点。
    .trim(); // 去除首尾空白。
  if (!cleaned || cleaned === '.' || cleaned === '..') { // 拦截空名和路径跳转保留名。
    return fallback; // 回退到安全的默认名称。
  }
  return cleaned; // 返回清洗后的安全名称。
}

/** 当前文档支持导出的目标格式。 */
export type DocumentExportFormat = 'docx' | 'pdf' | 'markdown';

/** 等待用户在下载确认弹窗中确认的导出文件数据。 */
export interface PendingDownloadFile {
  format: DocumentExportFormat; // 导出格式标识。
  fileName: string; // 包含扩展名的完整文件名。
  blob: Blob; // 已生成的文件二进制对象。
  sizeBytes: number; // 文件总字节数。
  warningList: string[]; // 转换过程中收集到的格式降级提示。
}

/** 右下角下载任务面板中的单条任务记录。 */
export interface DownloadTaskItem {
  id: string; // 任务唯一编号。
  format: DocumentExportFormat; // 导出格式（用于渲染格式图标）。
  fileName: string; // 下载文件名。
  totalBytes: number; // 文件总大小（字节）。
  downloadedBytes: number; // 已写入字节数（浏览器降级下载时与总大小对齐或标注已发起）。
  status: 'downloading' | 'success' | 'initiated' | 'error'; // 任务状态：success 为明确落盘，initiated 为交由浏览器下载管理器。
  directoryLabel: string; // 目标目录显示名称。
  errorMessage: string; // 失败原因。
}

/** 浏览器 File System Access API 目录句柄的最小类型定义。 */
interface DirectoryPickerHandle {
  name: string; // 用户选中的本地目录名称。
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<{
    createWritable: () => Promise<{
      write: (data: Blob) => Promise<void>; // 写入文件二进制内容。
      close: () => Promise<void>; // 提交并关闭文件句柄。
    }>;
  }>;
}

/** Hook 注入依赖。 */
export interface DocumentExportOptions {
  loadCompleteDocument: (id: string) => Promise<DocItem>; // 按需加载完整文档正文。
  convertMarkdown: (html: string, title: string, warningSet: Set<string>) => string; // HTML 转 Markdown 转换器。
  triggerBrowserDownload: (blob: Blob, fileName: string) => void; // 浏览器默认下载管理器触发回调。
  pickDirectory?: () => Promise<DirectoryPickerHandle>; // 可选目录选择回调，便于跨环境与测试注入。
  onMessage?: (text: string, type?: 'success' | 'error' | 'info') => void; // 可选提示消息回调。
}

/** 将字节数 bytes 格式化为易读的文件大小文本（B / KB / MB）。 */
export function formatByteSize(bytes: number): string {
  if (bytes < 1024) { // 小于 1 KB 直接显示字节。
    return `${bytes} B`; // 字节单位。
  }
  if (bytes < 1024 * 1024) { // 小于 1 MB 显示 KB。
    return `${(bytes / 1024).toFixed(1)} KB`; // 千字节单位。
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`; // 兆字节单位。
}

/** 检测当前浏览器环境是否支持原生目录选择写入（File System Access API）。 */
function hasDirectoryPickerSupport(customPicker?: () => Promise<DirectoryPickerHandle>): boolean {
  if (customPicker) { // 注入自定义目录选择器时视为支持。
    return true; // 启用更换目录能力。
  }
  const host = globalThis as unknown as Record<string, unknown>; // 兼容无 window 的测试运行环境。
  return typeof host.showDirectoryPicker === 'function'; // 仅在支持该接口时启用更换目录。
}

/** 管理当前文档导出反馈、下载确认、PDF 分页预览与右下角下载任务面板。 */
export function useDocumentExport(options: DocumentExportOptions) {
  const exportLoading = ref(false); // 顶部「正在导出文档」加载态（K12）。
  const exportError = ref(''); // 顶部导出失败原因提示（K12）。
  const confirmVisible = ref(false); // 下载确认弹窗可见性（K13）。
  const pendingDownload = ref<PendingDownloadFile | null>(null); // 待确认下载的导出文件（K13）。
  const downloadSubmitting = ref(false); // 正在写入文件期间锁定确认弹窗按钮。
  const pdfPreviewDoc = ref<{ title: string; content: string } | null>(null); // 当前打开的 PDF 分页预览文档（K07）。
  const taskList = ref<DownloadTaskItem[]>([]); // 右下角下载任务历史列表（K14）。
  const panelVisible = ref(false); // 右下角下载任务面板是否显示（K14）。
  const panelCollapsed = ref(false); // 右下角下载任务面板是否折叠（K14）。
  const selectedDirectoryHandle = shallowRef<DirectoryPickerHandle | null>(null); // 用户通过浏览器选择的自定义保存目录句柄。
  const directoryPickerSupported = hasDirectoryPickerSupport(options.pickDirectory); // 标记当前环境是否支持更换下载目录。

  let lastExportTarget: { doc: DocItem; format: DocumentExportFormat } | null = null; // 缓存最近一次导出目标供失败重试。
  let activeController: AbortController | null = null; // 支持卸载或重新发起导出时中止在途请求。

  /** 当前显示的下载目标目录文案（K13）。 */
  const directoryLabel = computed(() => {
    if (selectedDirectoryHandle.value) { // 用户已选择本地目录。
      return selectedDirectoryHandle.value.name; // 显示目录名。
    }
    return '系统默认下载目录'; // 默认展示系统下载目录。
  });

  /** 下载任务总字节数（K14）。 */
  const totalTaskBytes = computed(() => {
    let total = 0; // 累加所有任务大小。
    for (const task of taskList.value) { // 遍历任务列表。
      total += task.totalBytes; // 汇总字节。
    }
    return total; // 返回总大小。
  });

  /** 已完成或已发起的任务数（K14）。 */
  const finishedTaskCount = computed(() => {
    return taskList.value.filter((task) => { // 统计非进行中且非失败的任务。
      return task.status === 'success' || task.status === 'initiated'; // 包含明确写入成功与交由浏览器下载的任务。
    }).length;
  });

  /** 是否全部任务均明确写入本地成功（仅此情况展示绿色对勾和「全部下载成功」）。 */
  const allDirectSuccess = computed(() => {
    return taskList.value.length > 0 && taskList.value.every((task) => task.status === 'success'); // 降级为 initiated 时返回 false。
  });

  /** 无参清除顶部导出错误提示，无返回值。 */
  function clearExportError(): void {
    exportError.value = ''; // 隐藏顶部错误横幅。
  }

  /** 无参关闭下载确认弹窗且不写入任何文件，无返回值。 */
  function cancelDownloadConfirm(): void {
    if (downloadSubmitting.value) { // 正在写入磁盘时禁止中途关闭。
      return; // 等待写入结束。
    }
    confirmVisible.value = false; // 关闭确认弹窗。
    pendingDownload.value = null; // 释放暂存导出文件。
  }

  /** 无参关闭 PDF 分页预览弹窗，无返回值。 */
  function closePdfPreview(): void {
    pdfPreviewDoc.value = null; // 卸载预览弹窗。
  }

  /** 当用户在 PDF 预览窗口触发浏览器打印/另存为 PDF 后，在任务面板登记「已发起下载」。 */
  function recordPdfPrintInitiated(): void {
    const doc = pdfPreviewDoc.value; // 读取当前预览文档。
    if (!doc) { // 无文档时忽略。
      return; // 防御空调用。
    }
    const fileName = `${sanitizeExportName(doc.title, '无标题文档')}.pdf`; // 构造规范 PDF 文件名。
    taskList.value = [ // 将新任务置顶添加到下载任务面板。
      {
        id: `dl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, // 生成唯一任务编号。
        format: 'pdf', // PDF 格式标识。
        fileName, // 文件名。
        totalBytes: 0, // 浏览器打印对话框无法获取最终 PDF 字节数。
        downloadedBytes: 0, // 无法读取实际写入进度。
        status: 'initiated', // 浏览器打印模式仅能确认已发起，不宣称全部下载成功。
        directoryLabel: '浏览器打印 / 另存为 PDF', // 明确保存路径来源。
        errorMessage: '', // 无错误。
      },
      ...taskList.value, // 保留历史任务。
    ];
    panelVisible.value = true; // 展示右下角任务面板。
    panelCollapsed.value = false; // 自动展开便于查看。
    pdfPreviewDoc.value = null; // 关闭预览弹窗。
  }

  /** 启动指定文档 doc 与目标格式 format 的导出生成流程（K11/K12）。 */
  async function startExport(doc: DocItem, format: DocumentExportFormat): Promise<void> {
    if (exportLoading.value) { // 防止并发重复生成。
      return; // 等待当前导出完成。
    }
    lastExportTarget = { doc, format }; // 记录参数供失败时一键重试。
    exportLoading.value = true; // 显示顶部「正在导出文档」提示。
    exportError.value = ''; // 清除上一次错误。
    activeController?.abort(); // 中止可能残留的旧控制器。
    activeController = new AbortController(); // 创建本次导出取消控制器。

    try { // 加载完整正文并按所选格式生成导出物。
      const fullDoc = await options.loadCompleteDocument(doc.id); // 按需拉取完整正文。
      if (activeController.signal.aborted) { // 已被取消则中止。
        return; // 静默退出。
      }

      if (format === 'pdf') { // PDF 导出打开分页预览窗口。
        pdfPreviewDoc.value = { // 传入标题与完整正文进入 A4 分页预览。
          title: fullDoc.title || '无标题文档', // 文档标题。
          content: fullDoc.content, // 完整 HTML 正文。
        };
        return; // 结束生成阶段。
      }

      if (format === 'markdown') { // 复用已有 Markdown 导出逻辑。
        const warningSet = new Set<string>(); // 收集格式降级提示。
        const markdownText = options.convertMarkdown(fullDoc.content, fullDoc.title, warningSet); // 转换为 Markdown。
        const blob = new Blob([markdownText], { type: 'text/markdown;charset=utf-8' }); // 构造 UTF-8 Blob。
        const fileName = `${sanitizeExportName(fullDoc.title, '无标题文档')}.md`; // 清洗文件名。
        pendingDownload.value = { // 进入 K13 下载确认弹窗。
          format: 'markdown', // Markdown 格式。
          fileName, // 文件名。
          blob, // 文件数据。
          sizeBytes: blob.size, // 精确字节大小。
          warningList: Array.from(warningSet), // 格式降级提示。
        };
        confirmVisible.value = true; // 打开下载确认弹窗。
        return; // 结束生成阶段。
      }

      const docxResult = await exportDocumentToDocx({ // 生成标准 Word (.docx) 压缩包。
        title: fullDoc.title || '无标题文档', // 文档标题。
        html: fullDoc.content, // 完整 HTML 正文。
        signal: activeController.signal, // 传递取消信号。
      });
      pendingDownload.value = { // 进入 K13 下载确认弹窗。
        format: 'docx', // Word 格式。
        fileName: docxResult.fileName, // 文件名。
        blob: docxResult.blob, // .docx 二进制数据。
        sizeBytes: docxResult.bytes.byteLength, // 精确字节大小。
        warningList: docxResult.warningList, // 特殊节点降级提示。
      };
      confirmVisible.value = true; // 打开下载确认弹窗。
    } catch (error) { // 捕获加载或生成异常。
      if (error instanceof Error && error.name === 'AbortError') { // 主动取消不报错。
        return; // 静默退出。
      }
      exportError.value = error instanceof Error ? error.message : '文档导出失败，请重试'; // 在顶部展示失败原因供重试。
    } finally { // 结束顶部加载动画。
      exportLoading.value = false; // 关闭「正在导出文档」状态。
      activeController = null; // 释放控制器引用。
    }
  }

  /** 重试最近一次失败的导出请求（K12）。 */
  async function retryLastExport(): Promise<void> {
    if (!lastExportTarget) { // 无可重试记录时忽略。
      return; // 防御空调用。
    }
    await startExport(lastExportTarget.doc, lastExportTarget.format); // 复用原文档与格式重新生成。
  }

  /** 唤起浏览器目录选择器更换下载目录（仅支持 File System Access API 的浏览器可用，K13）。 */
  async function chooseDownloadDirectory(): Promise<void> {
    if (!directoryPickerSupported) { // 不支持原生目录选择时给出说明。
      options.onMessage?.('当前浏览器不支持自定义下载目录，将交由浏览器下载管理器保存', 'info'); // 提示降级机制。
      return; // 保持默认目录。
    }
    try { // 唤起系统目录选择器。
      const host = globalThis as unknown as { showDirectoryPicker: () => Promise<DirectoryPickerHandle> }; // 读取运行环境目录选择器。
      const handle = options.pickDirectory ? await options.pickDirectory() : await host.showDirectoryPicker(); // 等待用户选择目录。
      selectedDirectoryHandle.value = handle; // 保存选中目录句柄。
    } catch (error) { // 用户取消选择不视为错误。
      if (error instanceof Error && error.name !== 'AbortError') { // 仅非取消类异常提示原因。
        options.onMessage?.(error.message || '无法选择下载目录', 'error'); // 反馈失败原因。
      }
    }
  }

  /** 在下载确认弹窗点击「下载」后执行实际保存并记录到右下角任务面板（K13/K14）。 */
  async function confirmDownload(): Promise<void> {
    const file = pendingDownload.value; // 读取待保存文件。
    if (!file || downloadSubmitting.value) { // 无文件或正在写入时忽略。
      return; // 防重复提交。
    }
    downloadSubmitting.value = true; // 锁定弹窗按钮。
    const taskId = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`; // 生成任务编号。
    const targetDirLabel = directoryLabel.value; // 固定本次任务目录显示名。

    const newTask: DownloadTaskItem = { // 初始化下载中任务条目。
      id: taskId, // 唯一编号。
      format: file.format, // 格式标识。
      fileName: file.fileName, // 文件名。
      totalBytes: file.sizeBytes, // 总字节数。
      downloadedBytes: 0, // 初始已写入 0 字节。
      status: 'downloading', // 标记下载中。
      directoryLabel: targetDirLabel, // 目录名称。
      errorMessage: '', // 初始无错误。
    };
    taskList.value = [newTask, ...taskList.value]; // 插入任务面板顶部。
    panelVisible.value = true; // 展示右下角任务面板。
    panelCollapsed.value = false; // 自动展开。

    try { // 优先写入用户已授权的本地目录，否则交由浏览器下载管理器处理。
      if (selectedDirectoryHandle.value) { // 具备真实本地目录写入权限。
        const fileHandle = await selectedDirectoryHandle.value.getFileHandle(file.fileName, { create: true }); // 创建目标文件句柄。
        const writable = await fileHandle.createWritable(); // 打开可写流。
        await writable.write(file.blob); // 写入完整文件内容。
        await writable.close(); // 刷盘关闭。
        updateTask(taskId, { downloadedBytes: file.sizeBytes, status: 'success' }); // 明确写入完成，标记 success。
      } else { // 降级走浏览器默认下载管理器。
        options.triggerBrowserDownload(file.blob, file.fileName); // 由浏览器下载管理器保存文件。
        updateTask(taskId, { downloadedBytes: file.sizeBytes, status: 'initiated' }); // 浏览器下载仅能确认已发起，标记 initiated。
      }
      confirmVisible.value = false; // 关闭下载确认弹窗。
      pendingDownload.value = null; // 释放暂存数据。
    } catch (error) { // 写入失败时记录任务错误并提示原因。
      const reason = error instanceof Error ? error.message : '保存文件失败，请重试'; // 提取错误原因。
      updateTask(taskId, { status: 'error', errorMessage: reason }); // 更新任务面板失败态。
      options.onMessage?.(reason, 'error'); // 同步顶部提示。
    } finally { // 释放提交锁。
      downloadSubmitting.value = false; // 恢复可操作。
    }
  }

  /** 按任务编号 taskId 局部更新任务列表中的状态字段，无返回值。 */
  function updateTask(taskId: string, patch: Partial<DownloadTaskItem>): void {
    taskList.value = taskList.value.map((item) => { // 不可变更新触发响应式刷新。
      if (item.id === taskId) { // 命中目标任务。
        return { ...item, ...patch }; // 合并新字段。
      }
      return item; // 其他任务保持不变。
    });
  }

  /** 切换右下角下载任务面板折叠与展开状态（K14），无返回值。 */
  function togglePanelCollapsed(): void {
    panelCollapsed.value = !panelCollapsed.value; // 翻转折叠态。
  }

  /** 关闭右下角下载任务面板（K14），无返回值。 */
  function closePanel(): void {
    panelVisible.value = false; // 隐藏任务面板。
  }

  /** task 为导出任务。桌面端定位已完成下载，浏览器说明实际保存位置，无返回值。 */
  async function handleOpenTaskDirectory(task: DownloadTaskItem): Promise<void> {
    const desktop = (globalThis as { larkDesktop?: { revealDownload(name: string): Promise<boolean> } }).larkDesktop; // 可选宿主桥，服务端测试不依赖浏览器全局对象。
    if (desktop && task.status === 'initiated' && task.format !== 'pdf') { // 只定位系统下载器接管的文件。
      try { // 主进程记录实际保存路径。
        if (await desktop.revealDownload(task.fileName)) { // 已在系统中定位文件。
          return; // 不重复显示提示。
        }
        options.onMessage?.('文件尚未下载完成或已被移动', 'info'); // 不用猜测的目录代替真实路径。
      } catch { // 桌面桥接异常时提示用户。
        options.onMessage?.('无法打开下载位置', 'error'); // 保持下载记录可用。
      }
      return; // 桌面处理结束。
    }
    if (task.status === 'success') { // 已写入用户选定目录。
      options.onMessage?.(`文件已保存至所选目录「${task.directoryLabel}」，请在系统文件管理器中查看`, 'info'); // 告知明确目录名。
      return; // 结束处理。
    }
    options.onMessage?.('请按 Ctrl+J 查看浏览器下载记录，点击文件旁的文件夹图标定位', 'info'); // 说明浏览器边界。
  }

  /** 卸载时清理在途导出请求与暂存文件引用，无返回值。 */
  function dispose(): void {
    activeController?.abort(); // 中止正在进行的导出。
    activeController = null; // 清空控制器。
    pendingDownload.value = null; // 释放 Blob 内存。
    pdfPreviewDoc.value = null; // 清空预览数据。
  }

  return {
    exportLoading,
    exportError,
    confirmVisible,
    pendingDownload,
    downloadSubmitting,
    pdfPreviewDoc,
    taskList,
    panelVisible,
    panelCollapsed,
    directoryPickerSupported,
    directoryLabel,
    totalTaskBytes,
    finishedTaskCount,
    allDirectSuccess,
    startExport,
    retryLastExport,
    clearExportError,
    chooseDownloadDirectory,
    confirmDownload,
    cancelDownloadConfirm,
    closePdfPreview,
    recordPdfPrintInitiated,
    togglePanelCollapsed,
    closePanel,
    handleOpenTaskDirectory,
    dispose,
  };
}
