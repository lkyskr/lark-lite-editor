/** 检查旧文档字段，不访问数据库。 */
import type { DbDocument } from '../db/documents'; // 校验后供迁移服务使用的节点结构。

/** items 为已确认是数组的请求字段，返回首个格式错误或空串。 */
export function validateImport(items: DbDocument[]): string {
  const incoming = new Set<string>(); // 按 ID 索引本次节点，允许子节点排在父目录之前。
  for (const [index, item] of items.entries()) { // index 为零基序号，item 是尚未校验的请求节点。
    const label = `第 ${index + 1} 项`; // 使用从 1 开始的序号提示用户定位错误。
    if (!item || typeof item.id !== 'string' || !item.id.trim() || /[\x00/\\?#]/.test(item.id) || item.id === '.' || item.id === '..') { // ID 须能作为单个 URL 路径段。
      return label + '的文档 ID 无效'; // 禁止缺失 ID 时自动生成，避免重复迁移。
    }
    if (incoming.has(item.id)) return label + '的 ID 在本批次重复'; // 避免同批冲突静默丢失内容。
    if (typeof item.title !== 'string' || typeof item.icon !== 'string' || typeof item.content !== 'string') { // 空标题和文件夹空正文仍合法。
      return label + '的标题、图标和正文必须是字符串'; // 拒绝缺失字段及无法绑定的对象。
    }
    if (typeof item.pinned !== 'boolean' || typeof item.isFolder !== 'boolean') return label + '的置顶或目录标记无效'; // 不将字符串 false 转为真。
    if (item.parentId !== null && (typeof item.parentId !== 'string' || !item.parentId.trim())) return label + '的父目录 ID 无效'; // 根目录仅接受 null。
    if (!Number.isSafeInteger(item.createdAt) || item.createdAt <= 0 || !Number.isSafeInteger(item.updatedAt) || item.updatedAt <= 0) { // 旧库时间以正整数毫秒保存。
      return label + '的创建或更新时间无效'; // 避免写入后因时间类型异常无法读取。
    }
    if (item.deletedAt != null) return label + '已标记删除，不能作为正常文档迁移'; // 旧版允许省略删除时间，禁止意外恢复回收站数据。
    incoming.add(item.id); // 记录已通过字段检查的节点。
  }
  return ''; // 全部字段与批次内 ID 已通过校验。
}
