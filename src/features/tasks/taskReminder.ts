import type { ClaimedTaskReminderItem, SystemNotificationPayload } from '@/types/task'; // 引入已领取提醒与系统通知载荷类型
import {
  ackTaskReminderApi, // 确认发送成功接口
  claimTaskRemindersApi, // 原子领取到期提醒接口
  releaseTaskReminderApi, // 失败释放租约接口
} from '@/api/taskApi'; // 引入任务提醒 API 客户端
import { buildSystemNotificationPayload } from './taskHelpers'; // 引入系统通知载荷构造纯函数

/**
 * 判断当前是否运行于 Electron Windows 桌面宿主环境
 * @returns 是否具备桌面端预加载通知桥接能力
 */
export function isDesktopHost(): boolean { // 导出桌面宿主环境判断函数
  return typeof window !== 'undefined' && Boolean(window.larkDesktop?.isDesktop); // 依据受限桥接对象判定
} // 环境判断结束

/**
 * 获取当前桌面通知权限状态（桌面端原生通知默认可用，浏览器端读取 Notification.permission）
 * @returns 权限枚举值或 unsupported
 */
export function getDesktopNotificationPermission(): NotificationPermission | 'unsupported' { // 导出权限查询函数
  if (isDesktopHost()) { // Electron 桌面端直接走主进程系统通知
    return 'granted'; // 桌面端默认具备系统通知能力
  }
  if (typeof window === 'undefined' || !('Notification' in window)) { // 非浏览器或不支持 Notification API
    return 'unsupported'; // 返回不支持
  }
  return Notification.permission; // 返回浏览器当前授权状态
} // 权限查询结束

/**
 * 仅在用户主动点击开启时申请桌面通知权限（桌面端无需弹窗直接返回 granted）
 * @returns 申请后的权限状态
 */
export async function requestDesktopNotificationPermission(): Promise<NotificationPermission | 'unsupported'> { // 导出申请权限函数
  if (isDesktopHost()) { // 桌面端原生通知无需浏览器授权
    return 'granted'; // 直接返回已授权
  }
  if (typeof window === 'undefined' || !('Notification' in window)) { // 不支持直接返回
    return 'unsupported'; // 返回不支持
  }
  try { // 兼容同步回调与 Promise 风格 API
    return await Notification.requestPermission(); // 申请浏览器通知权限
  } catch { // 异常返回当前权限
    return Notification.permission; // 返回现有状态
  } // 捕获结束
} // 申请权限结束

/**
 * 生成当前标签页唯一的提醒领取客户端标识
 * @returns 唯一客户端标识字符串
 */
export function createReminderClientId(): string { // 导出客户端标识生成函数
  const ts = Date.now().toString(36); // 当前毫秒时间戳转 36 进制
  const rand = Math.random().toString(36).slice(2, 8); // 6 位随机后缀
  return `tab_${ts}_${rand}`; // 拼接唯一标签页标识
} // 生成函数结束

/**
 * 向操作系统派发一条通知（桌面端优先走 Electron 主进程原生通知，浏览器端或异常时降级为 Web Notification）
 * 无论窗口处于前台、被遮挡还是最小化到托盘，到点均会发送系统级提醒
 * @param payload 统一系统通知载荷
 * @param onFocusTask 浏览器降级通知被点击时的任务定位回调
 * @returns 是否成功触发了系统级通知
 */
export async function dispatchSystemNotificationPayload(
  payload: SystemNotificationPayload, // 通知载荷
  onFocusTask?: (taskId: string, planVersion?: number) => void, // 点击定位回调
): Promise<boolean> { // 导出统一系统通知派发函数
  if (isDesktopHost() && window.larkDesktop) { // 桌面宿主优先调用主进程 Windows 系统通知
    try { // 容错调用 IPC 通道
      const sent = await window.larkDesktop.showTaskNotification({ // 派发给 Electron 主进程
        title: payload.title, // 通知标题
        body: payload.body, // 通知正文
        taskId: payload.taskId, // 可选任务 ID
        planVersion: payload.planVersion, // 可选计划版本
      });
      if (sent) { // 主进程确认已提交系统通知
        return true; // 派发成功
      }
    } catch { // IPC 异常时继续尝试网页 Notification 兜底
      // 忽略异常并降级到网页通知
    }
  }

  if (typeof window === 'undefined' || !('Notification' in window)) { // 非桌面端且不支持 Web Notification
    return false; // 保留站内提醒
  }
  if (Notification.permission !== 'granted') { // 浏览器未授权时不强行弹窗
    return false; // 保留站内提醒
  }

  try { // 容错调用浏览器原生 Notification API
    const notif = new Notification(payload.title, { // 创建浏览器系统通知
      body: payload.body, // 通知正文
      tag: payload.tag, // 防重复堆叠标签
    });
    notif.onclick = () => { // 点击系统通知聚焦窗口并定位任务
      window.focus(); // 尝试聚焦浏览器窗口
      if (payload.taskId && onFocusTask) { // 存在关联任务时定位详情
        onFocusTask(payload.taskId, payload.planVersion); // 触发任务定位
      }
      notif.close(); // 关闭当前系统通知
    };
    return true; // 浏览器通知派发成功
  } catch { // 浏览器拒绝或非安全上下文失败时静默降级为站内提醒
    return false; // 保留站内提醒不抛错
  } // 捕获结束
} // 系统通知派发结束

/**
 * 供提醒中心“预览提醒弹窗”顺带发送一条系统级预览通知，方便验证 Windows 通知与点击唤醒效果
 * @param payload 预览通知标题、正文及可选任务定位信息
 * @param onFocusTask 浏览器端点击预览通知时的定位回调
 * @returns 是否成功派发系统预览通知
 */
export function dispatchPreviewSystemNotification(
  payload: { title: string; body: string; taskId?: string; planVersion?: number }, // 预览通知内容
  onFocusTask?: (taskId: string, planVersion?: number) => void, // 点击定位回调
): Promise<boolean> { // 导出预览通知派发函数
  return dispatchSystemNotificationPayload( // 复用统一派发通道
    {
      title: payload.title, // 预览标题
      body: payload.body, // 预览正文
      tag: `lark-task-preview-${Date.now()}`, // 每次预览独立标签
      taskId: payload.taskId, // 可选任务 ID
      planVersion: payload.planVersion, // 可选版本
    },
    onFocusTask, // 透传点击回调
  );
} // 预览派发结束

/**
 * 工作区级任务提醒调度器（挂在 App.vue，切回云文档或最小化到托盘仍持续调度并支持启动/恢复/唤醒补查）
 */
export class TaskReminderScheduler { // 导出提醒调度器类
  private readonly clientId: string; // 本标签页领取标识
  private readonly intervalMs: number; // 常规轮询间隔（毫秒）
  private readonly onClaimed: (items: ClaimedTaskReminderItem[]) => void; // 领取到提醒后的站内处理回调
  private readonly onFocusTask: (taskId: string, planVersion?: number) => void; // 点击系统通知后的定位回调
  private timer: number | null = null; // 周期轮询定时器句柄
  private unbindDesktopFocus: (() => void) | null = null; // 桌面端点击系统通知事件解绑函数
  private lastTickAt = Date.now(); // 上次检查时间（用于识别休眠唤醒跨点）
  private running = false; // 防止并发重入领取
  private disposed = false; // 标记是否已卸载销毁

  constructor(options: {
    intervalMs?: number; // 可选轮询间隔，默认 10 秒
    onClaimed: (items: ClaimedTaskReminderItem[]) => void; // 站内提醒与中心更新回调
    onFocusTask: (taskId: string, planVersion?: number) => void; // 点击通知定位任务回调
  }) { // 构造函数
    this.clientId = createReminderClientId(); // 生成唯一客户端 ID
    this.intervalMs = options.intervalMs ?? 10_000; // 默认每 10 秒检查一次
    this.onClaimed = options.onClaimed; // 保存领取回调
    this.onFocusTask = options.onFocusTask; // 保存定位回调
  } // 构造函数结束

  /**
   * 启动工作区提醒调度，绑定页面恢复、窗口聚焦补查以及桌面端通知点击定位事件
   */
  public start(): void { // 启动方法
    if (this.timer !== null || this.disposed) { // 避免重复启动或已销毁后启动
      return; // 直接返回
    }
    this.lastTickAt = Date.now(); // 初始化基准时间
    void this.checkNow(); // 启动时立即补查一次错过的提醒
    this.timer = window.setInterval(() => { // 注册周期检查
      const now = Date.now(); // 当前时间
      const elapsed = now - this.lastTickAt; // 计算与上次检查的间隔
      this.lastTickAt = now; // 更新基准时间
      if (elapsed > this.intervalMs * 3) { // 检测到电脑休眠唤醒或后台挂起跨点
        void this.checkNow(); // 立即补查
        return; // 结束本轮
      } // 唤醒判断结束
      void this.checkNow(); // 常规轮询
    }, this.intervalMs); // 定时器结束

    document.addEventListener('visibilitychange', this.handleVisibilityChange); // 监听标签页切回前台
    window.addEventListener('focus', this.handleWindowFocus); // 监听窗口重新聚焦

    if (isDesktopHost() && window.larkDesktop) { // 桌面端绑定主进程回传的点击通知定位事件
      this.unbindDesktopFocus = window.larkDesktop.onFocusTask((payload) => { // 订阅点击通知事件
        this.onFocusTask(payload.taskId, payload.planVersion); // 跳转到目标任务
      });
    }
  } // 启动结束

  /**
   * 停止并清理全部定时器与事件监听
   */
  public dispose(): void { // 销毁方法
    this.disposed = true; // 标记销毁
    if (this.timer !== null) { // 清理定时器
      window.clearInterval(this.timer); // 清除周期任务
      this.timer = null; // 置空句柄
    } // 清理结束
    if (this.unbindDesktopFocus) { // 解绑桌面端通知点击监听
      this.unbindDesktopFocus(); // 调用清理函数
      this.unbindDesktopFocus = null; // 置空引用
    }
    document.removeEventListener('visibilitychange', this.handleVisibilityChange); // 解绑可见性监听
    window.removeEventListener('focus', this.handleWindowFocus); // 解绑聚焦监听
  } // 销毁结束

  /**
   * 标签页恢复可见时立即补查到期提醒
   */
  private readonly handleVisibilityChange = (): void => { // 可见性变化回调
    if (document.visibilityState === 'visible') { // 页面恢复前台
      void this.checkNow(); // 立即补查
    } // 判断结束
  }; // 回调结束

  /**
   * 窗口恢复焦点时立即补查到期提醒
   */
  private readonly handleWindowFocus = (): void => { // 窗口聚焦回调
    void this.checkNow(); // 立即补查
  }; // 回调结束

  /**
   * 立即向服务端原子领取到期提醒，送达后确认 ack，失败时释放租约
   */
  public async checkNow(): Promise<void> { // 立即检查方法
    if (this.running || this.disposed) { // 防止并发重入或销毁后执行
      return; // 直接返回
    }
    this.running = true; // 加锁
    try { // 执行领取与投递
      const claimed = await claimTaskRemindersApi(this.clientId); // 服务端原子领取
      if (claimed.length === 0 || this.disposed) { // 无到点提醒直接返回
        return; // 结束本轮
      }

      try { // 执行站内提醒与系统级通知投递（前台与后台均派发系统通知）
        this.onClaimed(claimed); // 投递到工作区站内弹窗与提醒中心
        const notificationPayload = buildSystemNotificationPayload(claimed); // 构造系统通知载荷
        if (notificationPayload) { // 载荷有效时派发系统级通知
          await dispatchSystemNotificationPayload(notificationPayload, this.onFocusTask); // 派发 Windows/浏览器系统通知
        }
      } catch (dispatchErr) { // 投递异常时逐条释放租约供重试
        console.error('投递任务提醒失败，正在释放租约:', dispatchErr); // 打印日志
        await Promise.allSettled( // 并发释放本批租约
          claimed.map((item) => releaseTaskReminderApi(item.taskId, item.planVersion, this.clientId)), // 释放单条
        ); // 释放结束
        return; // 终止确认
      } // 投递捕获结束

      await Promise.allSettled( // 投递成功后逐条确认已发送（不等同用户已读）
        claimed.map((item) => ackTaskReminderApi(item.taskId, item.planVersion, this.clientId)), // 确认单条
      ); // 确认结束
    } catch { // 网络瞬断时静默等待下个周期自动重试
      // 忽略瞬时轮询网络异常
    } finally { // 释放锁
      this.running = false; // 解锁
    } // finally 结束
  } // 检查方法结束
} // 调度器类结束
