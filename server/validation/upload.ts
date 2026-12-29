/** 校验图片声明、编码和文件头，避免在格式不符时写入磁盘。 */
type ImageResult =
  | { ext: string; buffer: Buffer } // 规范化的扩展名和原始字节。
  | { error: string; tooLarge?: boolean }; // 失败提示和超限标识，由路由选择状态码。

/** 检查请求中的未知字段 dataUrl，返回可保存图片或校验失败原因。 */
export function parseImage(dataUrl: unknown): ImageResult {
  if (typeof dataUrl !== 'string' || !dataUrl) { // 空值及非文本均无法解析。
    return { error: '缺少图片数据' };
  }
  const match = dataUrl.match(/^data:image\/(png|jpe?g|gif|webp|bmp);base64,([A-Za-z0-9+/]+={0,2})$/i); // 只接受支持的位图类型及标准 Base64 字符。
  if (!match) { // 格式不合法时拒绝
    return { error: '请上传有效的 PNG、JPEG、GIF、WebP 或 BMP 图片' }; // 返回首个错误，停止解码。
  } // 匹配结束

  const ext = match[1].toLowerCase().replace('jpeg', 'jpg'); // 仅从白名单生成后缀，不使用客户端文件名。
  const payload = match[2]; // 提取编码部分，先检查解码后字节数再分配内存。
  if (Buffer.byteLength(payload, 'base64') > 10 * 1024 * 1024) { // 单图上限为 10 MiB。
    return { error: '单张图片不能超过 10 MiB', tooLarge: true }; // 返回首个错误，停止解码。
  }
  const buffer = Buffer.from(payload, 'base64'); // 解码后核对规范编码与容器标识。
  const header = buffer.toString('hex', 0, 16); // 读取前 16 字节，覆盖 PNG 的 IHDR 标记。
  const valid = (ext === 'png' && header === '89504e470d0a1a0a0000000d49484452' && buffer.length >= 45) // PNG 必须含标准签名与首块标识。
    || (ext === 'jpg' && header.startsWith('ffd8ff') && buffer.length > 4) // JPEG 以图像起始和段标记开头。
    || (ext === 'gif' && /^47494638(37|39)61/.test(header) && buffer.length >= 14) // GIF 支持 87a 与 89a。
    || (ext === 'webp' && /^52494646.{8}57454250565038(20|4c|58)/.test(header) && buffer.length > 20) // WebP 核对 RIFF 容器和 VP8 块类型。
    || (ext === 'bmp' && header.startsWith('424d') && buffer.length >= 26 && buffer.readUInt32LE(2) === buffer.length); // BMP 核对签名及文件长度。
  if (!valid || buffer.toString('base64') !== payload) { // 排除类型不匹配和解码器宽松接受的残缺编码。
    return { error: '图片数据无效或与声明的类型不符' }; // 返回首个错误，停止解码。
  }
  return { ext, buffer }; // 仅返回已验证的字节与白名单内的扩展名。
}
