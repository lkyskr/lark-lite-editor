/** K11-K14 文档导出编排单元测试：校验导出反馈重试、下载确认取消/保存、自定义目录写入与浏览器降级文案边界。 */
import assert from 'node:assert/strict'; // 使用严格断言。
import { test } from 'node:test'; // 使用 Node.js 原生测试运行器。
import { formatByteSize, useDocumentExport } from '../src/features/documents/useDocumentExport'; // 被测编排 Hook。
import type { DocItem } from '../src/types/document'; // 文档类型定义。

/** 构造测试用文档节点。 */
function createSampleDoc(id = 'doc-1', title = '架构评审'): DocItem {
  return { // 返回最小有效文档实体。
    id, // 文档编号。
    title, // 文档标题。
    content: '<h1>概览</h1><p>核心正文内容</p>', // 测试正文。
    icon: '📄', // 文档图标。
    parentId: null, // 根目录。
    isFolder: false, // 普通文档。
    pinned: false, // 非置顶。
    createdAt: 1700000000000, // 创建时间。
    updatedAt: 1700000000000, // 更新时间。
  };
}

test('K12/K13/K14: 导出失败可重试、取消不写入、浏览器降级仅提示已发起下载', async () => {
  assert.equal(formatByteSize(512), '512 B'); // 字节格式。
  assert.equal(formatByteSize(2048), '2.0 KB'); // KB 格式。
  assert.equal(formatByteSize(2 * 1024 * 1024), '2.00 MB'); // MB 格式。

  let shouldFailOnce = true; // 模拟首次导出拉取失败。
  const downloadedList: Array<{ fileName: string; size: number }> = []; // 记录实际触发的浏览器下载。
  const sampleDoc = createSampleDoc('doc-1', '季度总结'); // 构造测试文档。

  const controller = useDocumentExport({ // 创建无目录选择器的浏览器降级控制器。
    loadCompleteDocument: async () => { // 首次抛错，重试成功。
      if (shouldFailOnce) { // 模拟网络中断。
        shouldFailOnce = false; // 下次重试恢复。
        throw new Error('模拟文档加载失败'); // 抛出明确错误。
      }
      return sampleDoc; // 返回完整文档。
    },
    convertMarkdown: (_html, title) => `# ${title}\n\n正文内容`, // 模拟 Markdown 转换。
    triggerBrowserDownload: (blob, fileName) => { // 记录浏览器下载调用。
      downloadedList.push({ fileName, size: blob.size }); // 保存文件名与大小。
    },
  });

  await controller.startExport(sampleDoc, 'markdown'); // 首次导出触发失败。
  assert.equal(controller.exportLoading.value, false); // 结束加载态。
  assert.equal(controller.exportError.value, '模拟文档加载失败'); // 顶部显示失败原因。
  assert.equal(controller.confirmVisible.value, false); // 未弹出下载确认。

  await controller.retryLastExport(); // 点击重试后成功生成。
  assert.equal(controller.exportError.value, ''); // 清除失败提示。
  assert.equal(controller.confirmVisible.value, true); // 进入下载确认弹窗。
  assert.equal(controller.pendingDownload.value?.fileName, '季度总结.md'); // 按文档标题加扩展名命名。

  controller.cancelDownloadConfirm(); // 点击取消。
  assert.equal(controller.confirmVisible.value, false); // 关闭弹窗。
  assert.equal(downloadedList.length, 0, '取消下载不得写入或发起下载'); // 零写入。

  await controller.startExport(sampleDoc, 'docx'); // 再次导出 Word。
  assert.equal(controller.confirmVisible.value, true); // 弹出确认窗口。
  assert.equal(controller.pendingDownload.value?.fileName, '季度总结.docx'); // 扩展名正确。

  await controller.confirmDownload(); // 点击下载（走浏览器降级）。
  assert.equal(downloadedList.length, 1); // 发起 1 次浏览器下载。
  assert.equal(downloadedList[0].fileName, '季度总结.docx'); // 文件名一致。
  assert.equal(controller.panelVisible.value, true); // 右下角任务面板展开。
  assert.equal(controller.taskList.value[0].status, 'initiated'); // 浏览器降级仅标记为已发起下载。
  assert.equal(controller.allDirectSuccess.value, false, '浏览器降级模式不得显示全部下载成功'); // 严格遵守规范。

  controller.togglePanelCollapsed(); // 折叠任务面板。
  assert.equal(controller.panelCollapsed.value, true); // 折叠生效。
  controller.closePanel(); // 关闭任务面板。
  assert.equal(controller.panelVisible.value, false); // 关闭生效。
  controller.dispose(); // 清理资源。
});

test('K13/K14: 更换自定义目录并写入完成后显示全部下载成功', async () => {
  const writtenFiles = new Map<string, number>(); // 记录真实写入自定义目录的文件与大小。
  const sampleDoc = createSampleDoc('doc-2', '需求规格'); // 测试文档。

  const controller = useDocumentExport({ // 注入模拟的 File System Access 目录选择器。
    loadCompleteDocument: async () => sampleDoc, // 直接返回完整文档。
    convertMarkdown: (_html, title) => `# ${title}`, // 模拟 Markdown 转换。
    triggerBrowserDownload: () => {
      throw new Error('已选本地目录时不应回退到浏览器下载'); // 确认未走降级。
    },
    pickDirectory: async () => ({ // 模拟用户选中的本地目录句柄。
      name: '我的导出目录', // 目录名称。
      getFileHandle: async (fileName) => ({ // 创建目标文件句柄。
        createWritable: async () => ({ // 创建可写流。
          write: async (blob) => {
            writtenFiles.set(fileName, blob.size); // 记录写入字节。
          },
          close: async () => undefined, // 关闭句柄。
        }),
      }),
    }),
  });

  await controller.startExport(sampleDoc, 'markdown'); // 生成 Markdown。
  await controller.chooseDownloadDirectory(); // 更换下载目录。
  assert.equal(controller.directoryLabel.value, '我的导出目录'); // 显示新目录名。

  await controller.confirmDownload(); // 确认下载并写入本地目录。
  assert.ok(writtenFiles.has('需求规格.md'), '应按文档标题写入所选目录'); // 校验写入。
  assert.equal(controller.taskList.value[0].status, 'success'); // 明确落盘标记 success。
  assert.equal(controller.allDirectSuccess.value, true, '全部明确写入成功时展示绿色对勾和全部下载成功'); // 校验完成态。
  controller.dispose(); // 释放资源。
});
