/** url 为本地接口，options 为原生选项，onUploadProgress 可选接收实际请求体已发送/总字节；返回未消费响应，网络失败或取消时拒绝。 */
export async function request(url: string, options: RequestInit = {}, onUploadProgress?: (loaded: number, total: number) => void): Promise<Response> {
  const headers = new Headers(options.headers); // 复制调用方设置，不改动共享选项。
  if (options.body && !headers.has('Content-Type')) { // 仅带 JSON 正文时补齐类型。
    headers.set('Content-Type', 'application/json');
  }
  try {
    if (onUploadProgress) { // 仅需要真实上传进度的调用使用原生 XHR，其余接口保留 fetch。
      return await uploadRequest(url, options, headers, onUploadProgress); // 继续由公共层统一处理请求、取消和响应。
    }
    return await fetch(url, { ...options, headers }); // 保留 AbortSignal 和原始状态码供领域接口判断。
  } catch (error) {
    if (options.signal?.aborted) throw error; // 主动取消交给发起者静默处理。
    throw new Error('连接本地服务失败，请检查连接后重试'); // 网络错误允许上层重试。
  }
}

/** url/options/headers 为公共请求参数，progress 接收请求体实际字节；返回标准 Response，取消会中止网络请求，不解析业务 JSON。 */
function uploadRequest(url: string, options: RequestInit, headers: Headers, progress: (loaded: number, total: number) => void): Promise<Response> {
  return new Promise((resolve, reject) => { // resolve/reject 分别返回统一响应或传输错误。
    const xhr = new XMLHttpRequest(); // 原生上传事件可观察真正发往本地服务的请求体。
    /** 无参数取消回调；中止当前请求，不修改服务端已提交的数据。 */
    function abort(): void {
      xhr.abort(); // 服务端可能已完成提交，调用方依靠固定编号幂等重试。
    }
    /** 无参数清理方法；请求结束后解除外部取消信号，避免保留已完成请求。 */
    function cleanup(): void {
      options.signal?.removeEventListener('abort', abort); // 成功、失败和取消均清理信号监听。
    }
    if (options.signal?.aborted) { // 请求发出前已经暂停或卸载。
      reject(new DOMException('请求已取消', 'AbortError')); // 不发送任何新请求。
      return; // 终止初始化。
    }
    xhr.open(options.method ?? 'GET', url); // 与原接口使用同一方法和地址。
    headers.forEach((value, name) => { // value/name 为已统一处理的请求头值及名称。
      xhr.setRequestHeader(name, value); // 保留 JSON 类型和调用方请求头。
    });
    /** event 为浏览器真实上传进度；仅在总长度可计算时向调用方报告。 */
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) { // 不用虚构总大小替代未知长度。
        progress(event.loaded, event.total); // 两个数均为请求正文的实际字节数。
      }
    };
    /** 无参数完成回调；转换为公共响应，业务状态和 JSON 仍由领域 API 解析。 */
    xhr.onload = () => {
      cleanup(); // 释放取消监听。
      const responseHeaders = new Headers(); // 构造与 fetch 相同的标准头集合。
      for (const line of xhr.getAllResponseHeaders().trim().split(/[\r\n]+/)) { // line 为一条原始响应头。
        const separator = line.indexOf(':'); // 只在第一个冒号处分隔名称和值。
        if (separator > 0) { // 跳过空行或无效头。
          responseHeaders.append(line.slice(0, separator), line.slice(separator + 1).trim()); // 保留服务端原始响应信息。
        }
      }
      resolve(new Response([204, 205, 304].includes(xhr.status) ? null : xhr.responseText, { status: xhr.status, headers: responseHeaders })); // 无正文状态不构造非法 Response。
    };
    /** 无参数故障回调；网络异常交给公共请求错误映射，无业务提示副作用。 */
    xhr.onerror = () => {
      cleanup(); // 不保留失败的取消订阅。
      reject(new Error('网络请求失败')); // 由 request 统一映射可读错误。
    };
    /** 无参数中止回调；保留 AbortError 语义，暂停不是上传失败。 */
    xhr.onabort = () => {
      cleanup(); // 中止后解除外部信号。
      reject(new DOMException('请求已取消', 'AbortError')); // 交给队列保存待继续状态。
    };
    options.signal?.addEventListener('abort', abort, { once: true }); // 只影响这一条在途请求。
    xhr.send(options.body as XMLHttpRequestBodyInit | null | undefined); // 上传接口提交 JSON 字符串，原生发送不缓存到资料库。
  });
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
