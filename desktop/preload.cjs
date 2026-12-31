/** Electron 预加载桥接脚本：在 contextIsolation 与 sandbox 开启下仅暴露受限的系统通知、文件夹操作与窗口唤醒接口。 */
const { contextBridge, ipcRenderer } = require('electron'); // 引入上下文桥接与受限 IPC 通道。

const CHANNEL_NOTIFY_TASK = 'desktop:notify-task'; // 渲染进程请求主进程发送 Windows 系统通知的通道名。
const CHANNEL_FOCUS_WINDOW = 'desktop:focus-window'; // 渲染进程请求主进程唤醒并置顶窗口的通道名。
const CHANNEL_FOCUS_TASK = 'desktop:focus-task'; // 主进程通知渲染进程定位到指定任务的事件通道名。

/**
 * 清洗并规范化发送给主进程的通知载荷，防止非法类型跨 IPC 边界透传。
 * @param {unknown} payload 渲染进程传入的通知对象。
 * @returns {{ title: string; body: string; taskId?: string; planVersion?: number }} 规范化后的安全载荷。
 */
function sanitizeNotificationPayload(payload) {
  const source = payload && typeof payload === 'object' ? payload : {}; // 兜底空对象，防止空值访问。
  const title = typeof source.title === 'string' ? source.title.trim().slice(0, 120) : '任务提醒'; // 截取合法标题，上限 120 字符。
  const body = typeof source.body === 'string' ? source.body.trim().slice(0, 300) : ''; // 截取合法正文，上限 300 字符。
  const result = { // 组装基础通知对象。
    title: title || '任务提醒', // 标题为空时回退默认文案。
    body, // 通知正文内容。
  };
  if (typeof source.taskId === 'string' && source.taskId.trim()) { // 存在有效任务 ID 时附带定位信息。
    result.taskId = source.taskId.trim().slice(0, 80); // 限制任务 ID 长度。
  }
  if (typeof source.planVersion === 'number' && Number.isFinite(source.planVersion)) { // 存在有效计划版本时一并透传。
    result.planVersion = Math.floor(source.planVersion); // 取整保证版本号规范。
  }
  return result; // 返回清洗后的载荷。
}

/**
 * 向主世界注入只读的桌面能力桥接对象 window.larkDesktop。
 */
contextBridge.exposeInMainWorld('larkDesktop', Object.freeze({ // 冻结导出对象防止页面脚本篡改。
  /** 请求原生目录选择，无参数，返回路径或取消时的空串，异常交由页面显示。 */
  chooseFolder() {
    return ipcRenderer.invoke('desktop:choose-folder'); // 不允许页面传入任意起始路径。
  },
  /** name 为导出文件名，返回是否定位到本次会话已下载文件。 */
  revealDownload(name) {
    return ipcRenderer.invoke('desktop:reveal-download', name); // 只按主进程登记的文件名查找。
  },
  isDesktop: true, // 显式标识当前运行于 Electron 桌面宿主内。

  /**
   * 请求主进程弹出 Windows 系统级任务通知。
   * @param {{ title: string; body: string; taskId?: string; planVersion?: number }} payload 通知标题、正文及可选定位信息。
   * @returns {Promise<boolean>} 主进程是否已成功向系统派发通知。
   */
  showTaskNotification(payload) {
    const safePayload = sanitizeNotificationPayload(payload); // 发送前清洗字段。
    return ipcRenderer.invoke(CHANNEL_NOTIFY_TASK, safePayload); // 调用主进程原生通知处理程序。
  },

  /**
   * 请求主进程恢复并置顶主窗口（用于托盘或最小化状态下唤起界面）。
   * @returns {Promise<void>} 窗口聚焦指令完成后返回。
   */
  focusWindow() {
    return ipcRenderer.invoke(CHANNEL_FOCUS_WINDOW); // 通知主进程唤醒窗口。
  },

  /**
   * 订阅主进程在用户点击 Windows 系统通知后回传的任务定位事件。
   * @param {(payload: { taskId: string; planVersion?: number }) => void} listener 任务定位回调函数。
   * @returns {() => void} 取消订阅的清理函数，组件卸载时必须调用。
   */
  onFocusTask(listener) {
    if (typeof listener !== 'function') { // 非法回调直接返回空清理函数。
      return () => {}; // 避免注册无效监听器。
    }
    /** _event 为 IPC 事件对象，rawPayload 为主进程传来的任务定位载荷；校验后交给业务回调。 */
    const wrappedListener = (_event, rawPayload) => {
      if (!rawPayload || typeof rawPayload !== 'object') { // 忽略空载荷。
        return; // 终止处理。
      }
      if (typeof rawPayload.taskId !== 'string' || !rawPayload.taskId.trim()) { // 缺少任务 ID 时不触发定位。
        return; // 终止处理。
      }
      const nextPayload = { // 组装标准化回调载荷。
        taskId: rawPayload.taskId.trim(), // 目标任务 ID。
      };
      if (typeof rawPayload.planVersion === 'number' && Number.isFinite(rawPayload.planVersion)) { // 存在版本号时附带。
        nextPayload.planVersion = Math.floor(rawPayload.planVersion); // 取整赋值。
      }
      listener(nextPayload); // 派发给前端调度器定位任务。
    };
    ipcRenderer.on(CHANNEL_FOCUS_TASK, wrappedListener); // 绑定 IPC 通道监听。
    return () => { // 返回解绑函数防止重复监听与内存泄漏。
      ipcRenderer.removeListener(CHANNEL_FOCUS_TASK, wrappedListener); // 解绑对应的包装监听器。
    };
  },
}));
