/** 生成文档导入与筛选共用的目录路径，避免重名文件夹无法区分。 */
import type { DocItem } from '../../types/document'; // 只读目录元数据。

/** 单个有效目录的选择项。 */
interface FolderOption {
  value: string; // 稳定的目录编号，提交和筛选均按编号处理。
  label: string; // 包含祖先的可读路径。
}

/** 从 documentList 构造按原顺序排列的目录选项，遇到断链或循环停止回溯，无副作用。 */
export function getFolderOptions(documentList: DocItem[]): FolderOption[] {
  const nodeMap = new Map<string, DocItem>(); // 按稳定编号查找祖先。
  for (const item of documentList) { // item 为当前资料库中的单个节点。
    nodeMap.set(item.id, item); // 建立一次索引供各目录共用。
  }
  const folderOptions: FolderOption[] = []; // 只包含可用的文件夹。
  for (const folder of documentList) { // folder 是待检查的目录候选项。
    if (!folder.isFolder || folder.deletedAt) { // 普通文档和已删除文件夹不作为目标。
      continue; // 检查下一项。
    }
    const pathList = [folder.title]; // 当前名称作为路径尾部。
    const visited = new Set([folder.id]); // 已访问编号用于防止循环引用。
    let parentId = folder.parentId; // 从直属父目录开始上溯。
    while (parentId && !visited.has(parentId)) { // 到达根目录或发现环时结束。
      visited.add(parentId); // 记录本次访问。
      const parent = nodeMap.get(parentId); // 通过索引获取父节点。
      if (!parent) { // 缺少祖先时仍保留当前可解析的部分。
        break; // 终止当前目录的回溯。
      }
      pathList.unshift(parent.title); // 祖先排在子目录之前。
      parentId = parent.parentId; // 移至更上一级。
    }
    folderOptions.push({ value: folder.id, label: pathList.join(' / ') }); // 编号用于选取，路径用于展示。
  }
  return folderOptions; // 保持工作区原有的目录顺序。
}
