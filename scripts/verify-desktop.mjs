/** 桌面后端构建验证：按 T02 app/ 与同级独立数据目录布局验证同源资源、写入与重启；失败抛错，不接触真实数据。 */
import assert from 'node:assert/strict'; // 断言 HTTP 与数据库回读结果。
import { existsSync } from 'node:fs'; // 校验文件落盘位置是否符合 app/ 与 data/ 分离约束。
import { mkdtemp, rm } from 'node:fs/promises'; // 创建并释放隔离临时目录。
import { tmpdir } from 'node:os'; // 获取系统临时目录。
import path from 'node:path'; // 构造隔离文件与前端资源路径。
import { fileURLToPath } from 'node:url'; // 将构建模块位置转换成可加载路径。
import { createRequire } from 'node:module'; // 从 ESM 验证脚本加载 CommonJS 后端产物与便携路径模块。
import { once } from 'node:events'; // 等待监听和关闭事件，避免时间猜测。

const temporaryRoot = await mkdtemp(path.join(tmpdir(), 'lark-desktop-')); // 每次验证使用全新临时便携根目录。
const requireModule = createRequire(import.meta.url); // 为当前验证文件建立模块加载器。
const {
  resolvePortableLayout, // 解析 app/ 与同级 data/、backups/、userData/ 布局。
  ensurePortableDirectories, // 初始化独立用户目录。
  applyPortableEnv, // 注入便携目录环境变量。
} = requireModule('../.desktop-build/portablePaths.cjs'); // 加载刚构建的便携路径模块。

const simulatedExePath = path.join(temporaryRoot, 'app', 'Lark Lite Editor.exe'); // 模拟 T02 标准 app/ 内主程序路径。
const portableLayout = resolvePortableLayout(simulatedExePath, {}); // 计算独立数据目录布局。
assert.equal(portableLayout.portableRoot, temporaryRoot); // 确认识别为 app/ 上级便携根目录。
assert.equal(portableLayout.isAppSubdir, true); // 确认处于标准 app/ 分离布局。
ensurePortableDirectories(portableLayout); // 提前创建同级 data/、backups/、userData/ 目录。

process.env.LARK_DESKTOP = '1'; // 验证脚本显式管理后端启动。
process.env.API_PORT = '0'; // 系统分配空闲端口，不争用开发或桌面实例。
applyPortableEnv(portableLayout, process.env); // 将隔离目录注入内置后端环境变量。
process.env.LARK_BACKUP_MINUTES = '0'; // 禁止验证期间启动定时备份。
process.env.LARK_CLIENT_DIR = fileURLToPath(new URL('../.desktop-build/client', import.meta.url)); // 指向刚构建的离线前端。

const { startServer, closeDatabase } = requireModule('../.desktop-build/server.cjs'); // 分别取得服务启动与数据库关闭入口。
let currentServer; // 保存当前轮次的服务句柄，失败时仍能收尾。

/** 无参数；关闭当前监听并关闭同一数据库连接，返回完成 Promise，关闭失败时抛错。 */
async function stopServer() {
  if (currentServer?.listening) { // 只关闭仍在监听的实例。
    const closed = once(currentServer, 'close'); // 先订阅关闭事件，避免遗漏同步完成。
    currentServer.close(); // 停止新请求并等待在途请求完成。
    currentServer.closeIdleConnections(); // 释放 HTTP keep-alive 连接。
    await closed; // 确认所有请求结束再关闭数据库。
  }
  closeDatabase(); // 正常释放 SQLite 文件连接。
}

try { // 无论验证是否通过均关闭连接并清理临时资料。
  for (const round of [0, 1]) { // 第零轮写入，第一轮重开并核对持久化结果。
    currentServer = await startServer(); // 初始化同一隔离资料库并启动监听。
    if (!currentServer.listening) { // 已经监听时避免重复等待事件。
      await once(currentServer, 'listening'); // 等待真实监听完成。
    }
    const address = currentServer.address(); // 获取系统分配的实际监听地址。
    assert.ok(address && typeof address !== 'string'); // 确认是 TCP 服务而非管道。
    const origin = `http://127.0.0.1:${address.port}`; // 此轮请求只发往隔离服务。
    const page = await fetch(origin); // 直接请求构建后的离线首页。
    assert.match(await page.text(), /<div id="root">/); // 确认项目现有 Vue 根节点随离线首页提供。
    const health = await fetch(`${origin}/api/health`); // 核对数据库完整性。
    assert.equal((await health.json()).integrity, 'ok'); // 要求 SQLite 完整性检查成功。
    if (round === 0) { // 首轮通过原有 HTTP 契约创建持久化文档。
      const created = await fetch(`${origin}/api/docs`, { // 不绕过实际 API 调用链。
        method: 'POST', // 使用原有文档创建接口。
        headers: { 'Content-Type': 'application/json' }, // 声明 JSON 请求体。
        body: JSON.stringify({ id: 'desktop-smoke', title: '桌面验证', content: '<p>离线正文</p>' }), // 可回读的中文测试数据。
      });
      assert.ok(created.ok); // 创建失败时停止，保留明确断言。
    }
    const documentResponse = await fetch(`${origin}/api/docs/desktop-smoke`); // 首轮与重开后均读取已保存文档。
    const documentInfo = await documentResponse.json(); // 读取原有响应契约。
    assert.equal(documentInfo.doc.content, '<p>离线正文</p>'); // 核对正文未被空内容覆盖。
    assert.equal(existsSync(path.join(portableLayout.dataDir, 'lark_lite.db')), true); // 数据库落在同级 data/。
    assert.equal(existsSync(path.join(portableLayout.appDir, 'lark_lite.db')), false); // app/ 不混入数据库文件。
    await stopServer(); // 每轮正常关闭，验证 SQLite 可重新打开。
  }
  console.log('桌面后端验证通过：T02 独立数据目录、离线首页、API、完整性与重启回读。'); // 仅输出不含用户数据的结果。
} finally { // 断言失败也不残留服务或隔离资料。
  await stopServer(); // 释放所有仍存活资源。
  await rm(temporaryRoot, { recursive: true, force: true }); // 仅清理本脚本创建的系统临时目录。
}
