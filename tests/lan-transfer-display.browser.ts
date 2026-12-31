/** 前端文件传输展示回归：使用 DOM 类型检查生产 Hook；Node 执行时 HTTP 使用合成响应，不访问用户资料。 */
import assert from 'node:assert/strict'; // 对可观察速度执行严格断言。
import test from 'node:test'; // 使用项目现有原生测试运行器。
import { useLanTransfers } from '../src/features/lan/useLanTransfers'; // 验证聊天和文件中心共用的生产 Hook。
import type { LanFileTransfer } from '../src/types/lan'; // 明确合成任务的共享契约。
import { browserAvailable, runBrowserFixture } from './browserHarness'; // 使用隔离浏览器验证真实文件中心组件。

/** 无参数异步回调；验证输入栏重排后的发送、输入法保护、长文和附件入口，不连接真实设备。 */
test('聊天输入条布局保留既有发送快捷键和附件能力', {
  skip: browserAvailable ? false : '未找到 Chromium 浏览器', // 明确报告缺少浏览器的验证范围。
}, async () => {
  await runBrowserFixture('tests/chat-composer.browser.ts'); // 使用生产消息组件及原有输入处理函数。
});

/** 无参数异步回调；验证一级栏加号菜单仅含原有三项及消息弹窗迁移后的完整交互。 */
test('头像右侧加号菜单迁移建群、群发与广播入口', {
  skip: browserAvailable ? false : '未找到 Chromium 浏览器', // 浏览器缺失时明确报告未验证。
}, async () => {
  await runBrowserFixture('tests/rail-collab.browser.ts'); // 使用真实组件、DOM、公共菜单及消息弹窗。
});

/** 无参数异步回调；用独立浏览器验证设置五个页面的自动保存、并发修改、失败重试与离页保存。 */
test('设置所有页面修改后自动保存且连续输入不丢失', {
  skip: browserAvailable ? false : '未找到 Chromium 浏览器', // 明确标识无法运行浏览器的环境。
}, async () => {
  await runBrowserFixture('tests/settings-autosave.browser.ts'); // 运行生产组件及生产业务 Hook，HTTP 使用隔离桩。
});

/** 无参数异步回调；验证选择、取消、失败重试和离页清理，宿主能力使用测试桩，不读取用户文件。 */
test('文件中心共享通过选择文件或目录发布', {
  skip: browserAvailable ? false : '未找到 Chromium 浏览器', // 缺少本地浏览器时明确报告未验证。
}, async () => {
  await runBrowserFixture('tests/lan-share-selection.browser.ts'); // 编译并运行生产组件，不复制模板实现。
});

/** 无参数测试回调；验证采样单位与停止、恢复边界，测试桩随用例自动恢复。 */
test('实际进度测速使用字节每秒，暂停恢复及重试不沿用历史字节', async (context) => {
  let now = 1000; // 测试单调时间，单位毫秒，由用例推进而非真实等待。
  const task: LanFileTransfer = { // 合成任务，全部数据仅存在当前用例内存。
    id: 'speed-test', // 稳定任务编号。
    conversationId: 'test-dm', // 合成会话编号。
    peerDeviceId: 'test-peer', // 合成收件人编号。
    peerName: '测试接收人', // 合成展示名称。
    direction: 'receive', // 代表本机实际接收进度。
    isFolder: false, // 普通文件场景。
    name: 'speed.bin', // 不读取磁盘的合成名称。
    totalBytes: 10_000_000, // 足够容纳各轮采样的总字节数。
    transferredBytes: 1000, // 首次已有进度不应计为瞬时速度。
    status: 'transferring', // 初始处于传输中。
    savePath: '', // 不访问实际路径。
    manifest: [], // 单文件无需目录明细。
    errorMessage: '', // 初始没有异常。
    favorited: false, // 无收藏状态。
    createdAt: 1, // 固定合成创建时间。
    updatedAt: 1, // 固定合成更新时间。
  };
  /** 无参数时钟桩；返回当前合成单调毫秒，不产生副作用。 */
  context.mock.method(performance, 'now', () => now); // 精确验证速度换算，不引入计时抖动。
  /** 无参数 HTTP 桩；返回当前任务快照，不访问网络或资料库。 */
  context.mock.method(globalThis, 'fetch', async () => Response.json({ transfers: [task] })); // 仍通过生产 API 的 JSON 解析路径。
  const transfers = useLanTransfers(); // 两处 UI 共用的生产状态源。
  await transfers.refreshTransfers(); // 第一次仅建立采样基线。
  assert.equal(transfers.transferSpeedMap.value[task.id], 0); // 历史字节不会形成虚假峰值。
  now += 500; // 时间推进半秒，与界面刷新间隔一致。
  task.transferredBytes += 524288; // 实际增加半 MiB。
  await transfers.refreshTransfers(); // 读取新增字节并计算速度。
  assert.equal(transfers.transferSpeedMap.value[task.id], 1048576); // 半秒半 MiB 对应每秒一 MiB。
  task.status = 'paused'; // 模拟对端或本机暂停。
  await transfers.refreshTransfers(); // 停止传输后必须清理速度与样本。
  assert.equal(transfers.transferSpeedMap.value[task.id], undefined); // 暂停不能残留活动速度。
  now += 60000; // 暂停一分钟，不应稀释恢复后的测速。
  task.status = 'transferring'; // 恢复相同任务。
  await transfers.refreshTransfers(); // 恢复首轮重建基线。
  assert.equal(transfers.transferSpeedMap.value[task.id], 0); // 不跨暂停时长求平均。
  now += 500; // 再推进半秒。
  task.transferredBytes += 1024; // 恢复后增加一 KiB。
  await transfers.refreshTransfers(); // 计算恢复后的独立速度。
  assert.equal(transfers.transferSpeedMap.value[task.id], 2048); // 实际两 KiB 每秒。
  now += 500; // 推进重试后的采样时间。
  task.transferredBytes = 0; // 模拟取消后重试，进度归零。
  await transfers.refreshTransfers(); // 不把回退的字节算成负速度。
  assert.equal(transfers.transferSpeedMap.value[task.id], 0); // 重试重新建立基线。
  task.status = 'completed'; // 模拟真实完成终态。
  await transfers.refreshTransfers(); // 完成后移除实时速度。
  assert.deepEqual(transfers.transferSpeedMap.value, {}); // 不展示已经结束任务的旧速度。
});
