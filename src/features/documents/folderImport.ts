/** 单批文件夹导入会话，只解析用户选中的相对路径，不向任意文件系统路径或远端发请求。 */
import { submitImportNode, uploadImageApi } from '@/api/documentApi'; // 复用导入与图片上传接口。
import type { DocItem } from '@/types/document'; // 目录创建完成后通知工作区登记。
import { getImportRelativePath } from './droppedFolder'; // 复用标准化相对路径读取工具。
import { convertImportFile } from './importFiles'; // 沿用单文件编码、Markdown 和属性清理规则。

/** 以文档路径 documentPath 为基准解析引用 reference，返回所选目录内的路径，越界或无法解码时返回空字符串。 */
function resolveImagePath(documentPath: string, reference: string): string {
  const pathList = documentPath.split('/'); // 第一个分段为用户授权的目录名称。
  pathList.pop(); // 移除 Markdown 文件名。
  try { // 解码含空格和中文的相对 URL。
    const relative = decodeURIComponent(reference); // 不访问文件系统，仅对选中文件索引查找。
    if (/^(?:\/|[a-z][\w+.-]*:)/i.test(relative) || relative.includes('\\')) { // 排除绝对路径、协议和反斜线。
      return ''; // 不尝试读取外部资源。
    }
    for (const part of relative.split('/')) { // part 为一个路径分段。
      if (part === '..') { // 向上一级查找共享图片。
        if (pathList.length <= 1) { // 不允许离开用户选择的根文件夹。
          return ''; // 记录为无法解析的引用。
        }
        pathList.pop(); // 回到当前上级。
      } else if (part && part !== '.') { // 忽略当前目录标记与空分段。
        pathList.push(part); // 加入文件夹或图片名称。
      }
    }
    return pathList.join('/'); // 与 webkitRelativePath 使用同一种分隔符。
  } catch { // URI 百分号编码不合法。
    return ''; // 交给调用方报告图片路径。
  }
}

/** 读取 image 的数据地址供上传，成功返回字符串，读取出错或中止时拒绝，不修改源文件。 */
function readImage(image: File): Promise<string> {
  /** resolve 接收数据地址，reject 接收读取错误，启动单次异步文件读取。 */
  return new Promise((resolve, reject) => {
    const reader = new FileReader(); // 本次只持有一个图片的读取器。
    /** 无参完成回调，提交已编码的图片，无返回值。 */
    reader.onload = () => {
      resolve(String(reader.result)); // readAsDataURL 完成后结果为字符串。
    };
    /** 无参失败回调，将错误交回单文件重试流程，无返回值。 */
    reader.onerror = reader.onabort = () => {
      reject(new Error('图片读取失败：' + image.name)); // 标明失败的资源名称。
    };
    reader.readAsDataURL(image); // 仅当正文实际引用图片时才读取。
  });
}

/** 根据 fileList 建立本次选择的资源索引，onCreated 接收每个新目录，返回可重试的转换及释放操作。 */
export function createFolderImport(fileList: File[], onCreated: (folder: DocItem) => void) {
  const images = new Map<string, File>(); // 仅索引所选文件中的已支持图片类型。
  const uploads = new Map<string, string>(); // 已成功上传的图片路径，同一批多个文档重复引用时复用。
  const directoryIds = new Map<string, string>(); // 按目标目录编号与原始分段生成稳定导入编号。
  const createdIds = new Set<string>(); // 跳过已确认存在的目录，失败请求可重试。
  const controller = new AbortController(); // 关闭队列时停止后续图片传输。
  for (const file of fileList) { // file 为目录选择器或拖入提供的文件，不接受外部路径。
    const relativePath = getImportRelativePath(file); // 统一读取标准化相对路径。
    if (relativePath && /\.(?:png|jpe?g|gif|bmp|webp)$/i.test(file.name)) { // 与服务端位图类型保持一致。
      images.set(relativePath, file); // 暂存引用，不读取内容。
    }
  }

  /** file 为源文档，plainTextOnly 保留字面文本，externalSignal 可暂停当前轮次的图片请求；失败拒绝并保留已成功资源缓存。 */
  async function convert(file: File, plainTextOnly = false, externalSignal?: AbortSignal): Promise<ReturnType<typeof convertImportFile>> {
    const signal = externalSignal ? AbortSignal.any([controller.signal, externalSignal]) : controller.signal; // 批次释放或用户暂停均中止本次资源请求。
    const bytes = await file.arrayBuffer(); // 已通过普通队列体积校验。
    if (plainTextOnly || /\.txt$/i.test(file.name)) { // 纯文本模式或 TXT 不解释图片与 Markdown 标记（DOC-06）。
      return convertImportFile(file.name, bytes, { plainTextOnly: true }); // 保留原有文本转义。
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); // 错误编码在写入任何资源前拒绝。
    const lineList = text.replace(/\r\n/g, '\n').split('\n'); // 按现有围栏语义逐行扫描。
    const missing = new Set<string>(); // 记录不能在本次目录内找到的引用。
    const documentPath = getImportRelativePath(file); // 读取当前文档在导入目录内的相对路径。
    let importedImageCount = 0; // 统计当前文档内成功关联的本地图片次数。
    let inCode = false; // 忽略代码示例中的图片标记。
    for (const [index, line] of lineList.entries()) { // index 为当前行号，line 是原始 Markdown 行。
      if (line.trim().startsWith('```')) { // 只解析围栏外的独立图片行。
        inCode = !inCode; // 与现有 Markdown 导入器同步代码状态。
        continue; // 围栏自身原样保留。
      }
      const match = !inCode && line.trim().match(/^!\[([^\]]*)\]\(([^)]+)\)$/); // 匹配独立的图片描述及资源地址。
      if (!match || match[2].startsWith('/uploads/')) { // 原库上传路径无需重新上传。
        continue; // 普通正文也不做修改。
      }
      const path = documentPath ? resolveImagePath(documentPath, match[2]) : ''; // 只允许解析到本批选择范围。
      const image = images.get(path); // 不尝试请求远端图片。
      if (!image) { // 缺失资源仍保留 Markdown 引用文本。
        missing.add(match[2]); // 反馈未导入的具体路径。
        continue; // 继续处理剩余图片。
      }
      let url = uploads.get(path); // 同批共享图片只上传一次。
      if (!url) { // 第一次遇到该图片。
        url = await uploadImageApi(await readImage(image), signal); // 暂停当前轮次不会清空已上传图片缓存。
        uploads.set(path, url); // 单项失败重试也复用已上传资源。
      }
      lineList[index] = `![${match[1]}](${url})`; // 仅替换已成功上传的本地资源地址。
      importedImageCount += 1; // 重复使用同一资源也算一次成功关联。
    }
    const encoded = new TextEncoder().encode(lineList.join('\n')); // 使用统一转换入口解析替换后的文本。
    const converted = convertImportFile(file.name, encoded.buffer); // 复用 HTML 清理与危险链接过滤。
    if (missing.size) { // 缺失图片不阻止导入可读正文。
      converted.warning = '未导入图片：' + Array.from(missing).join('、'); // 按文件报告资源问题。
    } else if (importedImageCount) { // 避免目录导入显示单文件缺图提示。
      converted.warning = '已关联 ' + importedImageCount + ' 处本地图片'; // 显示实际成功的关联数量。
    }
    return converted; // 返回标题、正文和提示。
  }

  /** file/targetId 固定相对目录与目标，externalSignal 暂停当前轮次；返回最终目录编号，失败保留幂等编号供继续。 */
  async function getParentId(file: File, targetId: string | null, externalSignal?: AbortSignal): Promise<string | null> {
    const signal = externalSignal ? AbortSignal.any([controller.signal, externalSignal]) : controller.signal; // 释放批次与暂停请求共用取消语义。
    let parentId = targetId; // 当前正要创建的目录所属位置。
    const relativePath = getImportRelativePath(file); // 读取当前文件的相对目录路径。
    for (const title of relativePath.split('/').slice(0, -1)) { // title 为从所选根目录到文件所在目录的分段。
      if (!title) { // 跳过空分段，兼容混合拖入的顶层单文件。
        continue; // 直接留在当前目标目录。
      }
      if (signal.aborted) { // 工作区卸载或用户暂停后不再建立后续目录。
        throw new Error('文件夹导入已停止'); // 不再创建后续目录。
      }
      const key = JSON.stringify([parentId, title]); // 同名但不同父目录的节点不得混用。
      const id = directoryIds.get(key) ?? 'import_' + crypto.randomUUID(); // 首次请求前固定编号。
      directoryIds.set(key, id); // 响应丢失时复用原请求编号。
      if (!createdIds.has(id)) { // 已创建的公共父目录不重复请求。
        const folder = await submitImportNode({ // 服务端以固定编号保证重试不重复建目录。
          id, // 幂等编号。
          title, // 原始分段名，重名由服务端追加序号。
          parentId, // 已验证的目标或前一层目录。
          content: '', // 文件夹没有正文。
          isFolder: true, // 请求创建目录节点。
        }, signal); // 暂停时中止当前目录请求，继续时仍复用相同幂等编号。
        createdIds.add(folder.id); // 记录成功，便于下一篇复用。
        if (!controller.signal.aborted) { // 宿主仍存在才更新目录。
          onCreated(folder); // 保持工作区目录与已提交的服务端记录一致。
        }
      }
      parentId = id; // 下一层使用刚刚建立的父目录。
    }
    return parentId; // 文件写入的实际位置。
  }

  /** 无参清理本批会话，取消在途上传并释放图片文件引用，无返回值。 */
  function dispose(): void {
    controller.abort(); // 关闭后不再继续网络上传。
    images.clear(); // 直接释放选中的原始文件。
  }

  return { convert, getParentId, dispose }; // 由现有逐项导入队列统一调用。
}
