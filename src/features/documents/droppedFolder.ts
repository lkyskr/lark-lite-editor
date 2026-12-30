/** 拖入本地文件夹的递归遍历与相对路径绑定工具，无浏览器 DOM 依赖，可供前端与单元测试共用。 */

/** 最小化的浏览器拖拽文件系统条目接口，兼容 FileSystemEntry 及其子类。 */
export interface DroppedFileSystemEntry {
  isFile: boolean; // 是否为普通文件条目。
  isDirectory: boolean; // 是否为目录条目。
  name: string; // 当前文件或目录名称。
  fullPath?: string; // 相对拖拽根目录的完整路径（通常以 / 开头）。
  file?: (success: (file: File) => void, error?: (err: unknown) => void) => void; // 读取文件条目的标准回调接口。
  createReader?: () => { // 创建目录遍历器，单次 readEntries 最多返回部分子项需循环读取。
    readEntries: (
      success: (entries: DroppedFileSystemEntry[]) => void, // 批次读取成功回调。
      error?: (err: unknown) => void, // 读取异常回调。
    ) => void;
  };
}

const droppedRelativePathMap = new WeakMap<File, string>(); // 兜底保存拖入文件夹解析出的相对路径，避免只读属性不可覆盖。

/** 为拖入文件夹生成的 file 绑定标准化相对路径 relativePath（不带前导斜杠），供展示与建目录共用。 */
export function attachImportRelativePath(file: File, relativePath: string): File {
  const normalized = relativePath.replace(/^\/+/, ''); // 统一移除前导斜杠，与 webkitRelativePath 格式对齐。
  droppedRelativePathMap.set(file, normalized); // 先写入 WeakMap，确保任何环境都能读到相对路径。
  const currentPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath; // 兼容无 DOM 类型库时的只读属性读取。
  if (currentPath !== normalized) { // 原生属性为空或不一致时尝试挂载实例属性供组件统一读取。
    try { // 防止极端浏览器实现将实例属性标记为不可配置。
      Object.defineProperty(file, 'webkitRelativePath', { // 仅覆写当前实例属性，不修改 File.prototype。
        value: normalized, // 写入标准化相对路径。
        configurable: true, // 允许测试或后续流程重新定义。
      });
    } catch { // 若运行时禁止定义则自动回退到 WeakMap 读取。
      // 静默降级至 droppedRelativePathMap。
    }
  }
  return file; // 返回已绑定路径的文件对象。
}

/** 读取待导入文件 file 的相对路径，优先使用拖入路径映射，其次读取原生 webkitRelativePath。 */
export function getImportRelativePath(file: File): string {
  const nativePath = (file as File & { webkitRelativePath?: string }).webkitRelativePath; // 读取原生目录选择器提供的相对路径。
  return droppedRelativePathMap.get(file) || nativePath || ''; // 普通单文件返回空字符串。
}

/** 读取单个目录遍历器 reader 的全部子条目，直到浏览器返回空数组为止。 */
async function readAllDirectoryEntries(
  reader: NonNullable<DroppedFileSystemEntry['createReader']> extends () => infer R ? R : never, // 目录遍历器实例。
): Promise<DroppedFileSystemEntry[]> {
  const allEntryList: DroppedFileSystemEntry[] = []; // 汇总当前目录下的全部直接子项。
  while (true) { // Chromium 规范单次 readEntries 最多返回 100 项，必须循环至空。
    const batch = await new Promise<DroppedFileSystemEntry[]>((resolve, reject) => { // 封装单批异步读取。
      reader.readEntries(resolve, reject); // 读取下一批子条目。
    });
    if (!batch.length) { // 返回空数组表示当前目录已遍历完毕。
      break; // 结束读取循环。
    }
    allEntryList.push(...batch); // 追加本批子条目。
  }
  return allEntryList; // 返回完整子条目列表。
}

/** 递归收集拖入条目列表 entryList 中的所有文件，返回包含标准化相对路径的 File 数组。 */
export async function collectDroppedFolderFiles(entryList: DroppedFileSystemEntry[]): Promise<File[]> {
  const fileList: File[] = []; // 存放递归遍历出的全部文件。

  /** 深度优先遍历单个条目 entry，prefix 为已累积的父级目录路径。 */
  async function visitEntry(entry: DroppedFileSystemEntry, prefix: string): Promise<void> {
    const currentPath = prefix ? `${prefix}/${entry.name}` : entry.name; // 拼接相对根目录的逻辑路径。
    if (entry.isFile && entry.file) { // 普通文件条目。
      const file = await new Promise<File>((resolve, reject) => { // 读取底层 File 对象。
        entry.file!(resolve, reject); // 仅取文件引用，此时不读取正文内容。
      });
      fileList.push(attachImportRelativePath(file, currentPath)); // 绑定相对路径并登记。
      return; // 结束当前文件分支。
    }
    if (entry.isDirectory && entry.createReader) { // 目录条目继续向下递归。
      const reader = entry.createReader(); // 创建该目录的遍历器。
      const childEntryList = await readAllDirectoryEntries(reader); // 拉取全部直接子项。
      for (const child of childEntryList) { // 串行遍历子项保持顺序稳定。
        await visitEntry(child, currentPath); // 传递当前目录路径作为子项前缀。
      }
    }
  }

  for (const entry of entryList) { // 依次处理顶层拖入的每个条目。
    await visitEntry(entry, ''); // 从空前缀开始构建相对路径。
  }
  return fileList; // 返回带相对路径的文件集合。
}
