/** 单文件导入：校验输入、复核目录、自动避开同名，并以客户端固定 ID 保证重试幂等。 */
import { getDb } from '../../db/connection'; // 查询回收站中的占用 ID，不恢复或覆盖已有节点。
import { getDocumentById, listDocumentMetas } from '../../repositories/documents/queries'; // 只对目标 ID 读取正文，其余仅查询结构。
import { createDocument } from '../../repositories/documents/documents'; // 复用文档与初始历史快照的原子写入。
import { assertParent } from '../../repositories/documents/directory'; // 使用已有父目录规则，拒绝已删除节点及普通文档。
import type { DbDocument } from '../../db/documents'; // 返回与现有文档 API 一致的契约。

/** 导入参数或目录错误，路由按 status 映射为可供用户修正的 HTTP 响应。 */
export class FileImportError extends Error {
  /** status 为 HTTP 状态码，默认 400 表示输入无效。 */
  constructor(message: string, public readonly status = 400) {
    super(message); // 保留面向用户的固定错误提示。
  }
}

/**
 * 同步执行单文件创建，不等待外部资源；createDocument 独自拥有写事务。
 * @param input 未信任的 HTTP 正文，包含 id、title、content、parentId 和可选的 isFolder。
 * @returns 创建的节点或同一导入 ID 已创建的同类节点，类型冲突时抛错，不覆盖已有内容。
 */
export function importFile(input: unknown): DbDocument {
  if (!input || typeof input !== 'object') {
    throw new FileImportError('导入参数无效'); // 阻止空值和原始类型进入字段检查。
  }
  const body = input as Record<string, unknown>; // 仅在检查后读取允许的字段。
  const isFolder = body.isFolder === true; // 只有明确要求目录时才创建文件夹，旧请求默认文档。
  if ((body.isFolder !== undefined && typeof body.isFolder !== 'boolean') || (isFolder && body.content !== '')) { // 禁止目录携带正文。
    throw new FileImportError('导入目录参数无效'); // 拒绝丢弃用户提交的非空内容。
  }
  if (typeof body.id !== 'string' || !/^import_[0-9a-f-]{36}$/i.test(body.id)
    || typeof body.title !== 'string' || !body.title.trim() || body.title.length > 500
    || typeof body.content !== 'string'
    || !(body.parentId === null || typeof body.parentId === 'string')) {
    throw new FileImportError('导入字段无效，标题最多 500 个字符');
  }
  // 转换后的正文另限 20 MiB，容纳纯文本实体转义的膨胀，并低于全局 25 MiB 请求限制。
  if (Buffer.byteLength(body.content, 'utf8') > 20 * 1024 * 1024) {
    throw new FileImportError('转换后的文档不能超过 20 MiB', 413);
  }
  const existing = getDocumentById(body.id); // 网络响应丢失后的重试返回原结果，不再次创建。
  if (existing && existing.isFolder === isFolder) { // 重试只允许复用同一类型的导入记录。
    return existing;
  }
  if (getDb().prepare('SELECT id FROM documents WHERE id = ?').get(body.id)) {
    throw new FileImportError('该导入记录已存在或已被删除，请核对目录及回收站', 409);
  }
  try {
    assertParent(body.id, body.parentId as string | null); // 在真正创建前复核父目录，不静默改成根目录。
  } catch {
    throw new FileImportError('目标目录已失效，请重新选择目录');
  }
  const title = body.title.trim(); // 使用清理首尾空白后的标题作为重名后缀基线。
  const siblingTitleSet = new Set(listDocumentMetas()
    .filter((item) => item.parentId === body.parentId)
    .map((item) => item.title)); // 文件夹和文档同名时均避免标题混淆。
  let uniqueTitle = title; // 首次尝试原标题，不覆盖同名节点。
  let suffix = 2; // 重名从「（2）」开始，连续查找到未占用名称。
  while (siblingTitleSet.has(uniqueTitle)) {
    uniqueTitle = `${title}（${suffix++}）`; // 同步服务内无 await，名称选择和创建之间不让其他 HTTP 请求插入。
  }
  return createDocument({
    id: body.id, title: uniqueTitle, content: body.content,
    parentId: body.parentId as string | null, // 已通过祖先链校验的目标目录。
    isFolder, // 目录不创建历史，普通文档与初始快照一起提交。
  });
}
