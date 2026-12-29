/** 健康检查的 HTTP 请求与响应映射。 */
import { Router, type Request, type Response } from 'express'; // 使用独立路由，保留现有完整路径。
import {
  checkDatabaseIntegrity, // 数据库完整性检查
  DB_FILE_PATH, // 数据库路径常量
} from '../db'; // 健康检查所需的业务接口。

export const healthRouter = Router(); // 由服务入口统一挂载。

/**
 * 健康检查接口，返回当前原生 SQLite 数据库物理路径与完整性状态
 */
healthRouter.get('/api/health', (_req: Request, res: Response) => { // 注册健康检查路由
  res.json({ ok: true, dbPath: DB_FILE_PATH, integrity: checkDatabaseIntegrity() }); // 返回运行状态、路径与完整性
}); // 健康检查路由结束
