import type { ClaimedTaskReminderItem } from '../../types/task'; // 引入已领取提醒类型
import {
  ackTaskReminderApi, // 确认发送成功接口
  claimTaskRemindersApi, // 原子领取到期提醒接口
  releaseTaskReminderApi, // 失败释放租约接口
} from '../../api/taskApi'; // 引入任务提醒 API 客户端
import { formatTaskScheduleCell } from './taskHelpers'; // 引入时间格式化工具

/**
 * 获取当前浏览器桌面通知权限状态
 */
export function getDesktopNotificationPermission(): NotificationPermission | 'unsupported' { // 导出权限查询函数
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported'; // 环境不支持
  return Notification.permission; // 返回浏览器权限值
} // 权限查询结束

/**
 * 仅在用户主动点击开启时向浏览器申请桌面通知权限
 */
export async function requestDesktopNotificationPermission(): Promise<NotificationPermission | 'unsupported'> { // 导出申请权限函数
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported'; // 不支持直接返回
  try { // 兼容同步回调与 Promise 风格 API
    return await Notification.requestPermission(); // 申请权限
  } catch { // 异常返回当前权限
    return Notification.permission; // 返回现有状态
  } // 捕获结束
} // 申请权限结束

/**
 * 生成当前标签页唯一的提醒领取客户端标识
 */
export function createReminderClientId(): string { // 导出客户端标识生成函数
  const ts = Date.now().toString(36); // 时间戳
  const rand = Math.random().toString(36).slice(2, 8); // 随机后缀
  return `tab_${ts}_${rand}`; // 拼接唯一标签页标识
} // 生成函数结束

/**
 * 工作区级任务提醒调度器（挂在 App.vue，切回云文档仍持续调度并支持启动/恢复/唤醒补查）
 */
export class TaskReminderScheduler { // 导出提醒调度器类
  private readonly clientId: string; // 本标签页领取标识
  private readonly intervalMs: number; // 常规轮询间隔（毫秒）
  private readonly onClaimed: (items: ClaimedTaskReminderItem[]) => void; // 领取到提醒后的站内处理回调
  private readonly onFocusTask: (taskId: string, planVersion: number) => void; // 点击系统通知后的定位回调
  private timer: number | null = null; // 周期轮询定时器句柄
  private lastTickAt = Date.now(); // 上次检查时间（用于识别休眠唤醒跨点）
  private running = false; // 防止并发重入领取
  private disposed = false; // 标记是否已卸载销毁

  constructor(options: {
    intervalMs?: number; // 可选轮询间隔，默认 10 秒
    onClaimed: (items: ClaimedTaskReminderItem[]) => void; // 站内提醒与中心更新回调
    onFocusTask: (taskId: string, planVersion: number) => void; // 点击通知定位任务回调
  }) { // 构造函数
    this.clientId = createReminderClientId(); // 生成唯一客户端 ID
    this.intervalMs = options.intervalMs ?? 10_000; // 默认每 10 秒检查一次
    this.onClaimed = options.onClaimed; // 保存领取回调
    this.onFocusTask = options.onFocusTask; // 保存定位回调
  } // 构造函数结束

  /**
   * 启动工作区提醒调度并绑定页面恢复与窗口聚焦补查事件
   */
  public start(): void { // 启动方法
    if (this.timer !== null || this.disposed) return; // 避免重复启动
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
    if (this.running || this.disposed) return; // 防止并发重入
    this.running = true; // 加锁
    try { // 执行领取与投递
      const claimed = await claimTaskRemindersApi(this.clientId); // 服务端原子领取
      if (claimed.length === 0 || this.disposed) return; // 无到点提醒直接返回

      try { // 执行站内提醒与后台浏览器通知投递
        this.onClaimed(claimed); // 投递到工作区站内弹窗与提醒中心
        this.dispatchBrowserNotificationIfHidden(claimed); // 后台且已授权时发送 Web Notification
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

  /**
   * 当页面在后台且用户已明确授权桌面通知时，发送浏览器原生通知（多条错过提醒聚合为一条）
   */
  private dispatchBrowserNotificationIfHidden(items: ClaimedTaskReminderItem[]): void { // 后台桌面通知派发方法
    if (document.visibilityState === 'visible') return; // 前台仅用应用内弹窗，不重复打扰
    if (getDesktopNotificationPermission() !== 'granted') return; // 未授权或拒绝时保留站内提醒

    try { // 容错调用 Notification API
      if (items.length === 1) { // 单条提醒展示具体任务标题与截止时间
        const first = items[0]; // 取出单条
        const dueLabel = formatTaskScheduleCell({ isAllDay: first.isAllDay, ms: first.dueAt, dateStr: first.dueDate }); // 格式化截止时间
        const notif = new Notification('任务提醒', { // 创建系统通知
          body: `${first.taskTitle} · ${dueLabel} 截止`, // 通知正文
          tag: `lark-task-${first.taskId}-${first.planVersion}`, // 用任务 ID 与版本防重复堆叠
        }); // 通知创建结束
        notif.onclick = () => { // 点击系统通知聚焦窗口并打开任务
          window.focus(); // 聚焦浏览器窗口
          this.onFocusTask(first.taskId, first.planVersion); // 跳转到任务详情
          notif.close(); // 关闭通知
        }; // 点击结束
      } else { // 多条错过的提醒聚合为一条通知
        const notif = new Notification(`你有 ${items.length} 条任务提醒`, { // 聚合标题
          body: items.slice(0, 3).map((i) => i.taskTitle).join('、') + (items.length > 3 ? ' 等' : ''), // 预览前三条标题
          tag: `lark-task-batch-${Date.now()}`, // 批次标签
        }); // 聚合通知结束
        notif.onclick = () => { // 点击聚焦并打开首条任务
          window.focus(); // 聚焦窗口
          this.onFocusTask(items[0].taskId, items[0].planVersion); // 打开首条任务
          notif.close(); // 关闭通知
        }; // 点击结束
      } // 单条/多条判断结束
    } catch { // 浏览器拒绝或非安全上下文失败时静默降级为站内提醒
      // 保留站内提醒不抛错
    } // 捕获结束
  } // 后台通知结束
} // 调度器类结束
