/** 在隐藏 Electron 窗口验证真实 sandbox preload 和 Chromium 文件拖入；只使用合成文件与隔离资料库。 */
const { app, BrowserWindow, ipcMain } = require('electron'); // 真实桌面宿主，不使用浏览器模拟桥。
const fs = require('node:fs'); // 创建并清理隔离合成文件。
const os = require('node:os'); // 系统临时目录。
const path = require('node:path'); // 定位刚构建的 preload 与后端。
const assert = require('node:assert/strict'); // 验证安全边界。
const { once } = require('node:events'); // 等待真正完成监听。

const root = process.env.LARK_LAN_VERIFY_ROOT || fs.mkdtempSync(path.join(os.tmpdir(), 'lark-electron-lan-')); // 启动器持有目录并在 Electron 完全退出后清理。
process.env.LARK_DESKTOP = '1'; // 由验证脚本显式管理后端。
process.env.LARK_DATA_DIR = path.join(root, 'data'); // 绝不打开真实资料库。
process.env.API_PORT = '0'; // 自动分配本机管理端口。
process.env.LARK_LAN_TCP_PORT = '0'; // 本测试只验证本机桥接，不向真实设备提供文件服务。
process.env.LARK_LAN_UDP_PORT = '0'; // 避免占用正式发现端口。
app.setPath('userData', path.join(root, 'profile')); // Electron 配置独立于用户正常实例。
let window; // 隐藏验证窗口，结束时销毁。
let server; // 本次后端句柄，清理时关闭。
let backend; // 刚构建的唯一服务模块。

/** event 为 IPC 来源；返回是否仅由当前验证主 frame 发起。 */
function validSender(event) {
  return event.senderFrame === window?.webContents.mainFrame; // 不允许子 frame 获取文件授权。
}

/** 无参数；执行真实桥接与拖入验证，失败抛错交统一清理。 */
async function verify() {
  backend = require('../.desktop-build/server.cjs'); // 使用生产打包的后端与导出。
  server = await backend.startServer(); // 创建隔离资料库。
  if (!server.listening) { // 等待系统端口真正可用。
    await once(server, 'listening'); // 错误向外传播。
  }
  const file = path.join(root, 'synthetic.txt'); // 本次唯一合成来源。
  fs.writeFileSync(file, 'desktop-transfer-test'); // 无用户资料。
  ipcMain.handle('desktop:authorize-selection', async (event) => { // event 为真实 preload 调用，自动化以固定合成文件替代人工选文件。
    assert.ok(validSender(event)); // 验证 frame 身份。
    return [await backend.authorizeSource(file)]; // 仍使用真实扫描与 token 颁发。
  });
  ipcMain.handle('desktop:release-sources', (event, tokens) => { // tokens 为取消确认的授权编号。
    assert.ok(validSender(event)); // 拒绝其他来源。
    backend.releaseSources(tokens); // 真实释放入口。
  });
  ipcMain.handle('desktop:authorize-drop', async (event, files) => { // files 必须来自 Chromium 实际文件拖入。
    assert.ok(validSender(event)); // frame 必须匹配。
    assert.deepEqual(files, [file]); // 验证 webUtils 获取真实原路径，而非页面对象伪造字符串。
    return [await backend.authorizeSource(files[0])]; // 真实授权。
  });
  window = new BrowserWindow({ // 隐藏窗口，不改变用户当前桌面。
    show: false, // 不弹出测试窗口。
    width: 400, // 固定拖入坐标范围。
    height: 300, // 固定视口高度。
    webPreferences: { preload: path.resolve('.desktop-build/preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false }, // 与正式安全选项一致。
  });
  await window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<section data-lan-drop="dm:test" ondragover="event.preventDefault()" style="position:fixed;inset:0">合成文件拖入验证</section>')); // 仅静态测试页面。
  const selection = await window.webContents.executeJavaScript('window.larkDesktop.chooseFilesForSend()'); // 调用真实 contextBridge 与 IPC。
  assert.equal(selection[0].name, 'synthetic.txt'); // 正确返回摘要。
  assert.ok(!JSON.stringify(selection).includes(root)); // 页面不获得绝对路径。
  await window.webContents.executeJavaScript('window.larkDesktop.releaseSources(' + JSON.stringify(selection.map((item) => item.sourceToken)) + ')'); // item 为刚获得的未绑定授权。
  await window.webContents.executeJavaScript('window.dropResult = null; window.releaseDrop = window.larkDesktop.onFileDrop((items, error, conversationId) => { window.dropResult = {items, error, conversationId}; }); void 0;'); // 注册真实监听，避免 executeJavaScript 尝试克隆返回的清理函数。
  window.webContents.debugger.attach('1.3'); // Chromium 调试接口仅作用于本测试隐藏窗口。
  const drag = { items: [], files: [file], dragOperationsMask: 1 }; // Chromium 原生文件拖入数据。
  await window.webContents.debugger.sendCommand('Input.dispatchDragEvent', { type: 'dragEnter', x: 100, y: 100, data: drag }); // 在受管区域开始文件拖入。
  await window.webContents.debugger.sendCommand('Input.dispatchDragEvent', { type: 'dragOver', x: 100, y: 100, data: drag }); // 允许目标接收。
  await window.webContents.debugger.sendCommand('Input.dispatchDragEvent', { type: 'drop', x: 100, y: 100, data: drag }); // 真实 File 留在 preload 世界解析。
  const drop = await window.webContents.executeJavaScript('new Promise((resolve, reject) => { const timer = setInterval(() => { if (window.dropResult) { clearInterval(timer); resolve(window.dropResult); } }, 20); setTimeout(() => { clearInterval(timer); reject(new Error("拖入超时")); }, 5000); })'); // 最多等待五秒扫描授权。
  assert.equal(drop.error, ''); // 原生路径解析成功。
  assert.equal(drop.items[0].name, 'synthetic.txt'); // 正确返回授权摘要。
  assert.equal(drop.conversationId, 'dm:test'); // 保留拖入时会话归属。
  assert.ok(!JSON.stringify(drop).includes(root)); // 跨桥结果不泄露路径。
  await window.webContents.executeJavaScript('window.releaseDrop()'); // 卸载真实监听。
  console.log('Electron 文件桥接验证通过：真实 sandbox preload、授权摘要、释放和 Chromium 文件拖入。'); // 无路径结果摘要。
}

/** 无参数；清理隐藏窗口和隔离服务，无返回值，验证失败时设置非零退出码。 */
app.whenReady().then(verify).catch((error) => { // error 为测试断言或运行环境错误。
  console.error(error); // 仅合成测试数据，提供失败诊断。
  process.exitCode = 1; // 保留失败结果。
}).finally(async () => { // 无参数清理回调，成功/失败都不残留服务。
  window?.destroy(); // 关闭隐藏窗口。
  if (server?.listening) { // 后端已启动才关闭。
    await new Promise((resolve) => server.close(resolve)); // resolve 为服务关闭回调。
  }
  await backend?.stopFileTransfers(); // 文件流关闭后才能关库。
  backend?.closeDatabase(); // 释放隔离 SQLite。
  // Electron 的 profile 句柄直到进程退出才完全释放，目录清理由外层 Node 启动器负责。
  app.exit(process.exitCode || 0); // 返回明确验证结果。
});
