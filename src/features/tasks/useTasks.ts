import { showMessage } from '@/utils/ui/message'; // 引入统一胶囊，展示备份和回收站结果。
import { showPrompt, showConfirm } from '@/utils/ui/dialog'; // 引入统一样式的异步弹窗，等待用户选择后继续原有操作。
import { computed, ref, type Ref } from 'vue'; // 引入 Vue 组合式 API
import TasksWorkspace from '@/components/tasks/TasksWorkspace.vue'; // 引入任务主工作区（列表与仪表盘）

import type { WorkspaceView } from '@/types/document'; // 引入工作区主视图联合类型。
import type { ClaimedTaskReminderItem, ReminderInboxItem, TaskGroupMode, TaskItem, TaskListItem, TaskSavePayload, TaskScopeKey, TaskStatusFilter, TaskSubTab } from '@/types/task'; // 引入任务模块类型定义
import { createTaskApi, createTaskListApi, deleteTaskApi, deleteTaskListApi, fetchTasksBundleApi, markTaskReminderReadApi, snoozeTaskApi, updateTaskApi, updateTaskListApi } from '@/api/taskApi'; // 引入任务 API 客户端
import { TASK_LIST_COLOR_PALETTE, formatTaskScheduleCell, matchesTaskScope } from './taskHelpers'; // 引入任务辅助函数
import {
  dispatchPreviewSystemNotification, // 预览时同步触发系统级通知
  getDesktopNotificationPermission, // 查询系统通知权限
  requestDesktopNotificationPermission, // 申请浏览器通知权限
} from './taskReminder'; // 引入任务提醒调度工具

/** 任务列表与提醒交互。参数 activeView、handleSwitchAppModule 由根组件注入，返回视图状态与操作。 */
export function useTasks(activeView: Ref<WorkspaceView>, handleSwitchAppModule: (target: 'tasks') => Promise<void>) {
  const tasks = ref<TaskItem[]>([]); // 全量任务列表状态
  const taskLists = ref<TaskListItem[]>([]); // 全量任务清单列表状态
  const taskScope = ref<TaskScopeKey>('mine'); // 任务侧栏当前范围（切回文档时保留）
  const taskSubTab = ref<TaskSubTab>('list'); // 任务内部当前页签（列表/仪表盘，切回文档时保留）
  const taskStatusFilter = ref<TaskStatusFilter>('all'); // 任务列表状态筛选（切回文档时保留）
  const taskGroupMode = ref<TaskGroupMode>('due'); // 任务列表分组模式（切回文档时保留）
  const taskSearchQuery = ref(''); // 任务列表搜索关键词（切回文档时保留）
  const taskNowMs = ref(Date.now()); // 任务时间基准（定时刷新以在跨截止点时自动更新列表与仪表盘）
  const tasksWorkspaceRef = ref<InstanceType<typeof TasksWorkspace> | null>(null); // 任务主工作区实例引用（供 Ctrl+K 聚焦搜索与提醒定位）
  const reminderCenterOpen = ref(false); // 控制提醒中心弹窗开关
  const reminderInbox = ref<ReminderInboxItem[]>([]); // 提醒中心已触发记录列表
  const desktopNotifPermission = ref<NotificationPermission | 'unsupported'>(getDesktopNotificationPermission()); // 浏览器桌面通知权限状态
  const activeToast = ref<{
    kind: 'single' | 'batch'; // 单条具体提醒或批量错过提醒聚合
    title: string; // 弹窗标题
    body: string; // 弹窗说明正文
    taskId?: string; // 单条对应的任务 ID
    planVersion?: number; // 单条对应的计划版本
  } | null>(null); // 右下角应用内任务提醒弹窗状态
  const unreadReminderCount = computed<number>(() => { // 统计未读提醒数量供提醒中心红点展示
    return reminderInbox.value.filter((item) => !item.read).length; // 过滤未读记录数
  }); // unreadReminderCount 结束

  const defaultTaskListId = computed<string>(() => { // 计算当前范围对应的默认新建清单 ID
    if (taskScope.value.startsWith('list:')) return taskScope.value.slice(5); // 在某清单内时默认归入该清单
    return taskLists.value.find((l) => l.isDefault)?.id ?? taskLists.value[0]?.id ?? ''; // 否则归入默认清单
  }); // defaultTaskListId 结束

  /**
   * 拉取最新任务与任务清单数据并同步刷新时间基准
   */
  async function refreshTasksData(): Promise<void> { // 定义任务数据刷新函数
    try { // 请求任务数据
      const bundle = await fetchTasksBundleApi(); // 拉取全量任务与清单
      tasks.value = bundle.tasks; // 更新任务列表
      taskLists.value = bundle.lists; // 更新清单列表
      taskNowMs.value = Date.now(); // 同步时间基准
    } catch (err) { // 异常处理
      console.error('加载任务数据失败:', err); // 打印日志
    } // 捕获结束
  } // 刷新任务结束

  /**
   * 切换任务侧栏范围（同时重置局部筛选并返回列表）
   */
  function handleSelectTaskScope(scope: TaskScopeKey): void { // 定义切换任务范围函数
    taskScope.value = scope; // 更新当前范围
    taskStatusFilter.value = 'all'; // 清除状态筛选
    taskSearchQuery.value = ''; // 清除关键词筛选
    taskSubTab.value = 'list'; // 返回列表页签
  } // 切换范围结束

  /**
   * 校验任务清单名称是否为空或与已有清单重名（TASK-07）。
   * @param rawName 待校验的原始清单名称。
   * @param excludeId 可选排除的自身清单编号。
   * @returns 校验失败返回中文提示，合法返回 null。
   */
  function validateTaskListName(rawName: string, excludeId?: string): string | null {
    const trimmed = rawName.trim(); // 去除首尾空白。
    if (!trimmed) { // 拦截空白名称。
      return '清单名称不能为空'; // 返回空名提示。
    }
    const lower = trimmed.toLowerCase(); // 统一小写做不区分大小写判重。
    const duplicated = taskLists.value.some((item) => { // 扫描全量清单（含已归档）判重。
      return item.id !== excludeId && item.name.trim().toLowerCase() === lower; // 排除自身比对名称。
    });
    if (duplicated) { // 命中重名时返回明确提示。
      return `已存在名为「${trimmed}」的任务清单`; // 提示重名原因。
    }
    return null; // 校验通过。
  }

  /**
   * 新建任务清单
   */
  async function handleCreateTaskList(): Promise<void> { // 定义新建清单函数
    const name = await showPrompt('请输入新任务清单名称：', ''); // 弹出输入框
    if (name === null) return; // 取消退出
    const validationError = validateTaskListName(name); // 统一执行空名与重名校验（TASK-07）。
    if (validationError) { // 校验失败拦截并提示。
      showMessage(validationError, 'error'); // 展示失败原因。
      return; // 终止新建。
    }
    const trimmed = name.trim(); // 清洗名称
    const color = TASK_LIST_COLOR_PALETTE[taskLists.value.length % TASK_LIST_COLOR_PALETTE.length]; // 轮换分配默认颜色
    try { // 提交新建
      const created = await createTaskListApi({ name: trimmed, color }); // 写入 SQLite
      taskLists.value = [...taskLists.value, created]; // 追加到清单列表
      taskScope.value = `list:${created.id}`; // 选中新清单
      showMessage(`已新建清单「${created.name}」`, 'success'); // 成功提示
    } catch (err) { // 异常处理
      showMessage(err instanceof Error ? err.message : '新建清单失败', 'error'); // 错误提示
    } // 捕获结束
  } // 新建清单结束

  /**
   * 重命名任务清单
   */
  async function handleRenameTaskList(list: TaskListItem): Promise<void> { // 定义重命名清单函数
    const nextName = await showPrompt('请输入新的清单名称：', list.name); // 弹出输入框
    if (nextName === null) return; // 取消退出
    const validationError = validateTaskListName(nextName, list.id); // 统一执行空名与重名校验（TASK-07）。
    if (validationError) { // 校验失败拦截并提示。
      showMessage(validationError, 'error'); // 展示失败原因。
      return; // 终止重命名。
    }
    const trimmed = nextName.trim(); // 清洗名称
    if (trimmed === list.name) return; // 未变更退出
    try { // 提交更新
      const updated = await updateTaskListApi(list.id, { name: trimmed }); // 持久化更新
      taskLists.value = taskLists.value.map((item) => (item.id === updated.id ? updated : item)); // 更新本地列表
      showMessage('清单名称已更新', 'success'); // 成功提示
    } catch (err) { // 异常处理
      showMessage(err instanceof Error ? err.message : '重命名清单失败', 'error'); // 错误提示
    } // 捕获结束
  } // 重命名清单结束

  /**
   * 归档或取消归档指定任务清单
   */
  async function handleArchiveTaskList(payload: { list: TaskListItem; archived: boolean }): Promise<void> { // 定义归档清单函数
    try { // 提交更新
      const updated = await updateTaskListApi(payload.list.id, { archived: payload.archived }); // 持久化归档状态
      taskLists.value = taskLists.value.map((item) => (item.id === updated.id ? updated : item)); // 更新本地列表
      if (payload.archived && taskScope.value === `list:${updated.id}`) { // 归档当前查看清单后自动返回常规视图（TASK-08）
        taskScope.value = 'mine'; // 切回我负责的视图
      }
      showMessage(payload.archived ? `已归档清单「${updated.name}」` : `已取消归档「${updated.name}」`, 'success'); // 成功提示
    } catch (err) { // 异常处理
      showMessage(err instanceof Error ? err.message : '更新归档状态失败', 'error'); // 错误提示
    } // 捕获结束
  } // 归档清单结束

  /**
   * 删除非默认任务清单（其下任务自动迁移至默认清单）
   */
  async function handleDeleteTaskList(list: TaskListItem): Promise<void> { // 定义删除清单函数
    if (list.isDefault) return; // 默认清单不可删除
    const confirmed = await showConfirm(`确定要删除清单「${list.name}」吗？\n该清单下的所有任务将自动移至默认清单。`); // 二次确认
    if (!confirmed) return; // 取消退出
    try { // 提交删除与迁移
      const res = await deleteTaskListApi(list.id); // 事务删除并迁移
      taskLists.value = res.lists; // 刷新清单列表
      tasks.value = res.tasks; // 刷新任务归属
      if (taskScope.value === `list:${list.id}`) taskScope.value = 'mine'; // 若当前正查看该清单则切回我负责的
      showMessage(`已删除清单「${list.name}」，${res.movedCount} 项任务已移至默认清单`, 'success'); // 成功提示
    } catch (err) { // 异常处理
      showMessage(err instanceof Error ? err.message : '删除清单失败', 'error'); // 错误提示
    } // 捕获结束
  } // 删除清单结束

  /**
   * 列表底部回车快捷创建任务
   */
  async function handleQuickCreateTask(title: string): Promise<void> { // 定义快捷建任务函数
    try { // 写入 SQLite
      const created = await createTaskApi({ // 新建默认无时间无提醒任务
        title, // 标题
        listId: defaultTaskListId.value, // 继承当前清单或默认清单
        isAllDay: false, // 默认无日期
        reminderPreset: 'none', // 默认不提醒
      }); // 请求结束
      tasks.value = [created, ...tasks.value]; // 插入任务列表
      if (!matchesTaskScope(created, taskScope.value, taskNowMs.value)) { // 避免新任务被当前筛选范围隐藏
        taskScope.value = 'mine'; // 切回我负责的展示结果
      } // 范围兜底结束
      showMessage('已新建任务', 'success'); // 成功提示
    } catch (err) { // 异常处理
      showMessage(err instanceof Error ? err.message : '新建任务失败', 'error'); // 错误提示
    } // 捕获结束
  } // 快捷建任务结束

  /**
   * 行内直接更新任务的标题、起止时间、提醒计划或所属清单（无弹窗）
   */
  async function handleInlineUpdateTask(payload: { taskId: string; data: TaskSavePayload }): Promise<void> { // 定义行内更新任务函数
    try { // 提交局部更新
      const updated = await updateTaskApi(payload.taskId, payload.data); // 写入 SQLite
      tasks.value = tasks.value.map((item) => (item.id === updated.id ? updated : item)); // 更新本地列表
      taskNowMs.value = Date.now(); // 同步时间基准
    } catch (err) { // 异常处理
      showMessage(err instanceof Error ? err.message : '更新任务失败', 'error'); // 展示校验或网络错误
    } // 捕获结束
  } // 行内更新结束

  /**
   * 在所属清单单元格浮层中新建清单并立即将该任务归入新清单
   */
  async function handleCreateAndAssignList(payload: { taskId: string; name: string }): Promise<void> { // 定义新建并分配清单函数
    const color = TASK_LIST_COLOR_PALETTE[taskLists.value.length % TASK_LIST_COLOR_PALETTE.length]; // 轮换分配颜色
    try { // 先建清单再更新任务归属
      const createdList = await createTaskListApi({ name: payload.name, color }); // 写入新清单
      taskLists.value = [...taskLists.value, createdList]; // 追加到清单列表
      const updatedTask = await updateTaskApi(payload.taskId, { listId: createdList.id }); // 更新任务归属
      tasks.value = tasks.value.map((item) => (item.id === updatedTask.id ? updatedTask : item)); // 刷新任务列表
      showMessage(`已新建清单「${createdList.name}」并移动任务`, 'success'); // 成功提示
    } catch (err) { // 异常处理
      showMessage(err instanceof Error ? err.message : '新建并分配清单失败', 'error'); // 错误提示
    } // 捕获结束
  } // 新建并分配结束

  /**
   * 删除任务并取消关联提醒计划
   */
  async function handleDeleteTask(taskId: string): Promise<void> { // 定义删除任务函数
    const target = tasks.value.find((t) => t.id === taskId); // 查找任务
    const confirmed = await showConfirm(`确定要删除任务「${target?.title || '未命名任务'}」吗？删除后关联的提醒计划也会同步取消。`); // 二次确认
    if (!confirmed) return; // 取消退出
    try { // 执行删除
      await deleteTaskApi(taskId); // 调用删除接口
      tasks.value = tasks.value.filter((t) => t.id !== taskId); // 移除本地任务
      reminderInbox.value = reminderInbox.value.filter((r) => r.taskId !== taskId); // 清理相关提醒记录
      if (activeToast.value?.taskId === taskId) activeToast.value = null; // 关闭对应弹窗
      showMessage('任务已删除', 'success'); // 成功提示
    } catch (err) { // 异常处理
      showMessage(err instanceof Error ? err.message : '删除任务失败', 'error'); // 错误提示
    } // 捕获结束
  } // 删除任务结束

  /**
   * 勾选完成或重新打开任务
   */
  async function handleToggleTaskComplete(payload: { task: TaskItem; completed: boolean }): Promise<void> { // 定义完成状态切换函数
    try { // 提交状态变更
      const updated = await updateTaskApi(payload.task.id, { completed: payload.completed }); // 持久化到 SQLite
      tasks.value = tasks.value.map((item) => (item.id === updated.id ? updated : item)); // 更新本地状态
      if (payload.completed) { // 完成任务时从已触发列表移除并收起对应提醒弹窗（TASK-10）
        reminderInbox.value = reminderInbox.value.filter((entry) => entry.taskId !== payload.task.id); // 已完成任务不出现在提醒收件箱
        if (activeToast.value?.taskId === payload.task.id) { // 收起对应浮窗
          activeToast.value = null; // 隐藏弹窗
        }
      } // 收起结束
      taskNowMs.value = Date.now(); // 同步时间基准
    } catch (err) { // 异常处理
      showMessage(err instanceof Error ? err.message : '更新任务状态失败', 'error'); // 错误提示
    } // 捕获结束
  } // 切换完成结束

  /**
   * 处理工作区调度器原子领取到的到期提醒（多条错过提醒聚合为一条，单条直接弹出右下角卡片）
   */
  function handleClaimedReminders(items: ClaimedTaskReminderItem[]): void { // 定义领取提醒处理函数
    const now = Date.now(); // 当前到达时刻
    for (const item of items) { // 写入提醒中心记录（按 taskId:planVersion 去重）
      const key = `${item.taskId}:${item.planVersion}`; // 构造唯一键
      if (!reminderInbox.value.some((entry) => entry.key === key)) { // 去重插入顶部
        reminderInbox.value = [ // 前置最新提醒
          {
            key, // 唯一键
            taskId: item.taskId, // 任务 ID
            planVersion: item.planVersion, // 计划版本
            taskTitle: item.taskTitle, // 标题
            isAllDay: item.isAllDay, // 全天标记
            dueAt: item.dueAt, // 具体截止时刻
            dueDate: item.dueDate, // 全天截止日
            triggeredAt: now, // 触发时刻
            read: false, // 初始未读
          },
          ...reminderInbox.value, // 保留历史记录
        ]; // 数组更新结束
      } // 去重结束
    } // 遍历结束

    if (items.length === 1) { // 单条提醒展示完整操作卡片
      const first = items[0]; // 取出单条
      const dueLabel = formatTaskScheduleCell({ isAllDay: first.isAllDay, ms: first.dueAt, dateStr: first.dueDate }, now); // 格式化截止时间
      activeToast.value = { // 显示右下角弹窗
        kind: 'single', // 单条模式
        title: '任务提醒', // 弹窗标题
        body: `${first.taskTitle} · ${dueLabel} 截止`, // 正文
        taskId: first.taskId, // 关联任务 ID
        planVersion: first.planVersion, // 关联版本
      }; // 状态更新结束
    } else if (items.length > 1) { // 启动或唤醒补查到多条错过提醒时聚合为一条
      const previewNames = items.slice(0, 3).map((i) => i.taskTitle).join('、'); // 预览前三条
      activeToast.value = { // 显示聚合弹窗
        kind: 'batch', // 聚合模式
        title: `你有 ${items.length} 条错过的任务提醒`, // 聚合标题
        body: `${previewNames}${items.length > 3 ? ' 等' : ''}，可在提醒中心逐项处理`, // 聚合摘要
      }; // 状态更新结束
    } // 单条/多条判断结束
    void refreshTasksData(); // 同步刷新任务与提醒计划状态
  } // 领取提醒处理结束

  /**
   * 将指定任务提醒标记为已读并同步到服务端
   */
  function markReminderReadLocal(taskId: string, planVersion?: number): void { // 定义已读标记函数
    reminderInbox.value = reminderInbox.value.map((entry) => // 更新本地已读态
      entry.taskId === taskId && (planVersion === undefined || entry.planVersion === planVersion)
        ? { ...entry, read: true } // 标为已读
        : entry, // 保持不变
    ); // 映射结束
    if (planVersion !== undefined) { // 通知服务端记录 read_at
      void markTaskReminderReadApi(taskId, planVersion).catch(() => showMessage('同步提醒已读状态失败', 'error')); // 异步上报已读
    } // 上报结束
  } // 已读标记结束

  /**
   * 点击提醒定位并高亮对应任务行（切入任务模块列表并标记已读，不弹详情模态框）
   */
  async function handleOpenReminderTask(taskId: string, planVersion?: number): Promise<void> { // 定义打开提醒任务函数
    markReminderReadLocal(taskId, planVersion); // 标记已读
    activeToast.value = null; // 收起弹窗
    reminderCenterOpen.value = false; // 关闭提醒中心
    await handleSwitchAppModule('tasks'); // 安全切入任务模块
    if (activeView.value !== 'tasks') return; // 保存失败时停留文档页
    taskScope.value = 'mine'; // 确保该任务在当前范围内可见
    taskStatusFilter.value = 'all'; // 清除状态过滤
    taskSearchQuery.value = ''; // 清除关键词过滤
    taskSubTab.value = 'list'; // 切到列表页签
    await tasksWorkspaceRef.value?.focusTaskRow(taskId); // 滚动定位并高亮对应任务行
  } // 打开提醒任务结束

  /**
   * 在提醒卡片或提醒中心直接完成对应任务
   */
  async function handleCompleteTaskFromReminder(taskId: string, planVersion?: number): Promise<void> { // 定义提醒直接完成函数
    markReminderReadLocal(taskId, planVersion); // 标记已读
    try { // 提交完成
      const updated = await updateTaskApi(taskId, { completed: true }); // 标记完成并取消提醒
      tasks.value = tasks.value.map((item) => (item.id === updated.id ? updated : item)); // 更新任务列表
      reminderInbox.value = reminderInbox.value.filter((entry) => entry.taskId !== taskId); // 已完成任务从提醒中心移除（TASK-10）
      if (activeToast.value?.taskId === taskId) activeToast.value = null; // 关闭弹窗
      showMessage(`已完成任务「${updated.title}」`, 'success'); // 成功提示
    } catch (err) { // 异常处理
      showMessage(err instanceof Error ? err.message : '完成任务失败', 'error'); // 错误提示
    } // 捕获结束
  } // 提醒完成结束

  /**
   * 在提醒卡片或提醒中心点击“10 分钟后再提醒”（只移动下一次通知，不改截止时间）
   */
  async function handleSnoozeTaskFromReminder(taskId: string, planVersion?: number): Promise<void> { // 定义 10 分钟后再提醒函数
    markReminderReadLocal(taskId, planVersion); // 标记旧版本已读
    try { // 调用后端稍后提醒接口
      const updated = await snoozeTaskApi(taskId, 10); // 顺延 10 分钟
      tasks.value = tasks.value.map((item) => (item.id === updated.id ? updated : item)); // 刷新本地任务
      if (activeToast.value?.taskId === taskId) activeToast.value = null; // 收起当前弹窗
      showMessage('已设为 10 分钟后再提醒（截止时间不变）', 'success'); // 成功提示
    } catch (err) { // 异常处理
      showMessage(err instanceof Error ? err.message : '设置稍后提醒失败', 'error'); // 错误提示
    } // 捕获结束
  } // 稍后提醒结束

  /**
   * 批量清除所有已触发的提醒记录（标记服务端已读并清空收件箱，不删除原任务 TASK-10）
   */
  async function handleClearTriggeredReminders(): Promise<void> {
    const snapshot = [...reminderInbox.value]; // 复制当前已触发提醒快照。
    if (snapshot.length === 0) { // 无记录时无需操作。
      return; // 直接返回。
    }
    reminderInbox.value = []; // 立即清空站内已触发提醒列表。
    activeToast.value = null; // 同步收起右下角提醒浮窗。
    await Promise.allSettled( // 批量通知服务端标记已读，避免刷新后重复拉取。
      snapshot.map((entry) => markTaskReminderReadApi(entry.taskId, entry.planVersion)), // 逐条上报已读状态。
    );
    showMessage(`已清除 ${snapshot.length} 条已触发提醒`, 'success'); // 提示清除完成且原任务保留。
  }

  /**
   * 用户在提醒中心主动点击开启浏览器桌面通知权限
   */
  async function handleEnableDesktopNotification(): Promise<void> { // 定义开启桌面通知函数
    const perm = await requestDesktopNotificationPermission(); // 申请权限
    desktopNotifPermission.value = perm; // 更新界面状态
    if (perm === 'granted') { // 授权成功
      showMessage('已开启浏览器桌面通知', 'success'); // 成功提示
    } else if (perm === 'denied') { // 被拒绝时降级站内提醒
      showMessage('桌面通知未获授权，将继续通过站内弹窗提醒', 'info'); // 友好说明
    } // 状态分支结束
  } // 开启桌面通知结束

  /**
   * 在提醒中心点击预览右下角提醒弹窗（同时派发一条系统级预览通知便于现场验证）
   */
  function handlePreviewReminderToast(): void { // 定义预览提醒弹窗函数
    reminderCenterOpen.value = false; // 关闭提醒中心
    const candidate = tasks.value.find((t) => t.completedAt === null); // 优先取一条未完成任务演示
    if (candidate) { // 存在真实任务时绑定其操作
      const dueLabel = formatTaskScheduleCell({ isAllDay: candidate.isAllDay, ms: candidate.dueAt, dateStr: candidate.dueDate }, taskNowMs.value); // 格式化截止
      const previewBody = `${candidate.title} · ${dueLabel === '—' ? '未设置截止时间' : `${dueLabel} 截止`}`; // 组装预览正文
      activeToast.value = { // 显示预览弹窗
        kind: 'single', // 单条模式
        title: '任务提醒（预览）', // 标明预览
        body: previewBody, // 正文
        taskId: candidate.id, // 任务 ID
        planVersion: candidate.reminder?.planVersion, // 版本
      }; // 状态更新结束
      void dispatchPreviewSystemNotification( // 同步发送系统级预览通知
        {
          title: '任务提醒（预览）', // 系统通知标题
          body: previewBody, // 系统通知正文
          taskId: candidate.id, // 关联任务 ID 供点击唤醒定位
          planVersion: candidate.reminder?.planVersion, // 关联版本
        },
        (taskId, planVersion) => { // 浏览器端点击通知时的定位回调
          void handleOpenReminderTask(taskId, planVersion); // 定位目标任务
        },
      );
    } else { // 无任务时展示纯示例文案
      const fallbackBody = '暂无待办任务，创建任务并设置提醒后将在此处弹出通知'; // 示例正文
      activeToast.value = { // 显示示例弹窗
        kind: 'batch', // 纯提示
        title: '任务提醒（预览）', // 标题
        body: fallbackBody, // 正文
      }; // 状态更新结束
      void dispatchPreviewSystemNotification({ // 同步发送系统级预览通知
        title: '任务提醒（预览）', // 系统通知标题
        body: fallbackBody, // 系统通知正文
      });
    } // 分支结束
  } // 预览弹窗结束
  return {
    tasks, taskLists, taskScope, taskSubTab, taskStatusFilter, taskGroupMode, taskSearchQuery, taskNowMs, tasksWorkspaceRef, reminderCenterOpen, reminderInbox, desktopNotifPermission, activeToast, unreadReminderCount, refreshTasksData, handleSelectTaskScope, handleCreateTaskList, handleRenameTaskList, handleArchiveTaskList, handleDeleteTaskList, handleQuickCreateTask, handleInlineUpdateTask, handleCreateAndAssignList, handleDeleteTask, handleToggleTaskComplete, handleClaimedReminders, markReminderReadLocal, handleOpenReminderTask, handleCompleteTaskFromReminder, handleSnoozeTaskFromReminder, handleClearTriggeredReminders, handleEnableDesktopNotification, handlePreviewReminderToast
  }; // 仅暴露装配和模板所需接口。
}
