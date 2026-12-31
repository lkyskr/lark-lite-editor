/// <reference types="vite/client" />

/**
 * 渲染进程向 Electron 主进程派发系统级任务通知的载荷结构
 */
interface DesktopTaskNotificationPayload { // 桌面通知请求载荷接口
  title: string; // 系统通知标题
  body: string; // 系统通知正文
  taskId?: string; // 可选关联任务 ID（点击通知后用于定位任务）
  planVersion?: number; // 可选提醒计划版本号（点击通知后用于同步已读）
} // 通知载荷接口结束

/**
 * Electron 主进程在用户点击系统通知后回传的任务定位载荷结构
 */
interface DesktopFocusTaskPayload { // 点击通知定位任务载荷接口
  taskId: string; // 目标任务 ID
  planVersion?: number; // 可选提醒计划版本号
} // 定位载荷接口结束

/**
 * Electron 预加载脚本通过 contextBridge 暴露的受限桌面能力接口
 */
interface LarkDesktopBridge { // 桌面桥接接口
  /** 无参选择本机接收文件夹，返回绝对路径，取消返回空串，系统异常时拒绝。 */
  chooseFolder: () => Promise<string>;
  /** name 为下载文件名，仅定位本窗口已完成下载的文件，返回是否找到记录。 */
  revealDownload: (name: string) => Promise<boolean>;
  readonly isDesktop: true; // 桌面宿主标识常量
  showTaskNotification: (payload: DesktopTaskNotificationPayload) => Promise<boolean>; // 派发 Windows 系统通知
  focusWindow: () => Promise<void>; // 唤醒并置顶主窗口
  onFocusTask: (listener: (payload: DesktopFocusTaskPayload) => void) => () => void; // 订阅点击通知定位任务事件，返回解绑函数
} // 桌面桥接接口结束

interface Window { // 扩展全局 Window 接口
  larkDesktop?: LarkDesktopBridge; // 仅在 Electron 桌面端注入的桥接对象
} // 全局扩展结束
