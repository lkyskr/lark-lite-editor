/** 将通过校验的图片写入本地上传目录。 */
import fs from 'node:fs'; // 引入文件系统模块用于保存上传图片
import path from 'node:path'; // 引入路径模块
import crypto from 'node:crypto'; // 引入加密模块生成随机唯一文件名
import { UPLOADS_DIR } from '../../db/connection'; // 与静态资源挂载共用同一目录。

/** ext 是校验后的扩展名，buffer 是原图字节。成功返回相对 URL，磁盘错误交由路由处理。 */
export function saveImage(ext: string, buffer: Buffer): string {
  const filename = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}.${ext}`; // 生成防冲突随机文件名
  const filePath = path.join(UPLOADS_DIR, filename); // 拼接硬盘物理路径

  fs.writeFileSync(filePath, buffer); // 将图片二进制流写入硬盘 data/uploads/
  return `/uploads/${filename}`; // 文件写完才允许客户端引用。
}
