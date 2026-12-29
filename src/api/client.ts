/** 统一 JSON 请求头与取消信号。url 为本地接口，options 为原生请求选项，返回未消费的响应。 */
export async function request(url: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers); // 复制调用方设置，不改动共享选项。
  if (options.body && !headers.has('Content-Type')) { // 仅带 JSON 正文时补齐类型。
    headers.set('Content-Type', 'application/json');
  }
  try {
    return await fetch(url, { ...options, headers }); // 保留 AbortSignal 和原始状态码供领域接口判断。
  } catch (error) {
    if (options.signal?.aborted) throw error; // 主动取消交给发起者静默处理。
    throw new Error('连接本地服务失败，请检查连接后重试'); // 网络错误允许上层重试。
  }
}

/** 读取 response 的 JSON，失败时优先使用服务端提示，否则使用业务 fallback。返回由调用方约束的载荷。 */
export async function readJson<T = unknown>(response: Response, fallback: string): Promise<T> {
  const body = await response.json().catch((error: unknown) => {
    if (error instanceof Error && error.name === 'AbortError') throw error; // 读取期间取消仍保留取消语义。
    throw new Error(fallback); // 代理错误页或损坏 JSON 不向用户显示解析细节。
  });
  if (!response.ok) { // 业务专属状态由领域层在调用本函数前处理。
    throw new Error(typeof body?.error === 'string' && body.error ? body.error : fallback);
  }
  return body as T; // 由领域接口声明返回结构。
}
