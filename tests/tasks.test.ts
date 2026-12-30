import assert from 'node:assert/strict'; // 引入严格断言模块
import fs from 'node:fs'; // 引入文件系统模块
import os from 'node:os'; // 引入系统临时目录模块
import path from 'node:path'; // 引入路径处理模块
import { DatabaseSync } from 'node:sqlite'; // 引入原生 SQLite 驱动构造旧库
import test from 'node:test'; // 引入 Node.js 原生测试框架
import { checkDatabaseIntegrity, closeDatabase, initDatabase } from '../server/db'; // 引入数据库生命周期函数
import { createConsistentBackup, inspectBackup, restoreFromBackup } from '../server/services/storage/backup'; // 引入备份恢复函数
import {
  ackTaskReminderSent, // 确认提醒已发送
  claimDueTaskReminders, // 原子领取到期提醒
  createTask, // 新建任务
  createTaskList, // 新建任务清单
  deleteTask, // 删除任务
  deleteTaskList, // 删除清单并迁移任务
  getTaskById, // 查询单任务
  listTaskLists, // 查询清单列表
  listTasks, // 查询任务列表
  markTaskReminderRead, // 标记提醒已读
  releaseTaskReminderClaim, // 释放失败租约
  snoozeTaskReminder, // 稍后提醒
  updateTask, // 更新任务
  updateTaskList, // 更新清单
} from '../server/services/tasks/tasks'; // 引入任务数据访问层
import {
  buildSystemNotificationPayload, // 系统通知载荷构造函数
  computeTaskDashboardStats, // 仪表盘指标计算
  countTasksForScope, // 侧栏计数
  getLocalDayString, // 本地日历日工具
  getTaskDueBucket, // 列表截止分组
  isTaskOverdue, // 逾期判断
} from '@/features/tasks/taskHelpers'; // 引入前端任务计算纯函数

/**
 * 创建隔离临时测试数据库路径并返回自动清理函数
 */
function createTempDb(prefix: string): { dir: string; dbPath: string; backupDir: string; cleanup: () => void } { // 定义临时环境工厂函数
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); // 创建临时根目录
  const dbPath = path.join(dir, 'lark_lite.db'); // 拼接临时库路径
  const backupDir = path.join(dir, 'backups'); // 拼接临时备份目录
  return { // 返回路径与清理函数
    dir, // 根目录
    dbPath, // 库路径
    backupDir, // 备份目录
    cleanup: () => { // 清理回调
      closeDatabase(); // 先关闭数据库连接
      fs.rmSync(dir, { recursive: true, force: true }); // 递归删除临时目录
    }, // 清理结束
  }; // 返回结束
} // 工厂函数结束

test('Tasks-01: 旧库自动迁移补齐任务表与默认清单，删除非默认清单时任务迁移至默认清单', async () => { // 用例 1
  const ctx = createTempDb('lark-tasks-01-'); // 创建隔离环境
  try { // 执行测试
    const legacy = new DatabaseSync(ctx.dbPath); // 构造不含任务表的旧版数据库
    legacy.exec(`
      CREATE TABLE documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        icon TEXT NOT NULL,
        content TEXT NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `); // 旧文档表创建结束
    legacy.prepare(
      'INSERT INTO documents (id, title, icon, content, pinned, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run('legacy_doc', '存量文档', '📄', '<p>hello</p>', 0, 1000, 1000); // 写入存量文档
    legacy.close(); // 关闭旧连接

    await initDatabase(ctx.dbPath); // 升级打开数据库
    assert.equal(checkDatabaseIntegrity(), 'ok'); // 核对完整性

    const lists = listTaskLists(); // 读取自动初始化的默认清单
    assert.equal(lists.length, 4); // 默认 4 个清单
    const defaultList = lists.find((l) => l.isDefault); // 查找默认清单
    assert.ok(defaultList); // 必须存在默认清单

    assert.throws(() => deleteTaskList(defaultList.id), /默认清单不能删除/); // 默认清单禁止删除

    const custom = createTaskList({ name: '临时专项', color: '#0ea5e9' }); // 新建自定义清单
    const renamed = updateTaskList(custom.id, { name: '专项冲刺' }); // 重命名清单
    assert.equal(renamed?.name, '专项冲刺'); // 核对新名称

    const task = createTask({ title: '检查专项验收', listId: custom.id }); // 在自定义清单建任务
    assert.equal(task.listId, custom.id); // 核对归属

    const delRes = deleteTaskList(custom.id); // 删除自定义清单
    assert.equal(delRes.movedCount, 1); // 核对迁移任务数
    assert.equal(delRes.fallbackListId, defaultList.id); // 核对迁入默认清单

    const migrated = getTaskById(task.id); // 重新读取该任务
    assert.equal(migrated?.listId, defaultList.id); // 任务已安全迁移到默认清单
  } finally { // 清理临时目录
    ctx.cleanup(); // 执行清理
  } // finally 结束
}); // 用例 1 结束

test('Tasks-02: 提醒原子领取防重复、租约超时与失败释放、改期替换、完成取消、重开恢复与稍后提醒不改截止时间', async () => { // 用例 2
  const ctx = createTempDb('lark-tasks-02-'); // 创建隔离环境
  try { // 执行测试
    await initDatabase(ctx.dbPath); // 初始化数据库
    const baseNow = 1_800_000_000_000; // 固定基准时间（UTC 毫秒）
    const dueAt = baseNow + 60 * 60_000; // 1 小时后截止

    // 拦截过去的提醒触发时刻
    assert.throws( // 提前 2 小时触发已早于 baseNow，必须拒绝
      () => createTask({ title: '过去提醒拦截', dueAt, reminderPreset: '2h', now: baseNow }),
      /未来的提醒时间/,
    ); // 断言结束

    // 创建提前 15 分钟提醒的任务（触发时刻 = dueAt - 15m）
    const created = createTask({ title: '评审交互稿', dueAt, reminderPreset: '15m', now: baseNow }); // 新建任务
    assert.ok(created.reminder); // 存在提醒计划
    assert.equal(created.reminder.planVersion, 1); // 初始版本 1
    assert.equal(created.reminder.nextTriggerAt, dueAt - 15 * 60_000); // 触发时刻准确

    // 改期替换计划，版本号递增
    const newDueAt = baseNow + 120 * 60_000; // 推迟到 2 小时后截止
    const rescheduled = updateTask(created.id, { dueAt: newDueAt, reminderPreset: '30m', now: baseNow }); // 改期并改提前量
    assert.equal(rescheduled?.reminder?.planVersion, 2); // 版本递增为 2
    assert.equal(rescheduled?.reminder?.nextTriggerAt, newDueAt - 30 * 60_000); // 触发时刻已替换

    // 完成任务取消待发提醒；重开任务时因尚未触发且在未来，恢复为 pending
    const completed = updateTask(created.id, { completed: true, now: baseNow + 1_000 }); // 标记完成
    assert.equal(completed?.reminder?.status, 'cancelled'); // 已取消
    const reopened = updateTask(created.id, { completed: false, now: baseNow + 2_000 }); // 重新打开
    assert.equal(reopened?.reminder?.status, 'pending'); // 恢复待触发
    assert.equal(reopened?.reminder?.planVersion, 3); // 版本递增为 3

    // 到点时刻：两个客户端并发领取，只有第一个能领到
    const triggerMoment = newDueAt - 30 * 60_000; // 精确到点时刻
    const claimA = claimDueTaskReminders({ clientId: 'tab_A', now: triggerMoment, leaseMs: 10_000 }); // 标签页 A 领取
    const claimB = claimDueTaskReminders({ clientId: 'tab_B', now: triggerMoment, leaseMs: 10_000 }); // 标签页 B 并发领取
    assert.equal(claimA.length, 1); // A 成功领取
    assert.equal(claimB.length, 0); // B 无法重复领取

    // A 发送失败释放租约后，B 可立即重领
    assert.equal(releaseTaskReminderClaim({ taskId: created.id, planVersion: 3, clientId: 'tab_A', now: triggerMoment + 100 }), true); // A 释放
    const claimB2 = claimDueTaskReminders({ clientId: 'tab_B', now: triggerMoment + 200, leaseMs: 10_000 }); // B 重新领取
    assert.equal(claimB2.length, 1); // B 领取成功

    // B 确认发送成功（sent_at 已写，但 read_at 仍为空，不等同用户已读）
    assert.equal(ackTaskReminderSent({ taskId: created.id, planVersion: 3, clientId: 'tab_B', now: triggerMoment + 300 }), true); // 确认送达
    const afterAck = getTaskById(created.id); // 读取最新状态
    assert.equal(afterAck?.reminder?.status, 'sent'); // 状态为 sent
    assert.ok(afterAck?.reminder?.sentAt !== null); // sentAt 已记录
    assert.equal(afterAck?.reminder?.readAt, null); // 用户尚未已读

    // 用户点击已读
    assert.equal(markTaskReminderRead({ taskId: created.id, planVersion: 3, now: triggerMoment + 400 }), true); // 标记已读
    assert.equal(getTaskById(created.id)?.reminder?.status, 'read'); // 状态更新为 read

    // 稍后提醒 10 分钟：只移动下次触发时刻，不改截止时间
    const snoozed = snoozeTaskReminder(created.id, { minutes: 10, now: triggerMoment + 500 }); // 顺延 10 分钟
    assert.equal(snoozed?.dueAt, newDueAt); // 截止时间丝毫未变
    assert.equal(snoozed?.reminder?.nextTriggerAt, triggerMoment + 500 + 10 * 60_000); // 触发时刻顺延 10 分钟
    assert.equal(snoozed?.reminder?.planVersion, 4); // 版本递增为 4
    assert.equal(snoozed?.reminder?.status, 'pending'); // 重新进入待触发队列

    // 清除截止时间同步清除提醒
    const cleared = updateTask(created.id, { dueAt: null, now: triggerMoment + 600 }); // 清空截止时间
    assert.equal(cleared?.dueAt, null); // 截止为空
    assert.equal(cleared?.reminder, null); // 提醒同步清空

    // 删除任务
    assert.equal(deleteTask(created.id), true); // 删除成功
    assert.equal(getTaskById(created.id), null); // 已不存在
  } finally { // 清理资源
    ctx.cleanup(); // 执行清理
  } // finally 结束
}); // 用例 2 结束

test('Tasks-03: 备份恢复校验包含任务清单与任务数据，恢复后任务与提醒完整还原', async () => { // 用例 3
  const ctx = createTempDb('lark-tasks-03-'); // 创建隔离环境
  try { // 执行测试
    await initDatabase(ctx.dbPath); // 初始化数据库
    const created = createTask({ title: '备份前任务', isAllDay: true, dueDate: '2027-01-15' }); // 写入任务
    const manifest = createConsistentBackup({ prefix: 'tasks-test', customRoot: ctx.backupDir }); // 创建热备份
    assert.equal(manifest.taskCount, 1); // 备份清单统计到 1 条任务
    assert.equal(manifest.taskListCount, 4); // 备份清单统计到 4 个清单

    const inspected = inspectBackup(manifest.backupId, ctx.backupDir); // 只读校验备份
    assert.equal(inspected.valid, true); // 校验通过
    assert.equal(inspected.manifest?.taskCount, 1); // 任务数匹配

    deleteTask(created.id); // 删除原任务
    assert.equal(listTasks().length, 0); // 当前库任务已清空

    await restoreFromBackup(manifest.backupId, ctx.backupDir); // 从备份恢复
    const restoredTasks = listTasks(); // 读取恢复后的任务
    assert.equal(restoredTasks.length, 1); // 任务已恢复
    assert.equal(restoredTasks[0].title, '备份前任务'); // 核对标题
  } finally { // 清理资源
    ctx.cleanup(); // 执行清理
  } // finally 结束
}); // 用例 3 结束

test('Tasks-04: 列表分组、全天逾期判定与仪表盘统计口径一致', () => { // 用例 4
  const nowMs = new Date(2026, 11, 29, 15, 0, 0, 0).getTime(); // 本地 2026-12-29 15:00
  const today = getLocalDayString(0, nowMs); // 2026-12-29
  const yesterday = getLocalDayString(-1, nowMs); // 2026-12-28
  const tomorrow = getLocalDayString(1, nowMs); // 2026-12-30

  const lists = [ // 构造测试清单
    { id: 'l1', name: '产品迭代', color: '#4177f7', sortOrder: 0, isDefault: true, createdAt: 1, updatedAt: 1 }, // 清单 1
    { id: 'l2', name: '个人计划', color: '#f49e34', sortOrder: 1, isDefault: false, createdAt: 1, updatedAt: 1 }, // 清单 2
  ]; // 清单结束

  const sampleTasks = [ // 构造覆盖各状态的样本任务
    // 今天 14:00 截止（已逾期，但属于侧栏“今天到期”，列表分入“已逾期”组）
    { id: 't1', title: '今日已超时', listId: 'l1', isAllDay: false, startAt: null, dueAt: new Date(2026, 11, 29, 14, 0).getTime(), startDate: null, dueDate: null, completedAt: null, sourceDocId: null, createdAt: 1, updatedAt: 1, reminder: null },
    // 今天 18:00 截止（未逾期，列表分入“今天”组）
    { id: 't2', title: '今日未超时', listId: 'l1', isAllDay: false, startAt: null, dueAt: new Date(2026, 11, 29, 18, 0).getTime(), startDate: null, dueDate: null, completedAt: null, sourceDocId: null, createdAt: 2, updatedAt: 2, reminder: null },
    // 全天今天截止（本地日末未到，不逾期，分入“今天”组）
    { id: 't3', title: '全天今天', listId: 'l2', isAllDay: true, startAt: null, dueAt: null, startDate: null, dueDate: today, completedAt: null, sourceDocId: null, createdAt: 3, updatedAt: 3, reminder: null },
    // 全天昨天截止（已过本地日末，逾期）
    { id: 't4', title: '全天昨天逾期', listId: 'l2', isAllDay: true, startAt: null, dueAt: null, startDate: null, dueDate: yesterday, completedAt: null, sourceDocId: null, createdAt: 4, updatedAt: 4, reminder: null },
    // 明天已完成
    { id: 't5', title: '已完成任务', listId: 'l1', isAllDay: true, startAt: null, dueAt: null, startDate: null, dueDate: tomorrow, completedAt: nowMs - 1000, sourceDocId: null, createdAt: 5, updatedAt: 5, reminder: null },
  ]; // 样本结束

  assert.equal(isTaskOverdue(sampleTasks[0], nowMs), true); // 今日 14:00 已逾期
  assert.equal(isTaskOverdue(sampleTasks[2], nowMs), false); // 全天今天未逾期
  assert.equal(isTaskOverdue(sampleTasks[3], nowMs), true); // 全天昨天已逾期

  assert.equal(getTaskDueBucket(sampleTasks[0], nowMs), 0); // 今日超时分入“已逾期”组
  assert.equal(getTaskDueBucket(sampleTasks[1], nowMs), 1); // 今日未超时分入“今天”组
  assert.equal(getTaskDueBucket(sampleTasks[2], nowMs), 1); // 全天今天分入“今天”组

  assert.equal(countTasksForScope(sampleTasks, 'today', nowMs), 3); // 侧栏“今天到期”覆盖今天全部 3 条未完成任务
  assert.equal(countTasksForScope(sampleTasks, 'overdue', nowMs), 2); // 已逾期 2 条
  assert.equal(countTasksForScope(sampleTasks, 'completed', nowMs), 1); // 已完成 1 条
  assert.equal(countTasksForScope(sampleTasks, 'mine', nowMs), 4); // 我负责的显示未完成数 4

  const stats = computeTaskDashboardStats(sampleTasks, lists, 'mine', nowMs); // 计算我负责的仪表盘统计
  assert.equal(stats.total, 5); // 全部 = 已完成 1 + 未完成 4
  assert.equal(stats.completed, 1); // 已完成 1
  assert.equal(stats.open, 4); // 未完成 4
  assert.equal(stats.overdue, 2); // 已逾期 2
  assert.equal(stats.openNotOverdue, 2); // 待办未逾期 2（环图三段互斥 1 + 2 + 2 = 5）
  assert.equal(stats.completionRate, 20); // 完成率 20%
}); // 用例 4 结束

test('Tasks-05: 系统通知单条与多条聚合载荷构造正确', () => { // 用例 5
  const nowMs = new Date(2026, 11, 30, 9, 0, 0, 0).getTime(); // 固定基准时刻 2026-12-30 09:00
  assert.equal(buildSystemNotificationPayload([], nowMs), null); // 空提醒列表不构造通知

  const singlePayload = buildSystemNotificationPayload( // 构造单条提醒载荷
    [
      {
        taskId: 'task_sys_1', // 任务 ID
        planVersion: 2, // 计划版本
        taskTitle: '提交周报', // 任务标题
        listId: 'tlist_daily', // 所属清单
        isAllDay: true, // 全天任务
        dueAt: null, // 无具体时刻
        dueDate: '2026-12-30', // 截止日期
        preset: 'same_day_0900', // 预设
        nextTriggerAt: nowMs, // 触发时间
        claimedBy: 'tab_test', // 领取者
      },
    ],
    nowMs, // 基准时刻
  );
  assert.ok(singlePayload); // 单条载荷非空
  assert.equal(singlePayload.title, '任务提醒'); // 单条标题准确
  assert.equal(singlePayload.body, '提交周报 · 今天 全天 截止'); // 正文包含任务标题与格式化截止时间
  assert.equal(singlePayload.taskId, 'task_sys_1'); // 携带任务 ID 供点击定位
  assert.equal(singlePayload.planVersion, 2); // 携带计划版本供同步已读

  const batchPayload = buildSystemNotificationPayload( // 构造多条提醒聚合载荷（超 3 条检验省略号）
    [
      {
        taskId: 'task_b1', // 任务 1
        planVersion: 1, // 版本 1
        taskTitle: '任务甲', // 标题 1
        listId: 'tlist_daily', // 清单
        isAllDay: true, // 全天
        dueAt: null, // 无时刻
        dueDate: '2026-12-30', // 截止日
        preset: 'same_day_0900', // 预设
        nextTriggerAt: nowMs, // 触发时刻
        claimedBy: 'tab_test', // 领取者
      },
      {
        taskId: 'task_b2', // 任务 2
        planVersion: 3, // 版本 3
        taskTitle: '任务乙', // 标题 2
        listId: 'tlist_daily', // 清单
        isAllDay: true, // 全天
        dueAt: null, // 无时刻
        dueDate: '2026-12-30', // 截止日
        preset: 'same_day_0900', // 预设
        nextTriggerAt: nowMs, // 触发时刻
        claimedBy: 'tab_test', // 领取者
      },
      {
        taskId: 'task_b3', // 任务 3
        planVersion: 1, // 版本 1
        taskTitle: '任务丙', // 标题 3
        listId: 'tlist_daily', // 清单
        isAllDay: true, // 全天
        dueAt: null, // 无时刻
        dueDate: '2026-12-30', // 截止日
        preset: 'same_day_0900', // 预设
        nextTriggerAt: nowMs, // 触发时刻
        claimedBy: 'tab_test', // 领取者
      },
      {
        taskId: 'task_b4', // 任务 4
        planVersion: 1, // 版本 4
        taskTitle: '任务丁', // 标题 4
        listId: 'tlist_daily', // 清单
        isAllDay: true, // 全天
        dueAt: null, // 无时刻
        dueDate: '2026-12-30', // 截止日
        preset: 'same_day_0900', // 预设
        nextTriggerAt: nowMs, // 触发时刻
        claimedBy: 'tab_test', // 领取者
      },
    ],
    nowMs, // 基准时刻
  );
  assert.ok(batchPayload); // 批量载荷非空
  assert.equal(batchPayload.title, '你有 4 条任务提醒'); // 聚合标题展示总数
  assert.equal(batchPayload.body, '任务甲、任务乙、任务丙 等'); // 超过三条时展示前三条并附省略后缀
  assert.equal(batchPayload.taskId, 'task_b1'); // 点击默认定位首条任务
  assert.equal(batchPayload.planVersion, 1); // 附带首条任务版本
}); // 用例 5 结束

test('TASK-07: 任务清单新建与重命名统一拦截空名与重名，默认清单受保护', async () => {
  const ctx = createTempDb('lark-task07-'); // 创建隔离测试数据库。
  try { // 执行清单校验断言。
    await initDatabase(ctx.dbPath); // 初始化数据库与默认清单。
    const created = createTaskList({ name: '研发冲刺' }); // 新建合法清单。
    assert.equal(created.name, '研发冲刺'); // 校验创建成功。

    assert.throws( // 拦截新建空名称清单。
      () => createTaskList({ name: '   ' }),
      /请输入清单名称/,
    );
    assert.throws( // 拦截新建重名清单（忽略前后空白）。
      () => createTaskList({ name: ' 研发冲刺 ' }),
      /已存在/,
    );
    assert.throws( // 拦截重命名为空名称。
      () => updateTaskList(created.id, { name: '  ' }),
      /不能为空/,
    );
    assert.throws( // 拦截重命名为已有默认清单名。
      () => updateTaskList(created.id, { name: '产品迭代' }),
      /已存在/,
    );

    const renamed = updateTaskList(created.id, { name: '研发冲刺 V2' }); // 合法改名。
    assert.equal(renamed?.name, '研发冲刺 V2'); // 校验改名成功。
    const defaultList = listTaskLists().find((item) => item.isDefault); // 查找默认清单。
    assert.ok(defaultList); // 必然存在默认清单。
    assert.throws( // 默认清单受保护不可删除。
      () => deleteTaskList(defaultList.id),
      /默认清单不能删除/,
    );
  } finally { // 释放测试资源。
    ctx.cleanup(); // 清理隔离目录。
  }
});

test('TASK-08: 归档清单后常规列表、侧栏计数与仪表盘统计统一排除其任务，恢复后完整还原', () => {
  const nowMs = new Date(2026, 11, 29, 15, 0, 0, 0).getTime(); // 固定基准时刻。
  const today = getLocalDayString(0, nowMs); // 当天日历日。
  const lists = [ // 构造一份活跃清单与一份已归档清单。
    { id: 'l_active', name: '活跃清单', color: '#4177f7', sortOrder: 0, isDefault: true, archived: false, createdAt: 1, updatedAt: 1 },
    { id: 'l_arch', name: '已归档项目', color: '#9366ed', sortOrder: 1, isDefault: false, archived: true, createdAt: 1, updatedAt: 1 },
  ];
  const sampleTasks = [ // 活跃清单 1 条，已归档清单 2 条（1 未完成今天到期、1 已完成）。
    { id: 't_a1', title: '活跃任务', listId: 'l_active', isAllDay: true, startAt: null, dueAt: null, startDate: null, dueDate: today, completedAt: null, sourceDocId: null, createdAt: 1, updatedAt: 1, reminder: null },
    { id: 't_b1', title: '归档待办', listId: 'l_arch', isAllDay: true, startAt: null, dueAt: null, startDate: null, dueDate: today, completedAt: null, sourceDocId: null, createdAt: 2, updatedAt: 2, reminder: null },
    { id: 't_b2', title: '归档已完成', listId: 'l_arch', isAllDay: true, startAt: null, dueAt: null, startDate: null, dueDate: today, completedAt: nowMs - 1000, sourceDocId: null, createdAt: 3, updatedAt: 3, reminder: null },
  ];

  assert.equal(countTasksForScope(sampleTasks, 'mine', nowMs, lists), 1, '我负责的计数应排除已归档清单'); // 校验 mine 计数。
  assert.equal(countTasksForScope(sampleTasks, 'today', nowMs, lists), 1, '今天到期计数应排除已归档清单'); // 校验 today 计数。
  assert.equal(countTasksForScope(sampleTasks, 'completed', nowMs, lists), 0, '已完成计数应排除已归档清单'); // 校验 completed 计数。
  assert.equal(countTasksForScope(sampleTasks, 'list:l_arch', nowMs, lists), 1, '直接查看已归档清单仍可统计其任务'); // 校验单清单视图可见。

  const statsArchived = computeTaskDashboardStats(sampleTasks, lists, 'mine', nowMs); // 计算常规范围仪表盘统计。
  assert.equal(statsArchived.total, 1, '仪表盘总数应排除已归档清单任务'); // 校验总数。
  assert.equal(statsArchived.listProgress.length, 1, '清单进度应排除已归档清单'); // 校验进度列表。

  const restoredLists = lists.map((item) => (item.id === 'l_arch' ? { ...item, archived: false } : item)); // 模拟取消归档。
  assert.equal(countTasksForScope(sampleTasks, 'mine', nowMs, restoredLists), 2, '取消归档后未完成任务重新计入'); // 校验恢复未完成计数。
  assert.equal(countTasksForScope(sampleTasks, 'completed', nowMs, restoredLists), 1, '取消归档后已完成任务重新计入'); // 校验恢复已完成计数。
  const statsRestored = computeTaskDashboardStats(sampleTasks, restoredLists, 'mine', nowMs); // 重新计算仪表盘。
  assert.equal(statsRestored.total, 3, '取消归档后仪表盘总数恢复完整'); // 校验恢复总数。
  assert.equal(statsRestored.completed, 1, '取消归档后已完成状态不丢失'); // 校验完成状态保留。
});

test('TASK-01/TASK-03/TASK-05: 任务说明与负责人落库兼容旧任务，按负责人精准计数', async () => {
  const ctx = createTempDb('lark-task-f-'); // 创建隔离库。
  try { // 执行升级与读写测试。
    await initDatabase(ctx.dbPath); // 初始化库。
    const defaultList = listTaskLists()[0]; // 取默认清单。
    const mineTask = createTask({ title: '本机接口联调', description: '联调局域网直传接口', assignee: '', listId: defaultList.id }); // 未指定负责人默认归本人。
    const otherTask = createTask({ title: 'UI 走查', description: '核对暗黑主题对比度', assignee: '陈思远', listId: defaultList.id }); // 指定他人负责。
    assert.equal(mineTask.description, '联调局域网直传接口'); // 校验说明落库。
    assert.equal(otherTask.assignee, '陈思远'); // 校验负责人落库。

    const updated = updateTask(mineTask.id, { description: '已完成联调', assignee: '张工' }); // 更新说明与负责人。
    assert.equal(updated?.description, '已完成联调'); // 校验更新说明。
    assert.equal(updated?.assignee, '张工'); // 校验更新负责人。

    const allTasks = listTasks(); // 读取全量任务。
    assert.equal(countTasksForScope(allTasks, 'all', Date.now(), listTaskLists(), '张工'), 2, '全部任务计数包含所有人');
    assert.equal(countTasksForScope(allTasks, 'mine', Date.now(), listTaskLists(), '张工'), 1, '我负责的仅计入本人与未指定任务');
  } finally { // 清理资源。
    ctx.cleanup(); // 删除隔离目录。
  }
});
