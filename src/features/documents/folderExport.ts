/** 批量目录与 Markdown 导出模块：保留目录层级与相对路径图片，处理同级重名并汇总失败清单。 */
import type { DocItem } from '../../types/document'; // 目录节点与完整文档模型。
import { buildZipBytes, type ZipEntryInput } from './zipBuilder'; // 标准无压缩 ZIP 打包工具。

const ASSETS_DIR_NAME = 'assets'; // 导出包根目录下存放本库图片资源的固定目录名。
const IMAGE_FALLBACK_WARNING = '图片只导出引用，不包含图片文件、尺寸、对齐和图注样式'; // 单文件导出的默认图片提示文案。
const PACKAGED_IMAGE_WARNING = '本库图片已打包至 assets 目录，但图片尺寸、对齐和图注样式无法还原'; // 目录导出替换后的准确提示文案。
const UPLOAD_PATH_PREFIX = '/uploads/'; // 本库受管图片的统一相对访问前缀。

/** 导出失败清单中的单条记录。 */
export interface FolderExportFailureItem {
  kind: 'document' | 'image'; // 失败对象类型：文档读取失败或图片资源拉取失败。
  path: string; // 受影响的文档相对路径或目标路径。
  resource?: string; // 图片失败时的原始资源地址。
  reason: string; // 面向用户的可读失败原因。
}

/** 目录导出执行参数。 */
export interface FolderExportOptions {
  documentList: DocItem[]; // 工作区当前全部未删除节点，用于保持原有排序。
  selectedIds: Set<string>; // 已展开后代的完整选中节点编号集合。
  onLoadDocument: (id: string) => Promise<DocItem>; // 按需加载完整文档正文的回调。
  loadImage?: (url: string, signal?: AbortSignal) => Promise<Uint8Array>; // 可选图片加载器，默认通过 fetch 拉取。
  convertHtml: (html: string, title: string, warningSet: Set<string>) => string; // HTML 转 Markdown 转换器，由调用方注入。
  signal?: AbortSignal; // 可选取消信号，弹窗关闭或卸载时中止后续网络请求。
}

/** 目录导出结果，包含可下载数据、统计数字、降级提示与失败清单。 */
export interface FolderExportResult {
  bytes: Uint8Array | null; // 打包后的 ZIP 字节，全部失败或为空时为 null。
  blob: Blob | null; // 可直接用于浏览器下载的 ZIP Blob。
  fileName: string; // 建议保存的 ZIP 文件名（含 .zip 后缀）。
  documentCount: number; // 成功导出的 Markdown 文档数量。
  folderCount: number; // 导出的目录数量。
  imageCount: number; // 成功打包的本库图片数量。
  warningList: string[]; // 汇总后的格式降级提示列表。
  failureList: FolderExportFailureItem[]; // 文档或图片拉取失败的明细清单。
}

/** 清洗文件名或目录名中的非法字符，空值或保留名回退为 fallback。 */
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

/** 在同级已占用名称集合 usedLowerSet 中分配不重名条目，ext 为可选扩展名（如 .md）。 */
export function allocateUniqueExportName(
  usedLowerSet: Set<string>, // 当前目录下已占用的小写名称集合。
  baseName: string, // 已清洗的基础名称（不含扩展名）。
  ext: string, // 扩展名，目录传空字符串。
): string {
  const firstCandidate = `${baseName}${ext}`; // 优先保留原始名称。
  if (!usedLowerSet.has(firstCandidate.toLowerCase())) { // 大小写不敏感判重，兼容 Windows 文件系统。
    usedLowerSet.add(firstCandidate.toLowerCase()); // 登记已占用名称。
    return firstCandidate; // 无冲突直接返回。
  }
  let suffix = 2; // 冲突时从序号 2 开始递增。
  while (true) { // 查找第一个未被占用的序号名称。
    const candidate = `${baseName} (${suffix})${ext}`; // 采用通用的括号序号形式避免覆盖。
    if (!usedLowerSet.has(candidate.toLowerCase())) { // 命中可用名称。
      usedLowerSet.add(candidate.toLowerCase()); // 登记新分配的名称。
      return candidate; // 返回最终唯一名称。
    }
    suffix += 1; // 继续尝试下一个序号。
  }
}

/** 根据文档所在目录深度 depth（0 表示包根目录）生成指向包根 assets 目录的相对路径前缀。 */
function buildAssetsRelativePrefix(depth: number): string {
  if (depth <= 0) { // 包根目录文档直接指向当前层级下的 assets。
    return `${ASSETS_DIR_NAME}/`; // 返回 assets/ 前缀。
  }
  return `${'../'.repeat(depth)}${ASSETS_DIR_NAME}/`; // 每深入一层目录增加一个向上跳转分段。
}

/** 默认通过浏览器 fetch 拉取本库图片二进制数据，支持 AbortSignal 取消。 */
async function defaultLoadImage(url: string, signal?: AbortSignal): Promise<Uint8Array> {
  const response = await fetch(url, { signal }); // 发起同源静态资源请求。
  if (!response.ok) { // 非 2xx 状态视为资源缺失或读取失败。
    throw new Error(`图片读取失败（HTTP ${response.status}）`); // 抛出明确状态码供失败清单展示。
  }
  const buffer = await response.arrayBuffer(); // 读取完整图片字节。
  return new Uint8Array(buffer); // 返回无符号字节数组。
}

/** 将 /uploads/xxx 原始文件名拆分为基础名和扩展名，供去重分配使用。 */
function splitImageFileName(uploadUrl: string): { baseName: string; ext: string } {
  const cleanUrl = uploadUrl.split(/[?#]/)[0]; // 去除可能附带的查询参数或锚点。
  const rawSegment = cleanUrl.slice(UPLOAD_PATH_PREFIX.length); // 截取 /uploads/ 之后的实际文件名。
  let decoded = rawSegment; // 默认使用原始段。
  try { // 解码百分号编码的中文或空格文件名。
    decoded = decodeURIComponent(rawSegment); // 还原可读名称。
  } catch { // 编码非法时保留原串。
    decoded = rawSegment; // 不因解码异常中断导出。
  }
  const dotIndex = decoded.lastIndexOf('.'); // 查找最后一个扩展名分隔点。
  if (dotIndex > 0 && dotIndex < decoded.length - 1) { // 存在有效基础名和扩展名。
    const baseName = sanitizeExportName(decoded.slice(0, dotIndex), 'image'); // 清洗主文件名。
    const ext = sanitizeExportName(decoded.slice(dotIndex + 1), 'png'); // 清洗扩展名。
    return { baseName, ext: `.${ext}` }; // 返回拆分后的安全文件名。
  }
  return { baseName: sanitizeExportName(decoded, 'image'), ext: '' }; // 无扩展名时原样返回。
}

/** 扫描并替换 Markdown 中围栏代码块之外的本库图片引用，返回重写后的正文及图片拉取统计。 */
async function rewriteMarkdownImages(
  markdown: string, // 已转换的 Markdown 正文。
  docPath: string, // 当前文档在导出包中的相对路径，用于失败清单定位。
  depth: number, // 当前文档所在目录深度，用于计算相对路径前缀。
  imageCache: Map<string, string>, // 已成功打包的图片映射：原 /uploads/... -> 包内 assets 文件名。
  failedImageCache: Map<string, string>, // 本批次已确认拉取失败的图片错误缓存，避免重复请求。
  usedAssetNames: Set<string>, // assets 目录内已占用的小写文件名集合。
  assetEntryList: ZipEntryInput[], // 待写入 ZIP 的图片资源条目列表。
  failureList: FolderExportFailureItem[], // 汇总全部失败项的清单。
  loadImage: (url: string, signal?: AbortSignal) => Promise<Uint8Array>, // 图片字节加载器。
  signal?: AbortSignal, // 取消信号。
): Promise<{ content: string; packagedCount: number; hasExternalOrFailedImage: boolean }> {
  const lineList = markdown.split('\n'); // 逐行扫描以跳过围栏代码块。
  const assetsPrefix = buildAssetsRelativePrefix(depth); // 计算指向包根 assets/ 的相对前缀。
  let inCodeFence = false; // 标记当前是否处于围栏代码块内部。
  let packagedCount = 0; // 统计当前文档成功重写为本地相对路径的图片次数。
  let hasExternalOrFailedImage = false; // 标记是否存在未打包的外链图片或拉取失败的图片。
  const imagePattern = /!\[([^\]]*)\]\(([^)\s]+)\)/g; // 匹配标准 Markdown 图片语法。

  for (let lineIndex = 0; lineIndex < lineList.length; lineIndex += 1) { // lineIndex 为当前行下标。
    const line = lineList[lineIndex]; // 取出当前行文本。
    if (line.trim().startsWith('```')) { // 切换围栏代码块状态。
      inCodeFence = !inCodeFence; // 翻转代码块标记。
      continue; // 围栏行自身不做替换。
    }
    if (inCodeFence || !line.includes('![')) { // 代码块内或不含图片标记的行直接跳过。
      continue; // 保持原样。
    }

    const matchList = Array.from(line.matchAll(imagePattern)); // 收集当前行内全部图片引用。
    if (!matchList.length) { // 未命中完整图片语法。
      continue; // 保持原样。
    }

    let rebuiltLine = ''; // 拼接替换后的新行文本。
    let lastIndex = 0; // 上次匹配结束偏移。
    for (const match of matchList) { // match 为单个图片正则匹配结果。
      const matchIndex = match.index ?? 0; // 当前匹配起始偏移。
      const fullMatch = match[0]; // 原始完整图片语法。
      const altText = match[1]; // 图片描述文本。
      const rawUrl = match[2]; // 图片引用地址。
      rebuiltLine += line.slice(lastIndex, matchIndex); // 保留匹配前的普通文本。
      lastIndex = matchIndex + fullMatch.length; // 推进游标。

      if (!rawUrl.startsWith(UPLOAD_PATH_PREFIX)) { // 外链或非本库图片不尝试跨域下载。
        hasExternalOrFailedImage = true; // 标记存在未随包导出的外部图片。
        rebuiltLine += fullMatch; // 原样保留外链地址。
        continue; // 处理下一个匹配。
      }

      if (signal?.aborted) { // 导出已被用户取消或组件卸载。
        throw new DOMException('目录导出已取消', 'AbortError'); // 立即中止后续图片拉取。
      }

      const cachedAssetName = imageCache.get(rawUrl); // 查询同批是否已成功打包该图片。
      if (cachedAssetName) { // 命中缓存直接复用相对路径。
        packagedCount += 1; // 计入成功关联次数。
        rebuiltLine += `![${altText}](${assetsPrefix}${encodeURI(cachedAssetName)})`; // 写入相对路径。
        continue; // 无需重复下载。
      }

      const cachedError = failedImageCache.get(rawUrl); // 查询同批是否已失败过。
      if (cachedError) { // 已确认缺失的图片不重复发网络请求。
        hasExternalOrFailedImage = true; // 保留未打包标记。
        failureList.push({ // 仍为当前文档记录缺失影响。
          kind: 'image', // 标记为图片失败。
          path: docPath, // 关联受影响的文档路径。
          resource: rawUrl, // 保留原始图片地址。
          reason: cachedError, // 复用首次失败原因。
        });
        rebuiltLine += fullMatch; // 保留原引用便于排查。
        continue; // 继续处理其他图片。
      }

      try { // 首次拉取该本库图片资源。
        const imageBytes = await loadImage(rawUrl, signal); // 拉取图片二进制数据。
        const { baseName, ext } = splitImageFileName(rawUrl); // 提取安全文件名。
        const uniqueAssetName = allocateUniqueExportName(usedAssetNames, baseName, ext); // 防止不同上传名清洗后重名。
        imageCache.set(rawUrl, uniqueAssetName); // 写入成功缓存供后续文档复用。
        assetEntryList.push({ // 登记到 ZIP 资源条目列表。
          path: `${ASSETS_DIR_NAME}/${uniqueAssetName}`, // 存放于包根目录 assets/ 下。
          data: imageBytes, // 原始图片字节。
        });
        packagedCount += 1; // 计入成功关联次数。
        rebuiltLine += `![${altText}](${assetsPrefix}${encodeURI(uniqueAssetName)})`; // 替换为包内相对路径。
      } catch (error) { // 单张图片失败不中断整批导出。
        if (error instanceof Error && error.name === 'AbortError') { // 主动取消直接向上抛出。
          throw error; // 终止整批任务。
        }
        const reason = error instanceof Error ? error.message : '图片下载失败'; // 提取可读错误原因。
        failedImageCache.set(rawUrl, reason); // 缓存失败结果避免重复请求。
        hasExternalOrFailedImage = true; // 标记存在未打包图片。
        failureList.push({ // 写入失败清单供用户核对。
          kind: 'image', // 标记为图片失败。
          path: docPath, // 记录引用该图片的文档路径。
          resource: rawUrl, // 记录原始图片地址。
          reason, // 记录失败原因。
        });
        rebuiltLine += fullMatch; // 保留原引用文本。
      }
    }
    rebuiltLine += line.slice(lastIndex); // 拼接行尾剩余字符。
    lineList[lineIndex] = rebuiltLine; // 写回当前行。
  }

  return { // 返回重写结果与统计。
    content: lineList.join('\n'), // 拼接完整 Markdown 文本。
    packagedCount, // 成功打包的图片引用次数。
    hasExternalOrFailedImage, // 是否存在未随包导出的图片。
  };
}

/** 根据选中的顶层节点计算建议的 ZIP 文件名。 */
function resolveExportZipFileName(selectedTopNodeList: DocItem[]): string {
  if (selectedTopNodeList.length === 1) { // 单选一个文件夹或文档时以该节点命名。
    const baseName = sanitizeExportName(selectedTopNodeList[0].title, '文档目录导出'); // 清洗节点标题。
    return `${baseName}.zip`; // 追加 ZIP 扩展名。
  }
  return '文档目录导出.zip'; // 多选节点时使用统一包名。
}

/** 执行目录批量导出，保持相对目录层级与本库图片资源，返回打包结果与失败清单。 */
export async function exportFolderPackage(options: FolderExportOptions): Promise<FolderExportResult> {
  const {
    documentList, // 工作区节点列表。
    selectedIds, // 已展开后代的选中节点编号集合。
    onLoadDocument, // 按需读取完整文档正文的回调。
    loadImage = defaultLoadImage, // 图片资源加载器。
    convertHtml, // 由调用方注入的 HTML 转 Markdown 转换器。
    signal, // 可选取消信号。
  } = options;

  const selectedNodeList = documentList.filter((item) => { // 仅保留在选中范围内的节点并维持列表顺序。
    return selectedIds.has(item.id); // 过滤未选中项。
  });
  const nodeMap = new Map<string, DocItem>(); // 选中节点的快速查找表。
  for (const node of selectedNodeList) { // 登记每个选中节点。
    nodeMap.set(node.id, node); // 按编号索引。
  }

  const topNodeList = selectedNodeList.filter((node) => { // 找出本次导出的顶层节点。
    return !node.parentId || !nodeMap.has(node.parentId); // 父目录不在选中集合内即为顶层。
  });
  const fileName = resolveExportZipFileName(topNodeList); // 计算导出包文件名。

  const usedNameMap = new Map<string, Set<string>>(); // 按父目录路径维护各层已占用的小写名称集合。
  usedNameMap.set('', new Set<string>([ASSETS_DIR_NAME])); // 预留包根目录下的 assets 给图片资源，防止同名目录冲突。

  /** 获取 parentPath 对应的同级已占用名称集合，不存在时自动初始化。 */
  function getUsedNameSet(parentPath: string): Set<string> {
    let usedSet = usedNameMap.get(parentPath); // 读取该层名称集合。
    if (!usedSet) { // 首次访问该目录。
      usedSet = new Set<string>(); // 初始化空集合。
      usedNameMap.set(parentPath, usedSet); // 缓存到映射表。
    }
    return usedSet; // 返回同级判重集合。
  }

  const folderPathMap = new Map<string, string>(); // 目录编号到包内相对路径（不含末尾斜线）的映射。
  const folderEntryList: ZipEntryInput[] = []; // 目录条目列表。
  const resolvedFolderSet = new Set<string>(); // 防止异常数据时重复计算目录路径。

  /** 递归解析目录节点 folder 的导出相对路径，保证父目录先于子目录分配名称。 */
  function resolveFolderPath(folder: DocItem): string {
    const existing = folderPathMap.get(folder.id); // 命中缓存直接返回。
    if (existing !== undefined) { // 已分配路径。
      return existing; // 复用原路径。
    }
    if (resolvedFolderSet.has(folder.id)) { // 兜底防环保护。
      return ''; // 异常环路回退到包根。
    }
    resolvedFolderSet.add(folder.id); // 标记正在解析。
    let parentPath = ''; // 默认位于包根目录。
    if (folder.parentId) { // 检查父目录是否也在本次导出范围内。
      const parentNode = nodeMap.get(folder.parentId); // 查找父目录节点。
      if (parentNode && parentNode.isFolder) { // 父目录在导出范围内则拼接在其下。
        parentPath = resolveFolderPath(parentNode); // 递归获取父目录相对路径。
      }
    }
    const safeName = sanitizeExportName(folder.title, '未命名目录'); // 清洗目录名。
    const uniqueName = allocateUniqueExportName(getUsedNameSet(parentPath), safeName, ''); // 同级重名追加序号。
    const fullPath = parentPath ? `${parentPath}/${uniqueName}` : uniqueName; // 拼接相对路径。
    folderPathMap.set(folder.id, fullPath); // 记录目录路径。
    folderEntryList.push({ // 添加显式目录条目，保证空目录也能在解压后保留。
      path: `${fullPath}/`, // ZIP 目录条目以正斜线结尾。
      data: new Uint8Array(0), // 目录条目无文件内容。
      modifiedAt: folder.updatedAt, // 保留目录更新时间。
    });
    return fullPath; // 返回已分配的相对路径。
  }

  for (const node of selectedNodeList) { // 先为所有选中的文件夹建立相对路径。
    if (node.isFolder) { // 仅处理文件夹节点。
      resolveFolderPath(node); // 分配并登记目录条目。
    }
  }

  const encoder = new TextEncoder(); // 将 Markdown 文本编码为 UTF-8 字节。
  const docEntryList: ZipEntryInput[] = []; // 成功转换的文档条目列表。
  const assetEntryList: ZipEntryInput[] = []; // 成功拉取的图片条目列表。
  const imageCache = new Map<string, string>(); // 图片地址到包内文件名的缓存。
  const failedImageCache = new Map<string, string>(); // 已失败图片地址到错误原因的缓存。
  const usedAssetNames = new Set<string>(); // assets 目录内已占用的小写文件名集合。
  const warningSet = new Set<string>(); // 跨文档汇总的格式降级提示。
  const failureList: FolderExportFailureItem[] = []; // 文档与图片失败清单。
  let anyPackagedImage = false; // 记录整批是否至少成功打包了一张本库图片。
  let anyExternalOrFailedImage = false; // 记录整批是否存在未打包的外链或失败图片。

  for (const node of selectedNodeList) { // 逐篇处理选中的普通文档。
    if (node.isFolder) { // 目录已在前面处理完毕。
      continue; // 跳过文件夹。
    }
    if (signal?.aborted) { // 导出已被取消。
      throw new DOMException('目录导出已取消', 'AbortError'); // 中止后续文档读取。
    }
    const parentPath = node.parentId ? (folderPathMap.get(node.parentId) ?? '') : ''; // 获取所属导出目录路径。
    const safeTitle = sanitizeExportName(node.title, '未命名文档'); // 清洗文档文件名。
    const uniqueFileName = allocateUniqueExportName(getUsedNameSet(parentPath), safeTitle, '.md'); // 同级重名追加序号。
    const docPath = parentPath ? `${parentPath}/${uniqueFileName}` : uniqueFileName; // 计算文档在包内的完整相对路径。
    const depth = parentPath ? parentPath.split('/').length : 0; // 计算文档相对包根的目录深度。

    try { // 单篇文档读取失败不影响其余文档导出。
      const fullDoc = await onLoadDocument(node.id); // 按需拉取完整正文。
      if (signal?.aborted) { // 异步等待后再次检查取消状态。
        throw new DOMException('目录导出已取消', 'AbortError'); // 不再处理已取消的响应。
      }
      const docWarningSet = new Set<string>(); // 收集当前文档的降级提示。
      const rawMarkdown = convertHtml(fullDoc.content, fullDoc.title || '无标题文档', docWarningSet); // 转换为 Markdown。
      const rewritten = await rewriteMarkdownImages(
        rawMarkdown, // 原始 Markdown。
        docPath, // 当前文档相对路径。
        depth, // 目录层级深度。
        imageCache, // 图片复用缓存。
        failedImageCache, // 失败图片缓存。
        usedAssetNames, // 图片重名判重集合。
        assetEntryList, // 图片条目输出列表。
        failureList, // 失败清单输出列表。
        loadImage, // 图片加载器。
        signal, // 取消信号。
      );
      if (rewritten.packagedCount > 0) { // 本篇成功打包了本库图片。
        anyPackagedImage = true; // 标记整批包含已打包图片。
      }
      if (rewritten.hasExternalOrFailedImage) { // 本篇存在外链或失败图片。
        anyExternalOrFailedImage = true; // 保留未包含图片文件的提示。
      }
      for (const warning of docWarningSet) { // 合并本篇的格式降级提示。
        if (warning !== IMAGE_FALLBACK_WARNING) { // 图片提示在整批结束后统一按实际打包结果生成。
          warningSet.add(warning); // 保留表格合并单元格等其他提示。
        }
      }
      docEntryList.push({ // 写入成功转换的 Markdown 条目。
        path: docPath, // 保持相对目录路径。
        data: encoder.encode(rewritten.content), // UTF-8 编码正文。
        modifiedAt: fullDoc.updatedAt, // 保留文档更新时间。
      });
    } catch (error) { // 捕获单篇文档加载或转换异常。
      if (error instanceof Error && error.name === 'AbortError') { // 主动取消向上抛出。
        throw error; // 停止整批处理。
      }
      failureList.push({ // 将失败文档记录到失败清单。
        kind: 'document', // 标记为文档失败。
        path: docPath, // 记录原本应导出的相对路径。
        reason: error instanceof Error ? error.message : '文档读取失败', // 保留可读失败原因。
      });
    }
  }

  if (anyPackagedImage) { // 存在成功打包的本库图片时给出准确的样式降级说明。
    warningSet.add(PACKAGED_IMAGE_WARNING); // 告知图片文件已打包但排版样式不保留。
  }
  if (anyExternalOrFailedImage) { // 存在外链或缺失图片时提示未包含对应文件。
    warningSet.add('部分外链或读取失败的图片未打包进压缩包，请核对失败清单或原链接'); // 明确未打包图片的边界。
  }

  const allEntryList: ZipEntryInput[] = [ // 按目录、文档、图片资源的顺序组织 ZIP 条目。
    ...folderEntryList, // 保留全部选中目录（含空目录）。
    ...docEntryList, // 写入所有成功转换的 Markdown 文档。
    ...assetEntryList, // 写入所有成功拉取的本库图片资源。
  ];
  const hasOutput = docEntryList.length > 0 || folderEntryList.length > 0; // 至少有成功文档或目录才生成压缩包。
  const bytes = hasOutput ? buildZipBytes(allEntryList) : null; // 生成标准 ZIP 字节，避免重复打包。
  const blob = bytes ? new Blob([bytes.buffer as ArrayBuffer], { type: 'application/zip' }) : null; // 直接复用已生成字节构造下载用 Blob。

  return { // 返回完整导出结果供界面确认、下载或展示失败清单。
    bytes, // ZIP 原始字节。
    blob, // ZIP Blob 对象。
    fileName, // 建议下载文件名。
    documentCount: docEntryList.length, // 成功导出文档数。
    folderCount: folderEntryList.length, // 导出目录数。
    imageCount: assetEntryList.length, // 成功打包图片数。
    warningList: Array.from(warningSet), // 格式降级提示数组。
    failureList, // 失败明细清单。
  };
}
