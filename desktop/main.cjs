/** Electron 主进程：按 T02 独立数据目录布局启动内置服务、隔离浏览器权限并管理退出；不依赖系统 Node.js。 */
const { app, BrowserWindow, dialog } = require('electron'); // app 管理进程，BrowserWindow 承载界面，dialog 展示启动失败。
const path = require('node:path'); // 根据可执行文件位置解析资源与数据路径。
const { once } = require('node:events'); // 等待服务真正完成监听后再打开窗口。
const {
  resolvePortableLayout, // 解析 app/ 与同级 data/、backups/、userData/ 布局。
  ensurePortableDirectories, // 启动前确保独立数据目录存在。
  applyPortableEnv, // 将独立目录路径注入内置服务端环境变量。
} = require('./portablePaths.cjs'); // 引入便携路径解析模块。

const servicePort = '43187'; // 固定本机端口保证 localStorage 草稿与偏好在重启及迁移后保持同一源。
const portableLayout = resolvePortableLayout(app.getPath('exe'), process.env); // 计算便携根目录及同级独立数据目录。
let layoutInitError = null; // 记录便携目录初始化失败原因，待 Electron 就绪后弹窗提示。
try { // 提前确保 data/、data/uploads/、backups/、userData/ 目录已创建。
  ensurePortableDirectories(portableLayout); // 幂等创建用户数据目录。
} catch (error) { // 目录只读或权限不足时暂存错误，避免主进程未捕获崩溃。
  layoutInitError = error; // 留待 app.whenReady 后展示明确提示并退出。
}

app.setPath('userData', portableLayout.userDataDir); // 将 Chromium 配置、偏好及草稿保存在便携目录同级 userData/ 内。
process.env.LARK_DESKTOP = '1'; // 禁止服务模块导入时自动启动。
process.env.API_PORT = servicePort; // 与窗口访问地址使用同一固定端口。
applyPortableEnv(portableLayout, process.env); // 注入便携根目录、data/、backups/、userData/ 路径。
process.env.LARK_CLIENT_DIR = path.join(__dirname, 'client'); // 只提供随应用分发的前端资源。

let localServer; // 当前内置服务句柄，仅启动成功后赋值。
let mainWindow = null; // 当前主窗口句柄，用于重复启动时唤醒已有窗口。
let quitReady = false; // 标记服务已经关闭，防止重复拦截退出。

/** 无参数；在 Electron 就绪后启动服务和窗口，失败时提示并退出，不返回业务值。 */
async function startDesktop() {
  if (layoutInitError) { // 便携数据目录初始化失败时立即提示并安全退出。
    dialog.showErrorBox('启动失败', '无法创建或写入本地数据目录，请检查便携目录写入权限。'); // 展示可采取行动的原因。
    app.quit(); // 退出进程，不尝试写入系统默认目录。
    return; // 终止启动流程。
  }

  try { // 将数据库、监听与窗口初始化失败统一映射为可见提示。
    const { startServer } = require('./server.cjs'); // 在环境配置完成后加载内置后端。
    localServer = await startServer(); // 初始化数据库并获得服务句柄。
    if (!localServer.listening) { // 若异步初始化期间已完成监听，则无需再次等待事件。
      await once(localServer, 'listening'); // 端口占用会拒绝等待，禁止连接其他进程的资料库。
    }
    const applicationOrigin = `http://127.0.0.1:${servicePort}`; // 唯一允许的应用页面来源。
    mainWindow = new BrowserWindow({ // 创建原生编辑窗口。
      width: 1280, // 初始宽度，单位为逻辑像素。
      height: 840, // 初始高度，单位为逻辑像素。
      webPreferences: { // 界面保持普通网页权限。
        nodeIntegration: false, // 禁止文档内容访问 Node.js。
        contextIsolation: true, // 隔离页面脚本与宿主上下文。
        sandbox: true, // 启用 Chromium 渲染沙箱。
      },
    });
    mainWindow.setMenuBarVisibility(false); // 隐藏默认开发菜单。
    /** 无参数；窗口关闭后清空主窗口引用，避免悬空句柄。 */
    mainWindow.on('closed', () => {
      mainWindow = null; // 释放窗口引用。
    });
    /** 无参数；返回拒绝策略，防止文档内容创建额外窗口。 */
    mainWindow.webContents.setWindowOpenHandler(() => {
      return { action: 'deny' }; // 所有新窗口请求均拒绝。
    });
    /** event 为导航事件，url 为目标地址；阻止离开应用来源，无返回值。 */
    mainWindow.webContents.on('will-navigate', (event, url) => {
      if (new URL(url).origin !== applicationOrigin) { // 只允许同源导航。
        event.preventDefault(); // 外部内容不在应用窗口加载。
      }
    });
    await mainWindow.loadURL(applicationOrigin); // 加载本地完整离线界面。
  } catch { // 启动失败时不泄露用户路径或正文。
    dialog.showErrorBox('启动失败', '无法启动本地服务，请检查目录写入权限或端口 43187 是否被占用。'); // 展示可采取行动的原因。
    app.quit(); // 交给统一退出处理关闭已创建的服务。
  }
}

/** 无参数；最后一个窗口关闭后退出，草稿沿用既有浏览器存储恢复机制。 */
app.on('window-all-closed', () => {
  app.quit(); // Windows 便携版不在后台保留无窗口服务。
});

/** 无参数；重复启动同一实例时恢复并聚焦已有窗口。 */
app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) { // 窗口尚未创建或已销毁时直接返回。
    return; // 不执行恢复操作。
  }
  if (mainWindow.isMinimized()) { // 最小化状态先恢复窗口。
    mainWindow.restore(); // 还原窗口尺寸。
  }
  mainWindow.focus(); // 将主窗口置于前台。
});

/** event 为退出事件；首次退出等待在途 HTTP 请求完成，再关闭数据库，无返回值。 */
app.on('before-quit', (event) => {
  if (quitReady || !localServer?.listening) { // 尚未监听或已经完成关闭时允许退出。
    return; // 不重复执行资源清理。
  }
  event.preventDefault(); // 在数据库安全关闭前暂缓退出。
  /** 无参数；服务停止接收请求且在途请求结束后关闭连接并再次退出。 */
  localServer.close(() => {
    const { closeDatabase } = require('./server.cjs'); // 复用同一个打包模块中的数据库实例。
    closeDatabase(); // 正常关闭 SQLite 并完成 WAL 收尾。
    quitReady = true; // 下次退出直接放行。
    app.quit(); // 完成进程退出。
  });
  localServer.closeIdleConnections(); // 释放空闲 keep-alive 连接，避免等待浏览器连接超时。
});

if (app.requestSingleInstanceLock()) { // 同一便携程序只允许一个主进程管理资料库。
  void app.whenReady().then(startDesktop); // 等待 Electron 初始化后启动内置应用。
} else { // 已有实例时不启动第二个数据库连接。
  app.quit(); // 退出重复启动的进程。
}
