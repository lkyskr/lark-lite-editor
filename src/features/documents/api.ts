/** 文档领域的反向链接接口，传输和错误解析沿用统一客户端。 */
import { request, readJson } from '../../api/client'; // 支持主动取消，不在传输层弹出界面提示。
import type { BacklinkSourceResInfo } from './types'; // 显式约束分页响应，不跨端导入运行时代码。

/** id 为目标文档，offset 为来源文档偏移数量，signal 隔离过期请求；返回纯文本摘要分页。 */
export async function fetchBacklinksApi(id: string, offset: number, signal: AbortSignal): Promise<{
  items: BacklinkSourceResInfo[]; // 当前页来源摘要，最多 20 个。
  hasMore: boolean; // 是否还有后续来源。
}> {
  const response = await request(`/api/docs/${encodeURIComponent(id)}/backlinks?offset=${offset}`, { signal }); // 参数编码后交给后端独立校验。
  return readJson(response, '读取反向链接失败，请重试'); // 不重复展示错误，由所属弹窗提供重试操作。
}
