/** 编辑器网页链接校验与规范化工具（DOC-12）：区分裸域名自动补全与非法协议拦截。 */

/** 链接地址校验结果联合类型。 */
export type SafeHttpUrlResult =
  | {
    /** 校验通过标记。 */
    ok: true; // 表示地址合法。
    /** 规范化后的完整 HTTP/HTTPS 链接。 */
    url: string; // 可安全写入编辑器超链接属性。
  }
  | {
    /** 校验失败标记。 */
    ok: false; // 表示地址被拦截。
    /** 面向用户的中文错误提示。 */
    error: string; // 说明拦截原因。
  };

/** 匹配显式 URL 协议头（如 http:、javascript:、data:、file:）。 */
const SCHEME_PREFIX_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*:/; // 符合 RFC 3986 协议头语法。

/** 匹配裸主机名加端口号写法（如 localhost:5173、example.com:8080/path），避免被误判为非法协议。 */
const BARE_HOST_WITH_PORT_PATTERN = /^(?:localhost|(?:\d{1,3}\.){3}\d{1,3}|[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+):\d{1,5}(?:[/?#]|$)/i; // 区分 host:port 与 scheme:。

/** 匹配允许的 HTTP/HTTPS 协议前缀。 */
const HTTP_SCHEME_PATTERN = /^https?:\/\//i; // 仅放行标准网页协议。

/** 匹配协议相对地址（//example.com）。 */
const PROTOCOL_RELATIVE_PATTERN = /^\/\//; // 避免被误判为裸域名拼接出非法斜杠。

/**
 * 校验并规范化用户输入的网页链接地址：
 * 1. 显式携带协议时，仅允许 http:// 与 https://，拦截 javascript:/data:/file:/ftp: 等非法协议；
 * 2. 未携带协议的裸域名（如 feishu.cn/docs）自动补全 https:// 并验证主机名合法性。
 * @param rawInput 用户输入的原始链接文本。
 * @returns 校验结果，成功时返回规范化 URL，失败时返回中文提示。
 */
export function normalizeSafeHttpUrl(rawInput: string): SafeHttpUrlResult {
  const trimmed = rawInput.trim(); // 去除首尾空白字符。
  if (!trimmed) { // 拦截空白输入。
    return { ok: false, error: '链接地址不能为空' }; // 返回空值提示。
  }
  if (/\s/.test(trimmed)) { // 拦截包含空格或换行符的地址。
    return { ok: false, error: '链接地址不能包含空白字符' }; // 返回空白字符提示。
  }

  let candidate = trimmed; // 待进一步 URL 解析的候选地址。
  let autoPrefixed = false; // 记录是否由裸域名自动补全了 https://。

  if (HTTP_SCHEME_PATTERN.test(trimmed)) { // 已携带 http:// 或 https:// 协议。
    candidate = trimmed; // 直接使用原地址解析。
  } else if (BARE_HOST_WITH_PORT_PATTERN.test(trimmed)) { // 裸主机加端口（如 localhost:5173）按裸域名补全协议。
    candidate = `https://${trimmed}`; // 补全默认安全协议。
    autoPrefixed = true; // 标记为自动补全。
  } else if (SCHEME_PREFIX_PATTERN.test(trimmed)) { // 携带了其他显式协议（如 javascript:、data:、file:、ftp:）。
    return { ok: false, error: '仅支持 http:// 或 https:// 协议的网页链接' }; // 明确拦截非法协议。
  } else if (PROTOCOL_RELATIVE_PATTERN.test(trimmed)) { // 协议相对地址显式补全 https:。
    candidate = `https:${trimmed}`; // 统一转为明确协议。
    autoPrefixed = true; // 标记为自动补全。
  } else { // 裸域名输入，自动补全 https://。
    candidate = `https://${trimmed}`; // 补全默认安全协议。
    autoPrefixed = true; // 标记为裸域名补全。
  }

  try { // 使用标准 URL 解析器核验结构合法性。
    const parsed = new URL(candidate); // 解析协议、主机名与路径。
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') { // 二次兜底协议白名单。
      return { ok: false, error: '仅支持 http:// 或 https:// 协议的网页链接' }; // 拦截非网页协议。
    }
    const host = parsed.hostname; // 提取主机名。
    if (!host) { // 拦截缺少主机名的空地址（如 https://）。
      return { ok: false, error: '请输入有效的网页链接地址' }; // 返回格式错误提示。
    }
    if (autoPrefixed && host !== 'localhost' && !host.includes('.')) { // 裸域名要求包含点号或为 localhost，防止普通词被误补全为链接。
      return { ok: false, error: '请输入有效的域名或完整 http(s):// 链接' }; // 拦截非域名文本。
    }
    return { ok: true, url: parsed.href }; // 返回规范化后的安全网页地址。
  } catch { // URL 解析异常时拦截。
    return { ok: false, error: '请输入有效的网页链接地址' }; // 返回解析失败提示。
  }
}
