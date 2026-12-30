# 服务端

index.ts 装配路由，db.ts 提供数据访问入口，logger.ts 统一日志处理。

桌面宿主设置 `LARK_DESKTOP=1` 后显式调用 index.ts 的 `startServer()`，取得 HTTP 句柄；结束请求后调用 `closeDatabase()`。`LARK_CLIENT_DIR` 仅由桌面宿主指向前端构建目录，提供同源静态页面；未设置时沿用命令行与 Vite 开发方式。

- [db/](db/README.md) · 数据库基础设施
- [repositories/](repositories/README.md) · 数据访问
- [routes/](routes/README.md) · HTTP 路由
- [services/](services/README.md) · 业务服务
- [validation/](validation/README.md) · 输入校验

- [db.ts](db.ts)
- [index.ts](index.ts)
- [logger.ts](logger.ts)

[返回上级目录](../README.md)
