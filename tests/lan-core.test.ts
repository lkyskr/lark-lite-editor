/** 局域网工作台阶段 B 后端集成测试：覆盖设置校验、数值边界、设备去重、本地备注保护与手动添加拦截。 */
import assert from 'node:assert/strict'; // 引入严格断言工具。
import fs from 'node:fs'; // 文件系统模块。
import os from 'node:os'; // 系统临时目录模块。
import path from 'node:path'; // 路径拼接模块。
import test from 'node:test'; // Node 原生测试框架。
import { closeDatabase, initDatabase } from '../server/db'; // 数据库初始化与关闭入口。
import {
  addManualDevice,
  getLanSettings,
  isValidIpv4,
  listLanDevices,
  markStaleDevicesOffline,
  updateLanSettings,
  updateLocalDeviceMeta,
  upsertDiscoveredDevice,
} from '../server/services/lan/lanStore'; // 被测局域网持久化与校验服务。
import {
  buildContactDepartmentTree,
  extractPinyinInitials,
} from '../src/features/lan/contactHelpers'; // 被测通讯录拼音首字母与部门树筛选纯函数。

/** 创建本用例独占的隔离数据库临时目录。 */
function createTempLanEnv(prefix: string): { dbPath: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); // 创建唯一临时目录。
  const dbPath = path.join(dir, 'lark_lite.db'); // 临时库路径。
  return { // 返回路径与清理回调。
    dbPath, // 数据库路径。
    cleanup: () => { // 清理函数。
      closeDatabase(); // 先释放 SQLite 连接。
      fs.rmSync(dir, { recursive: true, force: true }); // 删除临时目录。
    },
  };
}

test('SET-01/SET-06: 个人资料空姓名拦截与数值边界校验失败不覆盖上次已保存值', async () => {
  const env = createTempLanEnv('lark-lan-set-'); // 隔离环境。
  try { // 执行设置校验回归。
    await initDatabase(env.dbPath); // 初始化隔离库。
    const initial = getLanSettings(); // 首次读取应自动生成稳定 deviceId。
    assert.ok(initial.deviceId.startsWith('dev_'), '应生成稳定设备编号'); // 校验设备编号格式。

    const saved = updateLanSettings({ // 保存合法个人资料与数值配置。
      displayName: '张工',
      department: '基础架构部',
      status: 'busy',
      autoReplyText: '会议中，稍后回复',
      scanIntervalSec: 20,
      speedLimitMbps: 12.5,
      historyRetentionDays: 30,
    });
    assert.equal(saved.displayName, '张工'); // 校验姓名更新。
    assert.equal(saved.status, 'busy'); // 校验状态更新。

    assert.throws(() => updateLanSettings({ displayName: '   ' }), /姓名不能为空/); // 拦截空姓名（SET-01）。
    assert.throws(() => updateLanSettings({ scanIntervalSec: -5 }), /刷新间隔/); // 拦截负刷新间隔（SET-06）。
    assert.throws(() => updateLanSettings({ speedLimitMbps: -1 }), /不能为负数/); // 拦截负限速（SET-06）。
    assert.throws(() => updateLanSettings({ historyRetentionDays: -10 }), /不能为负数/); // 拦截负保留天数（SET-06）。

    const afterRejected = getLanSettings(); // 校验失败后旧值保持不变。
    assert.equal(afterRejected.displayName, '张工'); // 姓名未受污染。
    assert.equal(afterRejected.scanIntervalSec, 20); // 刷新间隔未变。
    assert.equal(afterRejected.speedLimitMbps, 12.5); // 限速未变。
    assert.equal(afterRejected.historyRetentionDays, 30); // 保留天数未变。

    closeDatabase(); // 模拟重启应用。
    await initDatabase(env.dbPath); // 重新打开同一库。
    const reloaded = getLanSettings(); // 验证持久化。
    assert.equal(reloaded.deviceId, initial.deviceId, '重启后设备编号保持稳定'); // 稳定设备 ID。
    assert.equal(reloaded.displayName, '张工'); // 姓名持久保留。
  } finally { // 释放资源。
    env.cleanup(); // 清理隔离目录。
  }
});

test('LAN-03/LAN-04/LAN-05: 设备去重不覆写本地备注、手动添加校验合法性与超时离线', async () => {
  const env = createTempLanEnv('lark-lan-dev-'); // 隔离环境。
  try { // 执行设备发现与通讯录校验测试。
    await initDatabase(env.dbPath); // 初始化库。
    assert.equal(isValidIpv4('999.0.0.1'), false); // 非法八位组应拒绝。
    assert.equal(isValidIpv4('10.0.0.21'), true); // 合法 IPv4 应放行。

    const peer1 = upsertDiscoveredDevice({ // 首次发现对端设备。
      deviceId: 'dev_peer_001',
      displayName: '陈思远',
      department: '后端组',
      hostname: 'DESKTOP-CSY',
      ip: '192.168.1.20',
      status: 'online',
    });
    assert.equal(peer1.displayName, '陈思远'); // 校验入库。

    const updatedMeta = updateLocalDeviceMeta('dev_peer_001', { // 维护本地备注、分组、星标（LAN-03）。
      remark: '思远哥',
      localGroup: '核心接口人',
      starred: true,
    });
    assert.equal(updatedMeta?.remark, '思远哥'); // 校验备注保存。
    assert.equal(updatedMeta?.starred, true); // 校验星标保存。

    const rediscovered = upsertDiscoveredDevice({ // 对端切换网卡 IP 后重新发现同一 deviceId（LAN-05）。
      deviceId: 'dev_peer_001',
      displayName: '陈思远',
      department: '平台研发部',
      ip: '192.168.2.88',
      status: 'busy',
    });
    assert.equal(listLanDevices().length, 1, '同一设备换网卡不应重复建人'); // 校验按 deviceId 去重。
    assert.equal(rediscovered.ip, '192.168.2.88', '应更新为最新 IP'); // 校验地址更新。
    assert.equal(rediscovered.remark, '思远哥', '远端刷新名片不得覆盖本机备注'); // 校验备注保护。
    assert.equal(rediscovered.localGroup, '核心接口人', '远端刷新不得覆盖本机分组'); // 校验分组保护。

    const clearedRemark = updateLocalDeviceMeta('dev_peer_001', { remark: '' }); // 清空备注恢复原名。
    assert.equal(clearedRemark?.remark, ''); // 备注已清空。

    const localIps = new Set(['192.168.1.10']); // 模拟本机网卡 IP。
    assert.throws(() => addManualDevice({ ip: '999.0.0.1' }, localIps), /合法的 IPv4/); // 拦截非法 IP（LAN-04）。
    assert.throws(() => addManualDevice({ ip: '192.168.1.10' }, localIps), /本机地址/); // 拦截本机地址（LAN-04）。
    assert.throws(() => addManualDevice({ ip: '192.168.2.88' }, localIps), /已存在/); // 拦截重复地址（LAN-04）。

    const manual = addManualDevice({ ip: '10.0.0.21' }, localIps); // 添加合法新跨网段设备。
    assert.equal(manual.department, '跨网段'); // 归入跨网段。
    assert.equal(manual.status, 'offline'); // 未连通前不误标已直连。
    assert.equal(listLanDevices().length, 2); // 总数增加 1 台。

    const offlined = markStaleDevicesOffline(60_000, Date.now() + 120_000); // 模拟心跳超时转离线。
    assert.equal(offlined, 1, '超时的在线设备应转为离线'); // 校验离线转换。
  } finally { // 释放资源。
    env.cleanup(); // 清理隔离目录。
  }
});

test('LAN-01: 通讯录支持拼音首字母、原姓名、主机、部门、IP 检索及分类部门树计数一致', () => {
  assert.equal(extractPinyinInitials('陈思远'), 'csy'); // 校验中文拼音首字母提取。
  const sampleDevices = [ // 构造覆盖不同状态、备注、星标与屏蔽的样本设备。
    { deviceId: 'd1', displayName: '陈思远', remark: '思远哥', department: '后端组', localGroup: '核心组', hostname: 'SRV-CSY', appVersion: '1.0.0', ip: '192.168.1.20', port: 3001, status: 'online' as const, starred: true, blocked: false, isManual: false, lastSeenAt: 100, createdAt: 100, updatedAt: 100 },
    { deviceId: 'd2', displayName: '沈毅', remark: '', department: '测试组', localGroup: '', hostname: 'QA-SY', appVersion: '1.0.0', ip: '192.168.1.35', port: 3001, status: 'offline' as const, starred: false, blocked: false, isManual: false, lastSeenAt: 100, createdAt: 100, updatedAt: 100 },
    { deviceId: 'd3', displayName: '周悦', remark: '', department: '后端组', localGroup: '', hostname: 'DEV-ZY', appVersion: '1.0.0', ip: '192.168.1.40', port: 3001, status: 'online' as const, starred: false, blocked: true, isManual: false, lastSeenAt: 100, createdAt: 100, updatedAt: 100 },
  ];

  const byPinyin = buildContactDepartmentTree(sampleDevices, 'all', 'csy'); // 按原姓名拼音首字母搜索。
  assert.equal(byPinyin.length, 1); // 命中 1 个分组（核心组）。
  assert.equal(byPinyin[0].name, '核心组'); // 本地分组优先于远端部门。
  assert.equal(byPinyin[0].items[0].deviceId, 'd1'); // 命中陈思远。

  const byIp = buildContactDepartmentTree(sampleDevices, 'all', '192.168.1.35'); // 按 IP 搜索。
  assert.equal(byIp[0].items[0].deviceId, 'd2'); // 命中沈毅。

  const onlineTree = buildContactDepartmentTree(sampleDevices, 'online', ''); // 在线分类排除离线与已屏蔽。
  assert.equal(onlineTree.reduce((sum, g) => sum + g.items.length, 0), 1); // 仅陈思远。

  const blockedTree = buildContactDepartmentTree(sampleDevices, 'blocked', ''); // 已屏蔽分类仅含周悦。
  assert.equal(blockedTree.length, 1); // 1 个分组。
  assert.equal(blockedTree[0].items[0].deviceId, 'd3'); // 命中周悦。
});
