import { onScopeDispose, shallowReactive, watch } from 'vue'; // 绑定任务与编辑器的生命周期，避免代理浏览器文件对象。
import { uploadImageApi } from '../../../api/documentApi'; // 复用本地图片上传接口。

/** 单次选图或粘贴任务，完成或取消后从列表移除。 */
interface Upload {
  file: File; // 保留原文件供失败后重读。
  /** 将 url 指向的已上传图片插入来源编辑器，无返回值，编辑器异常由调用方捕获。 */
  insert: (url: string) => void;
  controller: AbortController; // 取消本次网络请求，并标识过期回调。
  error: string; // 空串表示上传中，有错误信息时允许手动重试。
}

/** 管理一个编辑器的并发上传。documentId 无参读取当前文档 ID，返回任务列表及操作方法，切换或卸载时取消未完成任务。 */
export function useImageUploads(documentId: () => string) {
  const uploads = shallowReactive(new Set<Upload>()); // 只跟踪任务增删，任务自身单独响应失败状态。

  /** 取消 task 对应的读取结果及网络请求，从界面移除，无返回值。 */
  function cancel(task: Upload): void {
    task.controller.abort(); // 即使请求已经返回，也禁止后续插入。
    uploads.delete(task); // 释放列表对文件与插入回调的引用。
  }

  /** 无参清空当前文档全部任务，防止切回原文档后旧回调生效，无返回值。 */
  function clear(): void {
    uploads.forEach(cancel); // 逐项终止请求并移除任务。
  }
  watch(documentId, clear, { flush: 'sync' }); // 文档 ID 更新时立即清理，不受正文编辑影响。
  onScopeDispose(clear); // 编辑器销毁后不再插入图片。

  /** 执行 task 的读取和上传，无返回值。读取、网络或插入异常均展示失败状态。 */
  function run(task: Upload): void {
    task.error = ''; // 重试时清除上次错误。
    const reader = new FileReader(); // 每次尝试单独读取原文件。
    /** 无参处理读取失败，将任务标记为可重试，无返回值。 */
    reader.onerror = () => { // 浏览器无法读取原文件时保留重试入口。
      task.error = '图片读取失败，请重试'; // 区分本地读取失败与上传失败。
    };
    /** 无参处理读取完成，返回上传完成的 Promise，仅在任务有效时调用插入方法，失败留在列表。 */
    reader.onload = async () => {
      if (task.controller.signal.aborted) return; // 读取期间取消时跳过请求。
      try { // 统一处理接口拒绝与编辑器异常。
        const url = await uploadImageApi(String(reader.result), task.controller.signal); // 只接受服务器返回的图片路径。
        if (task.controller.signal.aborted) return; // 请求期间切换文档或取消后禁止写入。
        task.insert(url); // 同步插入来源编辑器。
        uploads.delete(task); // 成功后移除状态提示。
      } catch (error) { // error 为上传或插入异常，已取消的任务不会再展示。
        task.error = error instanceof Error && !(error instanceof TypeError) ? error.message : '图片上传失败，请检查连接'; // 展示格式或大小限制，网络异常使用中文提示。
      }
    };
    reader.readAsDataURL(task.file); // 异步生成接口所需的 DataURL。
  }

  /** 为 file 原图创建任务，成功后调用 insert 写入返回的路径，无返回值。 */
  function start(file: File, insert: Upload['insert']): void {
    const task = shallowReactive<Upload>({ // 响应失败状态，保留浏览器原生对象。
      file, // 用户选择或粘贴的文件。
      insert, // 来源入口提供的插入方法。
      controller: new AbortController(), // 每张图片独立取消。
      error: '', // 新任务尚无错误。
    });
    uploads.add(task); // 先展示进度再开始读取。
    run(task); // 发起首次尝试。
  }
  return { uploads, start, run, cancel }; // 分别提供展示列表、新建、重试与取消操作。
}
