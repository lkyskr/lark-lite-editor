/** 本地服务入口，负责中间件顺序、路由装配与进程生命周期。 */
import express from 'express'; // 创建本地 HTTP 服务。
import path from 'node:path'; // 解析桌面版前端构建目录。
import type { Server } from 'node:http'; // 声明桌面宿主持有的服务句柄类型。
import { initDatabase, closeDatabase, UPLOADS_DIR } from './db'; // 统一管理连接和静态图片目录。
import { getActiveDbPaths } from './db/connection'; // 本机测试的接收目录始终与隔离库同属一个槽位。
import { updateLanSettings } from './services/lan/lanStore'; // 复用设置服务初始化显式测试实例的名称与保存位置。
export { closeDatabase } from './db'; // 供桌面宿主在请求结束后复用原连接关闭入口。
export { authorizeSource, releaseSources } from './services/lan/lanSources'; // 主进程内部调用，HTTP 不接收原路径。
export { stopFileTransfers } from './services/lan/lanFileTransport'; // 关库前等待流退出。
export { getCompletedTransferLocation } from './services/lan/lanTransfers'; // 仅供桌面宿主按任务编号定位已完成文件，不暴露 HTTP 路径接口。
export { onReceivedNudge } from './services/lan/lanPeer'; // 宿主订阅已提交的新震动，跨页面唤起不依赖渲染端轮询。
import { stopFileTransfers } from './services/lan/lanFileTransport'; // 命令行退出也须等待独立服务流关闭。
import { log } from './logger'; // 记录启动和退出事件。
import { startBackupSchedule } from './services/storage/backupSchedule'; // 监听成功后启动备份调度。
import { healthRouter } from './routes/health'; // 健康检查。
import { documentsRouter } from './routes/documents/documents'; // 文档读写、排序与迁移。
import { historyRouter } from './routes/documents/history'; // 历史版本。
import { searchRouter } from './routes/documents/search'; // 全文检索。
import { trashRouter } from './routes/documents/trash'; // 回收站。
import { uploadRouter } from './routes/storage/upload'; // 图片上传。
import { backupsRouter } from './routes/storage/backups'; // 备份与恢复。
import { tasksRouter } from './routes/tasks/tasks'; // 任务与清单。
import { remindersRouter } from './routes/tasks/reminders'; // 任务提醒。
import { lanRouter } from './routes/lan/lan'; // 局域网设置、网卡诊断与设备通讯录。
import { lanMessagesRouter } from './routes/lan/messages'; // 局域网会话、私聊消息与检索。
import { lanTransfersRouter } from './routes/lan/transfers'; // 局域网文件直传与状态机。
import { lanCollabRouter } from './routes/lan/collab'; // 局域网群聊、独立群发、广播与文件共享。
import { startLanDiscovery, stopLanDiscovery } from './services/lan/lanNetwork'; // 局域网 UDP 设备发现生命周期。

const app = express(); // 创建 Express 应用实例
const PORT = Number(process.env.API_PORT || 3001); // 后端 API 监听端口，默认 3001
app.use(express.json({ limit: '512mb' })); // 启用 JSON 请求体解析，放开大文件与高清原图上传上限。
app.use('/uploads', express.static(UPLOADS_DIR)); // 将 data/uploads 目录挂载为静态图片访问路由
app.use(healthRouter); // 挂载健康检查接口。
app.use(documentsRouter); // 挂载文档读写、排序与迁移接口。
app.use(historyRouter); // 挂载历史版本接口。
app.use(searchRouter); // 挂载全文检索接口。
app.use(trashRouter); // 挂载回收站接口。
app.use(uploadRouter); // 挂载图片上传接口。
app.use(backupsRouter); // 挂载备份与恢复接口。
app.use(tasksRouter); // 挂载任务与清单接口。
app.use(remindersRouter); // 挂载任务提醒接口。
app.use(lanRouter); // 挂载局域网设置、网卡诊断与设备通讯录接口。
app.use(lanMessagesRouter); // 挂载局域网会话、消息与历史检索接口。
app.use(lanTransfersRouter); // 挂载局域网文件直传任务接口。
app.use(lanCollabRouter); // 挂载局域网群聊、独立群发、广播与共享接口。

if (process.env.LARK_CLIENT_DIR) { // 仅桌面宿主显式指定时提供同源前端，保持开发代理行为。
  app.use(express.static(path.resolve(process.env.LARK_CLIENT_DIR))); // 从构建目录提供离线界面，不读取工作目录资源。
}

/**
 * 先初始化原生 SQLite 数据库引擎，再启动 Express 本地监听服务并注册优雅退出钩子（D06）
 */
export async function startServer(): Promise<Server> { // 无参数；初始化并返回监听句柄，数据库初始化失败时拒绝 Promise。
  await initDatabase(); // 加载并初始化原生 SQLite 3 数据库与表结构
  if (process.env.LARK_LAN_LOCAL_TEST === '1' && ['A', 'B'].includes(process.env.LARK_LAN_TEST_INSTANCE ?? '')) { // 正式启动不修改现有设置。
    updateLanSettings({ // 在发现开始前确保两端可辨认且默认保存到隔离目录。
      displayName: `本机测试 ${process.env.LARK_LAN_TEST_INSTANCE}`, // 通讯录中的 A/B 姓名。
      saveDir: path.resolve(getActiveDbPaths().dataDir, '..', 'received'), // 不使用用户的正式接收目录。
      status: 'online', // 每次开始测试先恢复在线，之后仍可手工测试隐身。
      autoDiscover: true, // 两端通过定向发现自动建立通讯录。
    });
  }
  let timer: ReturnType<typeof setInterval> | undefined; // 仅启用定时备份时持有计时器，停服前释放。
  const server = app.listen(PORT, '127.0.0.1', () => { // 仅监听本机回环地址保障单人本地隐私安全
    log('info', `服务已启动 http://127.0.0.1:${PORT}`); // 仅输出本地监听地址。
    timer = startBackupSchedule(); // 保存定时器句柄，关闭服务时统一释放。
    startLanDiscovery(); // 启动局域网 UDP 设备发现服务（端口冲突时自动降级，不影响文档与任务）。
  }); // 服务监听结束

  server.on('error', (error) => { // 监听端口绑定失败等服务错误，无返回值。
    log('error', '监听服务失败', error); // 保留端口占用等系统错误码。
    clearInterval(timer); // 停止后台备份。
    stopLanDiscovery(); // 停止局域网 UDP 发现监听。
    closeDatabase(); // 释放数据库连接。
    process.exitCode = 1; // 通知启动方服务异常。
  });

  server.once('close', () => { // 桌面宿主或验证脚本主动关闭 HTTP 服务时同步释放后台定时任务与局域网监听。
    clearInterval(timer); // 停止后台备份定时器。
    stopLanDiscovery(); // 关闭 UDP 发现、对端接收服务及投递队列定时器。
  });

  const shutdown = (signal: string): void => { // 定义优雅关闭函数（D06）
    clearInterval(timer); // 在数据库关闭前停止新任务。
    stopLanDiscovery(); // 关闭局域网 UDP 发现监听与定时器。
    log('info', `收到 ${signal}，正在关闭服务`); // 信号来自下方固定注册的系统事件。
    server.close(async () => { // 停止管理请求后再等待独立文件流关闭。
      await stopFileTransfers(); // 不让旧网络/磁盘回调访问已关闭数据库。
      closeDatabase(); // 关闭原生 SQLite 连接并清理 WAL 状态
      process.exit(0); // 正常退出
    }); // server.close 结束
  }; // shutdown 结束

  process.on('SIGINT', () => shutdown('SIGINT')); // 响应 Ctrl+C 中断信号
  process.on('SIGTERM', () => shutdown('SIGTERM')); // 响应终止信号
  return server; // 将服务生命周期交给桌面宿主或原有命令行信号管理。
} // 启动函数结束

if (process.env.LARK_DESKTOP !== '1') { // 桌面宿主显式启动服务，避免模块导入导致重复监听。
  /** error 为初始化异常；记录脱敏原因并设置失败退出码，不返回业务值。 */
  void startServer().catch((error: unknown) => { // 捕获数据库初始化异常，避免默认输出原始堆栈。
    log('error', '启动服务失败', error); // 记录脱敏原因供重启后排查。
    process.exitCode = 1; // 让调用方识别启动失败。
  });
}
