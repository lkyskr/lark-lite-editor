/** 全文检索的 HTTP 请求与响应映射。 */
import { Router, type Request, type Response } from 'express'; // 使用独立路由，保留现有完整路径。
import { log } from '../logger'; // 统一记录脱敏异常。
import {
  searchDocuments, // 标题与正文全文检索（M04）
} from '../db'; // 全文检索所需的业务接口。

export const searchRouter = Router(); // 由服务入口统一挂载。

/**
 * 全文搜索接口：支持中文短语、正文摘要与排除 HTML 标签和回收站内容（M04）
 */
searchRouter.get('/api/search', (req: Request, res: Response) => { // 注册全文搜索路由
  try { // 捕获异常
    const q = typeof req.query.q === 'string' ? req.query.q : ''; // 提取查询参数 q
    const hits = searchDocuments(q); // 执行全文搜索
    res.json({ query: q, hits }); // 返回命中列表
  } catch (err) { // 异常处理
    log('error', '全文搜索失败', err); // 仅记录操作与安全错误分类。
    res.status(500).json({ error: '全文搜索失败' }); // 返回 500
  } // 捕获结束
}); // 全文搜索路由结束
