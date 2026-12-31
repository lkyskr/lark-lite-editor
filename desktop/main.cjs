/** Electron 主进程：按 T02 独立数据目录布局启动内置服务、提供系统托盘后台常驻、Windows 原生任务通知与点击唤醒；不依赖系统 Node.js。 */
const { app, BrowserWindow, Menu, Notification, Tray, dialog, shell, ipcMain, nativeImage, screen } = require('electron'); // screen 仅用于将本机测试 A/B 窗口并排显示。
const fs = require('node:fs'); // 检测内置图标文件是否存在。
const path = require('node:path'); // 根据可执行文件位置解析资源与数据路径。
const { once } = require('node:events'); // 等待服务真正完成监听后再打开窗口。
const {
  resolvePortableLayout, // 解析 app/ 与同级 data/、backups/、userData/ 布局。
  ensurePortableDirectories, // 启动前确保独立数据目录存在。
  applyPortableEnv, // 将独立目录路径注入内置服务端环境变量。
} = require('./portablePaths.cjs'); // 引入便携路径解析模块。

const { resolveLocalLanTest, applyLocalLanTest } = require('./localLanTest.cjs'); // 复用独立、可测试的 A/B 配置解析与注入。
const localLanTest = resolveLocalLanTest(process.argv, app.getPath('exe'), process.env); // 只有显式 --lan-test=A/B 才开启隔离模式。
if (localLanTest) { // 在解析便携路径及请求单实例锁之前完成隔离。
  applyLocalLanTest(localLanTest, process.env); // 忽略继承的真实库、配置与备份路径。
} else {
  delete process.env.LARK_LAN_LOCAL_TEST; // 普通启动不因继承的标记误入回环测试模式。
}
const SERVICE_PORT = localLanTest ? String(localLanTest.apiPort) : '43187'; // 正式端口不变；A/B 各自使用稳定的隔离页面源。
const CHANNEL_NOTIFY_TASK = 'desktop:notify-task'; // 渲染进程请求发送系统通知的 IPC 通道名。
const CHANNEL_FOCUS_WINDOW = 'desktop:focus-window'; // 渲染进程请求唤醒窗口的 IPC 通道名。
const CHANNEL_FOCUS_TASK = 'desktop:focus-task'; // 主进程回传点击通知定位任务的 IPC 通道名。
const portableLayout = resolvePortableLayout(app.getPath('exe'), process.env); // 计算便携根目录及同级独立数据目录。
let layoutInitError = null; // 记录便携目录初始化失败原因，待 Electron 就绪后弹窗提示。
try { // 提前确保 data/、data/uploads/、backups/、userData/ 目录已创建。
  ensurePortableDirectories(portableLayout); // 幂等创建用户数据目录。
} catch (error) { // 目录只读或权限不足时暂存错误，避免主进程未捕获崩溃。
  layoutInitError = error; // 留待 app.whenReady 后展示明确提示并退出。
}

app.setPath('userData', portableLayout.userDataDir); // 将 Chromium 配置、偏好及草稿保存在便携目录同级 userData/ 内。
process.env.LARK_DESKTOP = '1'; // 禁止服务模块导入时自动启动。
process.env.API_PORT = SERVICE_PORT; // 与窗口访问地址使用同一固定端口。
applyPortableEnv(portableLayout, process.env); // 注入便携根目录、data/、backups/、userData/ 路径。
process.env.LARK_CLIENT_DIR = path.join(__dirname, 'client'); // 只提供随应用分发的前端资源。

let localServer = null; // 当前内置服务句柄，仅启动成功后赋值。
let mainWindow = null; // 当前主窗口句柄，用于重复启动、托盘恢复与点击通知唤醒。
let pendingNudge = null; // 页面尚未就绪时暂存最新震动的 conversationId/messageId，只保留当前运行期间收到的实时提醒。
let nudgeRendererReady = false; // 工作区注册全局监听后才投递，页面重载时重新握手。
let stopNudgeSubscription = null; // 当前桌面宿主拥有的服务订阅，退出时解除。
let appTray = null; // 系统托盘实例句柄，负责关窗后后台常驻与托盘菜单交互。
let appIcon = null; // 复用的应用与托盘图标对象。
let isQuitting = false; // 标记用户是否明确选择彻底退出，用于区分“关窗隐藏到托盘”与“真正退出”。
let quitReady = false; // 标记服务已经关闭，防止重复拦截退出。
let hasShownTrayHint = false; // 记录本次启动是否已提示过“已最小化到系统托盘”，避免每次关窗都打扰。
let lastBalloonTaskPayload = null; // 记录最近一次托盘气泡兜底通知对应的任务载荷，供点击气泡时定位。
const activeNotifications = new Set(); // 持有活跃的原生 Notification 实例，防止 V8 提前回收导致点击事件失效。

/**
 * 加载桌面端应用图标（通过读入 Buffer 解码，规避 app.asar 虚拟路径在 Windows 原生 API 中加载失败的问题）。
 * @returns {import('electron').NativeImage} 可用于窗口、托盘与系统通知的图像对象。
 */
function loadAppIcon() {
  const iconPath = path.join(__dirname, 'icon.png'); // 定位打包同目录下的应用图标。
  if (fs.existsSync(iconPath)) { // 图标文件存在时读入原始字节流。
    try { // 容错读取并解码 PNG 图像。
      const iconBuffer = fs.readFileSync(iconPath); // 直接读取字节流避免 asar 路径兼容问题。
      const loaded = nativeImage.createFromBuffer(iconBuffer); // 从内存缓冲区解码图像。
      if (!loaded.isEmpty()) { // 确认图像解码有效。
        return loaded; // 返回有效图标。
      }
    } catch { // 读取失败时回退空图像。
      // 忽略图标读取异常并走兜底。
    }
  }
  return nativeImage.createEmpty(); // 兜底返回空图像，避免托盘初始化抛错。
}

/**
 * 从外部通知载荷中提取可安全透传的任务定位信息。
 * @param {unknown} rawPayload 原始通知载荷。
 * @returns {{ taskId: string; planVersion?: number } | null} 存在任务 ID 时返回定位对象，否则返回 null。
 */
function extractTaskFocusPayload(rawPayload) {
  if (!rawPayload || typeof rawPayload !== 'object') { // 非对象直接返回 null。
    return null; // 无可定位任务。
  }
  if (typeof rawPayload.taskId !== 'string' || !rawPayload.taskId.trim()) { // 缺少有效任务 ID 时不定位。
    return null; // 无可定位任务。
  }
  const focusPayload = { // 组装任务定位载荷。
    taskId: rawPayload.taskId.trim(), // 目标任务 ID。
  };
  if (typeof rawPayload.planVersion === 'number' && Number.isFinite(rawPayload.planVersion)) { // 存在合法版本号时附带。
    focusPayload.planVersion = Math.floor(rawPayload.planVersion); // 取整写入。
  }
  return focusPayload; // 返回任务定位信息。
}

/**
 * 恢复、显示并强制置顶主窗口；如传入任务定位载荷，则同步通知前端切到任务模块并定位该任务。
 * @param {{ taskId: string; planVersion?: number } | null} [taskFocusPayload] 可选的任务定位载荷。
 * @returns {void}
 */
function restoreAndFocusMainWindow(taskFocusPayload = null) {
  if (!mainWindow || mainWindow.isDestroyed()) { // 窗口尚未创建或已销毁时直接返回。
    return; // 不执行恢复操作。
  }
  if (!mainWindow.isVisible()) { // 从托盘隐藏状态恢复可见。
    mainWindow.show(); // 显示主窗口。
  }
  if (mainWindow.isMinimized()) { // 从任务栏最小化状态还原。
    mainWindow.restore(); // 还原窗口尺寸。
  }
  mainWindow.setAlwaysOnTop(true); // 短暂置顶突破 Windows 后台窗口抢焦点限制。
  mainWindow.focus(); // 将主窗口聚焦到最前。
  mainWindow.setAlwaysOnTop(false); // 立即取消置顶，恢复正常窗口层级。
  mainWindow.flashFrame(false); // 唤醒后清除任务栏闪烁高亮。
  if (taskFocusPayload?.taskId && !mainWindow.webContents.isDestroyed()) { // 携带任务 ID 时通知前端定位。
    mainWindow.webContents.send(CHANNEL_FOCUS_TASK, taskFocusPayload); // 派发任务定位事件。
  }
}

/** 无参数；将本次运行中待处理的最新震动交给已就绪工作区，并恢复聚焦窗口；无返回值，不读取历史。 */
function deliverPendingNudge() {
  if (!pendingNudge || !nudgeRendererReady || !mainWindow || mainWindow.isDestroyed()) { // 启动或重载期间等待工作区完成订阅。
    return; // 保留最新实时提醒，避免事件发送给尚未监听的页面。
  }
  const payload = pendingNudge; // 取走最新的会话编号和消息编号。
  pendingNudge = null; // 发送前消费，避免重复就绪事件重放同一提醒。
  restoreAndFocusMainWindow(); // 复用托盘、最小化和后台窗口的现有唤起逻辑。
  mainWindow.webContents.send('desktop:received-nudge', payload); // 不传正文或磁盘路径，由前端读取真实会话。
}

/**
 * 使用 Windows 系统托盘通知发送系统级弹窗（免安装便携版无需开始菜单快捷方式或注册表 AUMID 即可在通知中心稳定弹出）。
 * @param {{ title: string; body: string }} content 通知标题与正文。
 * @param {{ taskId: string; planVersion?: number } | null} taskFocusPayload 点击后需要定位的任务载荷。
 * @returns {boolean} 是否成功调用托盘系统通知接口。
 */
function showWindowsTrayNotification(content, taskFocusPayload) {
  if (process.platform !== 'win32' || !appTray || appTray.isDestroyed()) { // 非 Windows 或无可用托盘时返回 false。
    return false; // 无法通过托盘发送。
  }
  const hasCustomIcon = Boolean(appIcon && !appIcon.isEmpty()); // 判断是否具备有效自定义图标。
  const normalizedContent = content.body || '你有一条到期的任务提醒'; // Windows 气泡正文不能为空串。
  try { // 调用 Win32 Shell 托盘通知，在 Win10/11 上由系统通知中心原生渲染为 Toast 卡片。
    lastBalloonTaskPayload = taskFocusPayload; // 记录关联的任务载荷供点击通知时定位。
    appTray.displayBalloon({ // 派发系统级托盘通知。
      iconType: hasCustomIcon ? 'custom' : 'info', // 显式声明自定义图标类型，避免图标参数被忽略。
      icon: hasCustomIcon ? appIcon : undefined, // 附带解码后的内存图标。
      title: content.title, // 系统通知主标题。
      content: normalizedContent, // 系统通知正文。
      noSound: false, // 播放系统默认提醒音效。
      respectQuietTime: false, // 到期提醒尽量即时触达。
    });
    return true; // 派发成功。
  } catch { // 自定义图标模式异常时降级为纯系统 info 图标重试一次。
    try { // 二次兜底调用。
      lastBalloonTaskPayload = taskFocusPayload; // 保留点击定位信息。
      appTray.displayBalloon({ // 使用内置 info 图标保证弹出。
        iconType: 'info', // 系统内置信息图标。
        title: content.title, // 通知标题。
        content: normalizedContent, // 通知正文。
        noSound: false, // 播放系统提示音。
        respectQuietTime: false, // 即时提醒。
      });
      return true; // 兜底派发成功。
    } catch { // 极端系统策略拒绝时返回失败。
      return false; // 返回失败状态。
    }
  }
}

/**
 * 通过主进程发送 Windows 系统级任务通知。
 * Windows 免安装便携版无开始菜单 AUMID 快捷方式，WinRT Notification 易被系统静默丢弃，因此 Windows 优先走托盘系统通知通道。
 * @param {unknown} rawPayload 渲染进程传入的通知数据。
 * @returns {boolean} 是否已成功向操作系统提交系统通知。
 */
function dispatchSystemNotification(rawPayload) {
  const source = rawPayload && typeof rawPayload === 'object' ? rawPayload : {}; // 规范化输入对象。
  const title = typeof source.title === 'string' && source.title.trim() ? source.title.trim().slice(0, 120) : '任务提醒'; // 清洗标题。
  const body = typeof source.body === 'string' ? source.body.trim().slice(0, 300) : ''; // 清洗正文。
  const taskFocusPayload = extractTaskFocusPayload(source); // 提取可选的任务定位信息。

  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isFocused()) { // 窗口可见但被其他软件遮挡时闪烁任务栏图标。
    mainWindow.flashFrame(true); // 提示用户有到期提醒。
  }

  if (process.platform === 'win32') { // Windows 便携版优先走不依赖 AUMID 快捷方式的托盘系统通知。
    const sentByTray = showWindowsTrayNotification({ title, body }, taskFocusPayload); // 通过托盘向 Windows 通知中心派发。
    if (sentByTray) { // 派发成功直接返回。
      return true; // 已送达系统通知中心。
    }
  }

  if (Notification.isSupported()) { // 非 Windows 平台或托盘不可用时使用 Electron 原生 Notification。
    try { // 容错创建并展示原生通知。
      const notification = new Notification({ // 构造原生系统通知实例。
        title, // 通知主标题。
        body: body || '你有一条到期的任务提醒', // 通知正文。
        icon: appIcon && !appIcon.isEmpty() ? appIcon : undefined, // 附带应用图标。
        silent: false, // 播放系统默认提醒音效。
      });
      activeNotifications.add(notification); // 持有引用防止点击事件前被回收。

      /** 无参数；点击系统通知时唤醒窗口并定位任务，无返回值。 */
      notification.on('click', () => {
        activeNotifications.delete(notification); // 清理通知引用。
        restoreAndFocusMainWindow(taskFocusPayload); // 唤醒主窗口并跳转到对应任务。
      });
      /** 无参数；通知关闭后释放对象引用，无返回值。 */
      notification.on('close', () => {
        activeNotifications.delete(notification); // 释放引用避免集合累积。
      });
      /** 无参数；派发失败时清理引用，无返回值。 */
      notification.on('failed', () => {
        activeNotifications.delete(notification); // 释放失败通知引用。
      });

      notification.show(); // 展示通知。
      return true; // 已成功派发。
    } catch { // 创建异常返回失败。
      return false; // 交由前端兜底。
    }
  }

  return false; // 环境不支持系统通知。
}

/**
 * 创建 Windows 系统托盘图标及右键菜单，支持单击/双击唤起窗口与彻底退出程序。
 * @returns {void}
 */
function setupSystemTray() {
  if (appTray && !appTray.isDestroyed()) { // 已存在有效托盘时跳过重复创建。
    return; // 保持单托盘图标。
  }
  appTray = new Tray(appIcon || loadAppIcon()); // 使用应用图标初始化系统托盘。
  appTray.setToolTip(localLanTest ? `flyNote飞笺 · 本机测试 ${localLanTest.slot}` : 'flyNote飞笺（后台运行中）'); // 测试托盘标明槽位，正式文案不变。

  const trayMenu = Menu.buildFromTemplate([ // 构造托盘右键菜单。
    {
      label: '打开主窗口', // 菜单项：恢复主窗口。
      click: () => { // 点击立即恢复并置顶窗口。
        restoreAndFocusMainWindow(null); // 唤起主窗口。
      },
    },
    { type: 'separator' }, // 分隔线。
    {
      label: '彻底退出', // 菜单项：真正退出应用并停止后台服务。
      click: () => { // 标记退出意图后触发应用关闭。
        isQuitting = true; // 允许窗口直接关闭不再隐藏到托盘。
        app.quit(); // 触发 before-quit 优雅停服与关闭数据库。
      },
    },
  ]);
  appTray.setContextMenu(trayMenu); // 绑定右键菜单。

  /** 无参数；单击托盘图标立即恢复并聚焦主窗口，无返回值。 */
  appTray.on('click', () => {
    restoreAndFocusMainWindow(null); // 恢复主窗口。
  });
  /** 无参数；双击托盘图标立即恢复并聚焦主窗口，无返回值。 */
  appTray.on('double-click', () => {
    restoreAndFocusMainWindow(null); // 恢复主窗口。
  });
  /** 无参数；点击托盘气泡通知时唤醒窗口并定位最近一次兜底通知关联的任务，无返回值。 */
  appTray.on('balloon-click', () => {
    const targetPayload = lastBalloonTaskPayload; // 读取关联任务载荷。
    lastBalloonTaskPayload = null; // 消费后清空避免重复定位。
    restoreAndFocusMainWindow(targetPayload); // 唤醒主窗口并定位任务。
  });
}

/**
 * 注册桌面端主进程 IPC 处理程序（系统通知派发与窗口唤醒）。
 * @returns {void}
 */
function registerDesktopIpcHandlers() {
  ipcMain.removeHandler(CHANNEL_NOTIFY_TASK); // 防止重复注册抛错。
  ipcMain.removeHandler(CHANNEL_FOCUS_WINDOW); // 防止重复注册抛错。

  /** _event 为 IPC 调用上下文，payload 为通知数据；返回系统通知是否成功派发。 */
  ipcMain.handle(CHANNEL_NOTIFY_TASK, (_event, payload) => {
    return dispatchSystemNotification(payload); // 调用主进程原生通知派发。
  });

  /** 无参数；应渲染进程请求恢复并置顶主窗口，无返回值。 */
  ipcMain.handle(CHANNEL_FOCUS_WINDOW, () => {
    restoreAndFocusMainWindow(null); // 恢复并置顶主窗口。
  });
}

/** 无参数；在 Electron 就绪后启动服务、系统托盘和窗口，失败时提示并退出，不返回业务值。 */
async function startDesktop() {
  if (layoutInitError) { // 便携数据目录初始化失败时立即提示并安全退出。
    if (!localLanTest?.hidden) { // 隐藏验证由启动器报告失败，不阻塞于系统弹窗。
      dialog.showErrorBox('启动失败', '无法创建或写入本地数据目录，请检查便携目录写入权限。'); // 展示可采取行动的原因。
    }
    process.exitCode = 1; // 让启动器识别目录权限失败。
    isQuitting = true; // 标记允许直接退出。
    app.quit(); // 退出进程，不尝试写入系统默认目录。
    return; // 终止启动流程。
  }

  try { // 将数据库、监听与窗口初始化失败统一映射为可见提示。
    appIcon = loadAppIcon(); // 加载应用图标供窗口、托盘与通知复用。
    registerDesktopIpcHandlers(); // 注册渲染进程通信接口。

    const { startServer, onReceivedNudge } = require('./server.cjs'); // 在环境配置完成后加载同一内置服务实例及实时震动订阅。
    /** message 为首次落库且本机允许接收的对端震动；无返回值，暂存目标并尝试唤起已就绪界面。 */
    stopNudgeSubscription = onReceivedNudge((message) => {
      pendingNudge = { conversationId: message.conversationId, messageId: message.id }; // 只保留定位所需的两个稳定编号。
      deliverPendingNudge(); // 页面未就绪时由后续握手补发，已就绪时立即恢复窗口。
    });
    localServer = await startServer(); // 初始化数据库并获得服务句柄。
    if (!localServer.listening) { // 若异步初始化期间已完成监听，则无需再次等待事件。
      await once(localServer, 'listening'); // 端口占用会拒绝等待，禁止连接其他进程的资料库。
    }
    const applicationOrigin = `http://127.0.0.1:${servicePortOrDefault()}`; // 唯一允许的应用页面来源。
    /** event 为 IPC 来源；返回是否正式主 frame，无副作用。 */
    function isFileSender(event) {
      return event.senderFrame === mainWindow?.webContents.mainFrame && event.senderFrame?.url.startsWith(applicationOrigin + '/'); // 不接受其他页面。
    }
    /** event 为来源，mode 为 files/folder；返回安全授权摘要，取消为空数组。 */
    ipcMain.handle('desktop:authorize-selection', async (event, mode) => {
      if (!isFileSender(event) || !['files', 'folder'].includes(mode)) { // 不接受页面路径。
        throw new Error('不允许的文件选择请求'); // 拒绝越权。
      }
      const result = await dialog.showOpenDialog(mainWindow, { properties: mode === 'folder' ? ['openDirectory'] : ['openFile', 'multiSelections'] }); // 原生选择授权。
      try {
        return await Promise.all(result.filePaths.map((selectedPath) => require('./server.cjs').authorizeSource(selectedPath))); // selectedPath 为系统返回路径。
      } catch {
        throw new Error('无法授权所选文件，请检查名称、权限和链接'); // 不泄露磁盘路径。
      }
    });
    /** event 为来源，paths 为 preload 原生 drop 路径；返回授权摘要，错误不含路径。 */
    ipcMain.handle('desktop:authorize-drop', async (event, paths) => {
      if (!isFileSender(event) || !Array.isArray(paths) || paths.length > 200 || !paths.every((item) => typeof item === 'string' && path.isAbsolute(item))) { // item 为可信 preload 解析的路径。
        throw new Error('不允许的拖入请求'); // 页面不暴露该 IPC。
      }
      try {
        return await Promise.all(paths.map((selectedPath) => require('./server.cjs').authorizeSource(selectedPath))); // selectedPath 为真实 File 路径。
      } catch {
        throw new Error('无法授权拖入内容，请使用选择器重试'); // 安全提示。
      }
    });
    /** event 为来源，tokens 为取消确认的令牌；无返回值，不删除任何文件。 */
    ipcMain.handle('desktop:release-sources', (event, tokens) => {
      if (isFileSender(event) && Array.isArray(tokens) && tokens.every((token) => typeof token === 'string')) { // token 为随机授权编号。
        require('./server.cjs').releaseSources(tokens); // 仅释放未绑定令牌。
      }
    });
    mainWindow = new BrowserWindow({ // 创建原生编辑窗口。
      title: localLanTest ? `flyNote飞笺 · 本机测试 ${localLanTest.slot}` : 'flyNote飞笺', // 标明 A/B，避免选错发送端。
      show: !localLanTest?.hidden, // 人工测试默认显示；自动化只在显式测试模式下隐藏窗口。
      width: 1280, // 初始宽度，单位为逻辑像素。
      height: 840, // 初始高度，单位为逻辑像素。
      icon: appIcon && !appIcon.isEmpty() ? appIcon : undefined, // 设置窗口任务栏图标。
      webPreferences: { // 界面保持普通网页安全沙箱，同时注入受限预加载桥接。
        preload: path.join(__dirname, 'preload.cjs'), // 注入系统通知与窗口唤醒预加载脚本。
        nodeIntegration: false, // 禁止文档内容访问 Node.js。
        contextIsolation: true, // 隔离页面脚本与宿主上下文。
        sandbox: true, // 启用 Chromium 渲染沙箱。
        backgroundThrottling: false, // 禁止隐藏到托盘或最小化后挂起提醒轮询定时器。
      },
    });
    mainWindow.setMenuBarVisibility(false); // 隐藏默认开发菜单。
    /** 无参数加载事件回调；页面刷新后需重新注册全局监听，避免丢失启动期间的震动。 */
    mainWindow.webContents.on('did-start-loading', () => {
      nudgeRendererReady = false; // 新页面完成初始化后再消费待处理提醒。
    });
    /** event 为就绪消息来源；只接受当前可信主页面，无返回值，补发实时暂存提醒。 */
    ipcMain.on('desktop:nudge-ready', (event) => {
      if (isFileSender(event)) { // 不接受其它窗口或外部页面的就绪声明。
        nudgeRendererReady = true; // 工作区监听已经安装。
        deliverPendingNudge(); // 消费启动或重载期间的最新实时震动。
      }
    });
    if (localLanTest) { // 仅测试实例需要并排布局和明确的标题。
      const area = screen.getPrimaryDisplay().workArea; // 主显示器可用区域，保留系统任务栏。
      const width = Math.floor(area.width / 2); // 每个窗口占可用区域的一半。
      mainWindow.setBounds({ // 两个实例使用相邻、不重叠的位置。
        x: area.x + (localLanTest.slot === 'A' ? 0 : width), // A 在左侧，B 在右侧。
        y: area.y, // 两端顶部对齐。
        width, // 固定为半屏宽度。
        height: area.height, // 不覆盖系统任务栏。
      });
      /** event 为网页标题事件，title 为页面原始标题；保留 A/B 前缀，无返回值。 */
      mainWindow.on('page-title-updated', (event, title) => {
        event.preventDefault(); // 防止页面标题覆盖测试槽位。
        mainWindow?.setTitle(`[本机测试 ${localLanTest.slot}] ${title}`); // 切换页面后仍能辨认 A/B。
      });
    }

    // completedDownloads 将当前窗口下载名称映射到系统最终保存位置，仅本次运行有效。
    const completedDownloads = new Map();
    // event 为下载事件，item 为系统下载任务，source 为发起窗口，仅记录本窗口成功下载的文件。
    mainWindow.webContents.session.on('will-download', (_event, item, source) => {
      if (source !== mainWindow?.webContents) { // 忽略无关窗口。
        return; // 不处理其他来源的下载。
      }
      const name = item.getFilename(); // 保存重命名前的文件名以匹配前端记录。
      // state 表示完成、取消或中断，只有完成才登记最终路径。
      item.once('done', (_doneEvent, state) => {
        if (state === 'completed') { // 取消或失败不得标记成功。
          completedDownloads.set(name, item.getSavePath()); // 使用系统确认的实际路径。
        }
      });
    });
    // event 为调用方身份，返回所选目录或空串，原生对话框错误向上传递。
    ipcMain.handle('desktop:choose-folder', async (event) => {
      if (event.senderFrame !== mainWindow?.webContents.mainFrame || new URL(event.senderFrame.url).origin !== applicationOrigin) { // 只允许本机正式页面。
        return ''; // 拒绝其它来源。
      }
      const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory', 'createDirectory'] }); // 仅选目录。
      return result.filePaths[0] ?? ''; // 取消时不改原值。
    });
    // event 为调用窗口，name 为原下载名，返回是否在系统中定位文件。
    ipcMain.handle('desktop:reveal-download', (event, name) => {
      const saved = completedDownloads.get(name); // 不把来自页面的字符串直接交给系统。
      if (event.senderFrame !== mainWindow?.webContents.mainFrame || !saved || !fs.existsSync(saved)) { // 验证记录和来源。
        return false; // 文件尚未完成或已移走。
      }
      shell.showItemInFolder(saved); // 使用资源管理器选中本次下载。
      return true; // 通知页面已发起定位。
    });
    /** event 为调用来源，id 为本机已完成传输编号；返回是否定位成功，不执行文件，异常交由页面提示。 */
    ipcMain.handle('desktop:reveal-transfer', (event, id) => {
      if (!isFileSender(event) || typeof id !== 'string' || !id || id.length > 200) { // 仅允许当前可信主页面提交任务编号。
        return false; // 不接受页面传来的路径或其它来源请求。
      }
      const service = require('./server.cjs'); // 复用本机服务及同一数据库连接。
      const target = service.getCompletedTransferLocation(id); // 重新读取真实完成记录，发送端原文件与接收端保存文件分开处理。
      if (typeof target !== 'string' || !path.isAbsolute(target) || !fs.existsSync(target)) { // 文件移走、删除或历史记录无路径时拒绝。
        return false; // 页面给出可理解的失败提示。
      }
      shell.showItemInFolder(target); // 真正唤起系统文件管理器并选中目标，不运行可执行文件。
      return true; // 表示已向系统发起定位。
    });
    setupSystemTray(); // 初始化系统托盘图标与右键退出菜单。

    /** event 为窗口关闭事件；非主动退出时隐藏到系统托盘以保持任务提醒持续运行，无返回值。 */
    mainWindow.on('close', (event) => {
      if (localLanTest) { // 测试时关窗表示退出该端，便于手工测试离线/重连。
        isQuitting = true; // 触发统一退出流程，不隐藏至托盘。
      }
      if (isQuitting) { // 托盘选择“彻底退出”或系统关机时正常放行关闭。
        return; // 允许窗口销毁。
      }
      event.preventDefault(); // 拦截默认关闭动作。
      mainWindow.hide(); // 隐藏主窗口至右下角系统托盘。
      if (!hasShownTrayHint && process.platform === 'win32' && appTray && !appTray.isDestroyed()) { // 首次隐藏给出一次温和提示。
        hasShownTrayHint = true; // 后续关窗不再重复弹出气泡。
        showWindowsTrayNotification( // 复用统一的 Windows 托盘系统通知通道。
          {
            title: 'flyNote飞笺 已最小化到托盘', // 提示标题。
            body: '任务到期将继续通过 Windows 系统通知提醒，右键托盘图标可彻底退出。', // 提示正文。
          },
          null, // 此提示不关联具体任务。
        );
      }
    });

    /** 无参数；窗口重新获得焦点时清除任务栏闪烁高亮，无返回值。 */
    mainWindow.on('focus', () => {
      mainWindow.flashFrame(false); // 停止任务栏闪烁。
    });

    /** 无参数；窗口真正销毁后清空主窗口引用，避免悬空句柄。 */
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
    if (localLanTest && process.send) { // 启动器通过专用子进程 IPC 等待实际页面就绪。
      process.send({ // 仅发送测试生命周期信息，不提供远程管理接口。
        type: 'lan-test:ready', // A/B 页面和本机服务均已启动。
        slot: localLanTest.slot, // 对应的测试槽位。
        apiPort: localLanTest.apiPort, // 启动器可在回环地址核对服务。
      });
    }
  } catch { // 启动失败时不泄露用户路径或正文。
    if (!localLanTest?.hidden) { // 隐藏自动验证不得被系统对话框阻塞。
      dialog.showErrorBox('启动失败', `无法启动本地服务，请检查目录写入权限或端口 ${SERVICE_PORT} 是否被占用。`); // 显示当前实例实际端口。
    }
    process.exitCode = 1; // 启动器能识别失败并清理另一测试窗口。
    isQuitting = true; // 启动失败时允许直接退出。
    app.quit(); // 交给统一退出处理关闭已创建的服务。
  }
}

/**
 * 返回桌面端内置服务的监听端口字符串。
 * @returns {string} 正式版固定端口，或显式测试实例对应的隔离端口。
 */
function servicePortOrDefault() {
  return SERVICE_PORT; // 页面地址、IPC 来源校验与实际监听端口保持一致。
}

/** 无参数；仅在主动退出时结束应用，常规关窗后由系统托盘保持后台常驻。 */
app.on('window-all-closed', () => {
  if (isQuitting) { // 仅确认彻底退出时才结束主进程。
    app.quit(); // 退出进程。
  }
});

/** 无参数；重复启动同一实例时从托盘或后台恢复并聚焦已有窗口。 */
app.on('second-instance', () => {
  restoreAndFocusMainWindow(null); // 恢复并置顶已有主窗口。
});

/** event 为退出事件；标记退出状态、销毁托盘、等待在途 HTTP 请求完成，再关闭数据库，无返回值。 */
app.on('before-quit', (event) => {
  stopNudgeSubscription?.(); // 退出后不再接收新的唤起请求。
  stopNudgeSubscription = null; // 释放订阅句柄，重复退出不会再次清理。
  pendingNudge = null; // 正常退出丢弃内存提醒，重启不重播历史。
  isQuitting = true; // 无论来自托盘菜单还是系统关机，均放行窗口关闭。
  if (appTray && !appTray.isDestroyed()) { // 退出时销毁系统托盘图标防止任务栏残留幽灵图标。
    appTray.destroy(); // 销毁托盘图标。
    appTray = null; // 置空托盘句柄。
  }
  if (quitReady || !localServer?.listening) { // 尚未监听或已经完成关闭时允许退出。
    return; // 不重复执行资源清理。
  }
  event.preventDefault(); // 在数据库安全关闭前暂缓退出。
  /** 无参数；服务停止接收请求且在途请求结束后关闭连接并再次退出。 */
  localServer.close(async () => {
    const { closeDatabase, stopFileTransfers } = require('./server.cjs'); // 复用打包实例。
    await stopFileTransfers(); // 关库前等待独立文件流关闭。
    closeDatabase(); // 正常关闭 SQLite 并完成 WAL 收尾。
    quitReady = true; // 下次退出直接放行。
    app.quit(); // 完成进程退出。
  });
  localServer.closeIdleConnections(); // 释放空闲 keep-alive 连接，避免等待浏览器连接超时。
});

if (localLanTest) { // 子进程 IPC 仅在显式测试模式下接收启动器退出请求。
  /** message 为启动器消息；仅支持固定退出指令和本测试窗口的状态验收，无返回值，不操作其它实例或任意资源。 */
  process.on('message', (message) => {
    if (message === 'lan-test:quit') { // 固定退出指令仍走已有正常清理流程。
      app.quit(); // 复用等待文件流关闭的退出流程。
    }
    if (message?.type === 'lan-test:window' && ['state', 'hide', 'minimize'].includes(message.action) && mainWindow && !mainWindow.isDestroyed()) { // 仅显式测试子进程的父进程通道能控制测试窗口。
      if (message.action === 'hide') { // 模拟正式版关闭到托盘，不退出测试实例。
        mainWindow.hide(); // 只隐藏当前测试子进程自己的窗口。
      }
      if (message.action === 'minimize') { // 模拟用户把接收窗口最小化。
        mainWindow.minimize(); // 使用原生窗口状态，而非伪造页面可见性。
      }
      process.send?.({ // 仅回传本窗口状态供真实验收，不暴露页面或网络管理接口。
        type: 'lan-test:window-state', // 固定测试响应类型。
        requestId: message.requestId, // 关联当前父进程的观察请求。
        visible: mainWindow.isVisible(), // 是否真正恢复为系统可见窗口。
        minimized: mainWindow.isMinimized(), // 是否仍在任务栏最小化。
        focused: mainWindow.isFocused(), // 是否获得系统焦点，供实测记录。
      });
    }
  });
}

if (app.requestSingleInstanceLock()) { // A/B 的 userData 已隔离，同一槽位仍禁止重复打开；正式单实例规则不变。
  void app.whenReady().then(startDesktop); // 等待 Electron 初始化后启动内置应用。
} else { // 已有实例时不启动第二个数据库连接。
  app.quit(); // 退出重复启动的进程。
}
