/** 文档领域的批量变更、反向链接和标签接口，传输和错误解析沿用统一客户端。 */
import { request, readJson } from '../../api/client'; // 支持主动取消，不在传输层弹出界面提示。
import type { DocItem } from '../../types/document'; // 导入响应返回新建的文档或文件夹。
import type { ImportNodeReqParams } from './types'; // 单项导入重试复用同一编号。
import type { DocumentBatchReqParams, DocumentBatchResInfo } from './types'; // 明确批量变更的确认范围与服务端结果。
import type { BacklinkSourceResInfo } from './types'; // 显式约束分页响应，不跨端导入运行时代码。
import type { DocumentTagResInfo, DocumentTagReqParams, DocumentTagChangeResInfo } from './types'; // 约束标签读写契约。

/** params 包含批量动作、完整编号范围和目标目录，返回实际变更编号；范围失效或网络失败时拒绝。 */
export async function submitDocumentBatch(params: DocumentBatchReqParams): Promise<DocumentBatchResInfo> {
  const response = await request('/api/docs/batch', { // 所有节点只提交一次，由服务端事务保证原子性。
    method: 'POST', // 请求服务端修改目录。
    body: JSON.stringify(params), // 不包含文档正文，保留独立保存队列。
  });
  return readJson(response, '批量操作失败，请刷新后重试'); // 交由弹窗显示具体失败原因。
}

const TAG_ENDPOINT = '/api/document-tags'; // 文档标签集合的本地服务路径。

/** params 含导入编号、节点类型和内容，返回已创建节点，超限或服务失败时拒绝，重试使用同一编号。 */
export async function submitImportNode(params: ImportNodeReqParams): Promise<DocItem> {
  const response = await request('/api/docs/import-file', { // 目录和普通文档共用服务端的重名保护。
    method: 'POST', // 每条节点单独提交，保留逐项重试能力。
    body: JSON.stringify(params), // 文档携带转换后的 HTML，目录正文为空。
  });
  if (response.status === 413) { // 兼容服务端请求解析器返回的非 JSON 超限错误。
    throw new Error('转换后的文档过大，不能超过 20 MiB'); // 由导入队列显示原因。
  }
  const result = await readJson<{ doc: DocItem }>(response, '导入失败，请重试'); // doc 是服务端实际命名后的完整节点。
  return result.doc; // 交由工作区登记。
}

/** signal 由弹窗在关闭时取消，返回当前库标签关联列表，取消或读取失败时拒绝。 */
export async function fetchDocumentTags(signal: AbortSignal): Promise<DocumentTagResInfo[]> {
  const response = await request(TAG_ENDPOINT, { signal }); // 仅在弹窗打开时加载标签元数据。
  const data = await readJson<{ tagList: DocumentTagResInfo[] }>(response, '读取标签失败'); // tagList 为正常文档的标签关联。
  return data.tagList; // 不加载文档正文。
}

/** params 指定单个文档、标签和目标状态，返回保存后的实际关联，写入失败时拒绝。 */
export async function submitDocumentTag(params: DocumentTagReqParams): Promise<DocumentTagChangeResInfo> {
  const response = await request(TAG_ENDPOINT, { // 复用统一请求与异常处理。
    method: 'PUT', // 目标状态可重复提交，不反转现有值。
    body: JSON.stringify(params), // 仅提交变更项，避免覆盖其他窗口写入。
  });
  return readJson(response, '保存标签失败'); // 返回服务端确认的名称和状态。
}

/** id 为目标文档，offset 为来源文档偏移数量，signal 隔离过期请求；返回纯文本摘要分页。 */
export async function fetchBacklinksApi(id: string, offset: number, signal: AbortSignal): Promise<{
  items: BacklinkSourceResInfo[]; // 当前页来源摘要，最多 20 个。
  hasMore: boolean; // 是否还有后续来源。
}> {
  const response = await request(`/api/docs/${encodeURIComponent(id)}/backlinks?offset=${offset}`, { signal }); // 参数编码后交给后端独立校验。
  return readJson(response, '读取反向链接失败，请重试'); // 不重复展示错误，由所属弹窗提供重试操作。
}
