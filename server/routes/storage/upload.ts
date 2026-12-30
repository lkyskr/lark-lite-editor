import { cleanupImages, scanUnusedImages } from '../../services/storage/imageCleanup'; // 复核文件引用与备份。
/** 图片上传的 HTTP 请求与响应映射。 */
import { Router, type Request, type Response } from 'express'; // 使用独立路由，保留现有完整路径。
import { log } from '../../logger'; // 统一记录脱敏异常。

import { parseImage } from '../../validation/upload'; // 验证请求中的图片。
import { saveImage } from '../../services/storage/upload'; // 持久化已通过校验的字节。
export const uploadRouter = Router(); // 由服务入口统一挂载。

/**
 * 本地图片落盘接口：接收 Base64 DataURL，写入 data/uploads/ 并返回轻量访问路径
 */
uploadRouter.post('/api/upload', (req: Request, res: Response) => { // 注册图片上传路由
  try { // 捕获异常
    const image = parseImage(req.body?.dataUrl); // 校验成功后才能访问文件系统。
    if ('error' in image) { // 大小超限与格式错误沿用不同 HTTP 状态。
      res.status(image.tooLarge ? 413 : 400).json({ error: image.error });
      return; // 不落盘无效数据。
    }
    const url = saveImage(image.ext, image.buffer); // 文件写入完成后返回相对地址。
    res.status(201).json({ url }); // 保持编辑器上传响应格式。
  } catch (err) { // 异常处理
    log('error', '图片保存失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: '图片保存到本地硬盘失败' }); // 返回 500 错误
  } // 异常捕获结束
}); // 上传路由结束

/** 预览和执行共用入口，缺少草稿确认时禁止处理。 */
uploadRouter.post('/api/uploads/cleanup', (req, res) => {
  const names: unknown = req.body?.names; // 省略时仅预览，执行时传入已确认名单。
  if (req.body?.draftsClear !== true || (names !== undefined && (!Array.isArray(names) || !names.every((name) => typeof name === 'string')))) {
    res.status(400).json({ error: '请先检查草稿和候选文件' }); // 拒绝不完整的请求。
    return;
  }
  try {
    res.json(Array.isArray(names) ? cleanupImages(names) : scanUnusedImages()); // 预览返回总占用及候选列表，执行时仍由服务端复核名单。
  } catch (error) {
    log('error', '图片空间管理失败', error); // 仅记录安全分类。
    res.status(500).json({ error: '无法完成图片清理，请检查路径、备份与磁盘状态' });
  }
});
