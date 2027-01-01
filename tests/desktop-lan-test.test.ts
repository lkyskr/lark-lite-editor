/** 双实例显式参数、端口与资料隔离回归；纯配置检查不打开真实窗口或资料库。 */
import assert from 'node:assert/strict'; // 严格断言隔离边界。
import path from 'node:path'; // 构造合成目录。
import fs from 'node:fs/promises'; // 仅在新建临时目录验证测试资料保护。
import os from 'node:os'; // 使用系统隔离临时目录。
import { createRequire } from 'node:module'; // 加载与正式主进程相同的 CJS 配置。
import test from 'node:test'; // 项目现有测试运行器。
import { assemblePortableBundle, buildDualLauncherScript } from '../scripts/assemble-portable.mjs'; // 验证显式入口及重复打包不清理已有测试资料。

/** 单个测试实例的固定配置契约。 */
interface TestConfig {
  slot: string; // A 或 B 槽位。
  root: string; // 测试会话根目录。
  profileRoot: string; // 当前槽位独立便携目录。
  apiPort: number; // 当前回环管理端口。
  tcpPort: number; // 当前文件/消息端口。
  udpPort: number; // 当前 UDP 发现端口。
  peerTcpPort: number; // 另一端消息端口。
  peerUdpPort: number; // 另一端发现端口。
  hidden: boolean; // 自动验证可见性标志。
}

/** 纯配置模块契约，不依赖 Electron 运行时。 */
interface TestConfigModule {
  resolveLocalLanTest: (args: string[], exePath: string, env?: NodeJS.ProcessEnv) => TestConfig | null; // 解析显式参数，不写磁盘。
  applyLocalLanTest: (config: TestConfig, env?: NodeJS.ProcessEnv) => void; // 只写入指定环境对象。
}

const require = createRequire(import.meta.url); // 当前测试的 CJS 加载器。
const configModule = require('../desktop/localLanTest.cjs') as TestConfigModule; // 与主进程及启动器共用配置实现。

test('本机双实例仅由显式参数启用，A/B 目录、端口和对端映射相互隔离', () => { // 无参数回调；全部输入均为合成路径。
  const executable = path.resolve('fake-portable/app/FlyNote.exe'); // 不启动或读取此合成程序。
  const root = path.resolve('fake-local-test'); // 合成测试根目录，不创建磁盘对象。
  const environment = { LARK_LAN_TEST_ROOT: root, LARK_DATA_DIR: 'real-data', LARK_USER_DATA_DIR: 'real-profile' }; // 模拟应被隔离的继承环境。
  assert.equal(configModule.resolveLocalLanTest([], executable, environment), null); // 正式启动不因环境中有测试根目录而开启测试。
  const first = configModule.resolveLocalLanTest(['--lan-test=A'], executable, environment)!; // 合成 A 配置。
  const second = configModule.resolveLocalLanTest(['--lan-test=B'], executable, environment)!; // 合成 B 配置。
  assert.notEqual(first.profileRoot, second.profileRoot); // 不共享库、profile 或锁。
  assert.equal(new Set([first.apiPort, second.apiPort, first.tcpPort, second.tcpPort, first.udpPort, second.udpPort]).size, 6); // 六个端口互不冲突。
  assert.equal(first.peerTcpPort, second.tcpPort); // 消息对端互补。
  assert.equal(second.peerUdpPort, first.udpPort); // UDP 对端互补。
  assert.equal(first.hidden, false); // 人工入口默认显示窗口。
  const changed: NodeJS.ProcessEnv = { ...environment }; // 仅修改测试环境副本。
  configModule.applyLocalLanTest(first, changed); // 模拟主进程启动注入。
  assert.equal(changed.LARK_DATA_DIR, path.join(root, 'A', 'data')); // 不沿用真实库配置。
  assert.equal(changed.LARK_USER_DATA_DIR, path.join(root, 'A', 'userData')); // Chromium 和单实例锁隔离。
  assert.equal(environment.LARK_DATA_DIR, 'real-data'); // 调用方原环境未被解析方法修改。
  assert.throws(() => configModule.resolveLocalLanTest(['--lan-test=C'], executable), /只能/); // 不接受任意模式槽位。
  assert.throws(() => configModule.resolveLocalLanTest(['--lan-test'], executable), /只能/); // 缺少槽位不能意外退回正式资料库。
  assert.throws(() => configModule.resolveLocalLanTest(['--lan-test=A', '--lan-test=B'], executable), /只能/); // 不允许一个进程同时冒充两端。
  const launcher = buildDualLauncherScript(); // 便携入口使用相同显式开关。
  assert.match(launcher, /--lan-test=A/); // A 参数存在。
  assert.match(launcher, /--lan-test=B/); // B 参数存在。
  assert.match(launcher, /app\\FlyNote\.exe/); // 不绕过当前便携程序启动另一套壳层。
});

test('便携包分发双实例入口，已有 lan-test 资料时拒绝重复组装', async () => { // 无参数回调，所有文件都由本用例创建。
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lark-dual-layout-')); // 本次合成资料根。
  try {
    const source = path.join(root, 'source'); // 合成程序目录，不读取实际分发包。
    const output = path.join(root, 'portable'); // 被测试的便携输出根。
    await fs.mkdir(source); // 创建模拟程序位置。
    await fs.writeFile(path.join(source, 'FlyNote.exe'), 'synthetic executable'); // 只满足布局验证，不执行模拟文件。
    const options = { // 本次测试明确的组装参数。
      appSourceDir: source, // 模拟纯程序目录。
      outputDir: output, // 当前用例独占输出。
      version: 'test', // 不影响实际版本或资料。
    };
    await assemblePortableBundle(options); // 首次创建空资料目录和两种启动器。
    const launcher = await fs.readFile(path.join(output, 'FlyNote-双实例测试.cmd'), 'utf8'); // 查看实际分发的显式测试入口。
    assert.match(launcher, /--lan-test=A/); // 第一窗口确实使用隔离模式。
    assert.match(launcher, /--lan-test=B/); // 第二窗口也有明确槽位。
    const testData = path.join(output, 'lan-test', 'A', 'received'); // 模拟已被用户用于测试的隔离目录。
    await fs.mkdir(testData, { recursive: true }); // 创建模拟接收位置。
    await fs.writeFile(path.join(testData, 'keep.txt'), 'keep test data'); // 表示不能被组装脚本删除的既有资料。
    await assert.rejects(assemblePortableBundle(options), /禁止覆盖: lan-test/); // 不能为重建程序而清空测试成果。
    assert.equal(await fs.readFile(path.join(testData, 'keep.txt'), 'utf8'), 'keep test data'); // 原有内容逐字节保留。
  } finally {
    await fs.rm(root, { recursive: true, force: true }); // 只清理 mkdtemp 创建的本次目录。
  }
});
