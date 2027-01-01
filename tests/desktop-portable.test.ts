/** T02 便携版独立数据目录、只换 app/ 升级与跨机器整目录迁移回归测试。 */
import assert from 'node:assert/strict'; // 引入严格断言工具。
import { spawn, type ChildProcess } from 'node:child_process'; // 启动独立隔离后端子进程验证跨路径运行。
import fs from 'node:fs'; // 同步文件存在性与目录检查。
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'; // 异步创建资料及临时目录、复制便携包与读写测试文件。
import { createRequire } from 'node:module'; // 从 ESM 测试文件加载 CommonJS 便携路径模块。
import net from 'node:net'; // 分配本机临时空闲端口避免端口冲突。
import os from 'node:os'; // 获取系统临时目录隔离测试数据。
import path from 'node:path'; // 构造跨平台文件路径。
import test from 'node:test'; // 使用 Node.js 原生测试框架。
import { assemblePortableBundle } from '../scripts/assemble-portable.mjs'; // 引入便携目录组装函数。

/** 便携目录布局结构类型声明（与 desktop/portablePaths.cjs 返回结构一致）。 */
interface PortableLayoutInfo {
  portableRoot: string; // 便携根目录绝对路径。
  appDir: string; // 标准程序子目录路径。
  exeDir: string; // 实际可执行文件所在目录路径。
  isAppSubdir: boolean; // 程序是否位于标准 app/ 子目录内。
  dataDir: string; // 数据库与图片根目录路径。
  uploadsDir: string; // 上传图片子目录路径。
  backupsDir: string; // 备份根目录路径。
  userDataDir: string; // 配置与草稿目录路径。
}

/** 便携路径模块导出契约类型。 */
interface PortablePathsModule {
  resolvePortableRoot: (exePath: string, env?: NodeJS.ProcessEnv) => string; // 解析便携根目录。
  resolvePortableLayout: (exePath: string, env?: NodeJS.ProcessEnv) => PortableLayoutInfo; // 解析完整目录布局。
  ensurePortableDirectories: (layout: PortableLayoutInfo) => void; // 同步创建独立用户目录。
  applyPortableEnv: (layout: PortableLayoutInfo, env?: NodeJS.ProcessEnv) => void; // 注入环境变量。
}

const requireModule = createRequire(import.meta.url); // 为当前测试模块创建 CJS 加载器。
const portablePaths = requireModule('../desktop/portablePaths.cjs') as PortablePathsModule; // 加载待测便携路径模块。
const SAMPLE_PNG_BASE64 = // 合法的 1x1 像素 PNG 图片 Base64 数据，用于验证图片上传与迁移回读。
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const SAMPLE_PNG_DATA_URL = `data:image/png;base64,${SAMPLE_PNG_BASE64}`; // 上传接口所需的 DataURL 格式。
const SAMPLE_PNG_BYTES = Buffer.from(SAMPLE_PNG_BASE64, 'base64'); // 解码后的期望原始字节序列。

/**
 * 分配一个本机空闲 TCP 端口，避免与开发或桌面默认端口冲突。
 * @returns {Promise<number>} 可用的本机端口号。
 */
async function allocateFreePort(): Promise<number> {
  return new Promise((resolve, reject) => { // 使用临时 TCP 服务探测空闲端口。
    const server = net.createServer(); // 创建临时监听句柄。
    server.listen(0, '127.0.0.1', () => { // 由系统分配空闲端口。
      const address = server.address(); // 读取绑定结果。
      if (!address || typeof address === 'string') { // 校验返回地址对象。
        server.close(); // 关闭临时监听。
        reject(new Error('无法获取临时空闲端口')); // 异常退出。
        return; // 终止回调。
      }
      const allocatedPort = address.port; // 保存已分配端口。
      server.close(() => { // 释放端口后交给测试后端使用。
        resolve(allocatedPort); // 返回端口号。
      });
    });
    server.on('error', reject); // 透传监听异常。
  });
}

/**
 * 启动绑定到指定便携目录布局的独立后端服务子进程。
 * @param {PortableLayoutInfo} layout 待验证的便携目录布局。
 * @returns {Promise<{ baseUrl: string; stop: () => Promise<void> }>} 服务地址与优雅关闭句柄。
 */
async function startPortableServer(layout: PortableLayoutInfo): Promise<{ baseUrl: string; stop: () => Promise<void> }> {
  const port = await allocateFreePort(); // 分配隔离测试端口。
  const baseUrl = `http://127.0.0.1:${port}`; // 拼接本地服务基础地址。
  const tsxBin = path.resolve(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs'); // 定位 tsx 启动入口。
  const childEnv: NodeJS.ProcessEnv = { // 构造隔离环境变量，不污染父进程。
    ...process.env, // 继承系统基础路径变量。
    API_PORT: String(port), // 指定隔离端口。
    LARK_BACKUP_MINUTES: '0', // 禁用定时备份避免干扰测试。
  };
  portablePaths.applyPortableEnv(layout, childEnv); // 按 T02 规则注入 data/、backups/、userData/ 路径。

  const proc: ChildProcess = spawn(process.execPath, [tsxBin, 'server/index.ts'], { // 启动真实后端进程。
    cwd: process.cwd(), // 在仓库根目录执行以便解析源码。
    env: childEnv, // 传入便携目录环境变量。
    stdio: 'pipe', // 隔离标准输出防止污染测试报告。
  });

  const stop = async (): Promise<void> => { // 定义优雅关闭方法。
    if (proc.exitCode !== null || proc.killed) { // 已退出时无需重复终止。
      return; // 直接返回。
    }
    await new Promise<void>((resolve) => { // 等待子进程退出并释放 SQLite 句柄。
      const timer = setTimeout(() => { // 兜底超时防止测试卡死。
        resolve(); // 超时后放行。
      }, 3000);
      proc.once('exit', () => { // 子进程正常退出时清理超时器。
        clearTimeout(timer); // 取消兜底计时器。
        resolve(); // 完成关闭。
      });
      proc.kill(); // 发送终止信号关闭后端服务。
    });
  };

  const deadline = Date.now() + 10000; // 最长等待 10 秒服务就绪。
  while (Date.now() < deadline) { // 轮询健康检查接口确认服务可访问。
    try { // 尝试请求健康接口。
      const response = await fetch(`${baseUrl}/api/health`); // 发送健康检查请求。
      if (response.ok) { // 服务就绪时返回控制句柄。
        return { baseUrl, stop }; // 返回访问地址与关闭函数。
      }
    } catch { // 服务尚未监听完成时忽略连接拒绝。
      // 继续短暂等待重试。
    }
    await new Promise((resolve) => { // 间隔 80 毫秒后再次探测。
      setTimeout(resolve, 80); // 触发延时。
    });
  }

  await stop(); // 启动超时时清理残留子进程。
  throw new Error('便携测试后端启动超时'); // 抛出明确失败原因。
}

test('T02 便携路径解析：app/ 子目录布局、旧扁平布局与环境变量覆盖', async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'lark-t02-paths-')); // 创建隔离临时目录。
  try { // 测试结束后统一清理临时目录。
    const standardExe = path.join(tempRoot, 'portable', 'app', 'FlyNote.exe'); // 标准 T02 可执行文件路径。
    const standardLayout = portablePaths.resolvePortableLayout(standardExe, {}); // 解析标准布局。

    assert.equal(standardLayout.portableRoot, path.join(tempRoot, 'portable')); // 便携根目录应位于 app/ 上一级。
    assert.equal(standardLayout.appDir, path.join(tempRoot, 'portable', 'app')); // 程序目录指向 app/。
    assert.equal(standardLayout.isAppSubdir, true); // 正确识别为标准 app/ 分离布局。
    assert.equal(standardLayout.dataDir, path.join(tempRoot, 'portable', 'data')); // data/ 与 app/ 同级。
    assert.equal(standardLayout.uploadsDir, path.join(tempRoot, 'portable', 'data', 'uploads')); // uploads/ 位于 data/ 下。
    assert.equal(standardLayout.backupsDir, path.join(tempRoot, 'portable', 'backups')); // backups/ 与 app/ 同级。
    assert.equal(standardLayout.userDataDir, path.join(tempRoot, 'portable', 'userData')); // userData/ 与 app/ 同级。

    portablePaths.ensurePortableDirectories(standardLayout); // 初始化全部独立用户目录。
    assert.equal(fs.existsSync(standardLayout.dataDir), true); // 验证 data/ 已创建。
    assert.equal(fs.existsSync(standardLayout.uploadsDir), true); // 验证 data/uploads/ 已创建。
    assert.equal(fs.existsSync(standardLayout.backupsDir), true); // 验证 backups/ 已创建。
    assert.equal(fs.existsSync(standardLayout.userDataDir), true); // 验证 userData/ 已创建。

    const flatExe = path.join(tempRoot, 'legacy-flat', 'FlyNote.exe'); // 旧版扁平布局路径。
    const flatLayout = portablePaths.resolvePortableLayout(flatExe, {}); // 解析扁平布局。
    assert.equal(flatLayout.portableRoot, path.join(tempRoot, 'legacy-flat')); // 兼容回退到 exe 所在目录。
    assert.equal(flatLayout.isAppSubdir, false); // 标记为非 app/ 子目录布局。

    const customRoot = path.join(tempRoot, 'custom-root'); // 自定义便携根目录。
    const customData = path.join(tempRoot, 'custom-data'); // 自定义数据目录。
    const overrideLayout = portablePaths.resolvePortableLayout(standardExe, { // 传入环境变量覆盖。
      LARK_PORTABLE_ROOT: customRoot, // 覆盖根目录。
      LARK_DATA_DIR: customData, // 单独覆盖数据目录。
    });
    assert.equal(overrideLayout.portableRoot, customRoot); // 根目录覆盖生效。
    assert.equal(overrideLayout.dataDir, customData); // 数据目录覆盖生效。
    assert.equal(overrideLayout.backupsDir, path.join(customRoot, 'backups')); // 未覆盖项跟随新根目录。
    assert.equal(overrideLayout.userDataDir, path.join(customRoot, 'userData')); // 未覆盖项跟随新根目录。
  } finally { // 释放临时目录。
    await rm(tempRoot, { recursive: true, force: true }); // 清理隔离目录。
  }
});

test('T02 便携包组装：生成 app/ 同级独立目录并拦截混入用户数据', async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'lark-t02-assemble-')); // 创建隔离临时目录。
  try { // 确保清理临时文件。
    const mockAppSrc = path.join(tempRoot, 'win-unpacked'); // 模拟 electron-builder 输出的纯程序目录。
    const portableOutput = path.join(tempRoot, 'portable-out'); // 目标便携输出目录。
    fs.mkdirSync(mockAppSrc, { recursive: true }); // 创建模拟程序源目录。
    await writeFile(path.join(mockAppSrc, 'FlyNote.exe'), 'mock-binary-v1', 'utf8'); // 写入模拟主程序。

    const result = await assemblePortableBundle({ // 执行便携目录组装。
      appSourceDir: mockAppSrc, // 程序源目录。
      outputDir: portableOutput, // 组装输出目录。
      version: '1.0.0', // 版本号。
    });

    assert.equal(fs.existsSync(path.join(result.appDir, 'FlyNote.exe')), true); // 主程序位于 app/ 内。
    assert.equal(fs.existsSync(result.dataDir), true); // 同级存在 data/。
    assert.equal(fs.existsSync(result.uploadsDir), true); // 存在 data/uploads/。
    assert.equal(fs.existsSync(result.backupsDir), true); // 同级存在 backups/。
    assert.equal(fs.existsSync(result.userDataDir), true); // 同级存在 userData/。
    assert.equal(fs.existsSync(result.launcherPath), true); // 根目录存在启动脚本。
    assert.equal(fs.existsSync(result.readmePath), true); // 根目录存在说明文档。

    const launcherContent = await readFile(result.launcherPath, 'utf8'); // 读取启动脚本内容。
    assert.match(launcherContent, /app\\FlyNote\.exe/); // 校验启动脚本指向 app/ 下主程序。

    fs.mkdirSync(path.join(mockAppSrc, 'data'), { recursive: true }); // 人为在程序源目录塞入违规 data/。
    await assert.rejects( // 期望组装脚本明确拒绝包含用户数据的程序源目录。
      async () => {
        await assemblePortableBundle({ // 再次尝试组装。
          appSourceDir: mockAppSrc, // 含违规目录的源路径。
          outputDir: path.join(tempRoot, 'portable-rejected'), // 目标路径。
          version: '1.0.0', // 版本号。
        });
      },
      /禁止打包的用户目录/, // 断言抛出明确拦截原因。
    );
  } finally { // 清理临时目录。
    await rm(tempRoot, { recursive: true, force: true }); // 删除测试目录。
  }
});

/** 无参数异步回调；验证重复组装替换程序、清理旧程序文件且保留四类用户资料。 */
test('重复组装固定目录自动覆盖程序并保留用户资料', async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'portable-overwrite-')); // 隔离目录，避免接触真实用户资料。
  const appSourceDir = path.join(tempRoot, 'source'); // 模拟新程序源目录。
  const outputDir = path.join(tempRoot, 'portable'); // 两次构建共用的固定输出路径。
  try { // 成功或失败都清理测试创建的目录。
    await mkdir(appSourceDir, { recursive: true }); // 创建隔离程序源目录。
    await writeFile(path.join(appSourceDir, 'flyNote.exe'), 'new-app'); // 新程序内容，用来验证覆盖结果。
    await assemblePortableBundle({ appSourceDir, outputDir, version: '1.0.0' }); // 首次构建生成标准布局。
    await writeFile(path.join(outputDir, 'app', 'obsolete.txt'), 'old-app'); // 模拟新版已移除的旧程序资源。
    for (const directoryName of ['data', 'backups', 'userData', 'lan-test']) { // directoryName 为每类必须保留的资料目录名。
      await mkdir(path.join(outputDir, directoryName), { recursive: true }); // 补齐隔离测试目录。
      await writeFile(path.join(outputDir, directoryName, 'keep.txt'), directoryName); // 写入可核验的用户资料样本。
    }
    await assemblePortableBundle({ appSourceDir, outputDir, version: '1.0.1' }); // 原地重建，不要求用户迁移或删除资料。
    assert.equal(await readFile(path.join(outputDir, 'app', 'flyNote.exe'), 'utf8'), 'new-app'); // 新程序写入固定路径。
    assert.equal(fs.existsSync(path.join(outputDir, 'app', 'obsolete.txt')), false); // 旧程序资源被清理，避免新旧文件混用。
    for (const directoryName of ['data', 'backups', 'userData', 'lan-test']) { // 逐类确认重复组装没有修改用户资料。
      assert.equal(await readFile(path.join(outputDir, directoryName, 'keep.txt'), 'utf8'), directoryName); // 文件字节内容保持原样。
    }
  } finally {
    await rm(tempRoot, { recursive: true, force: true }); // 只删除本测试创建的临时根目录。
  }
});

test('T02 端到端验证：仅替换 app/ 升级与整目录跨机器复制后文档、图片、备份、配置及草稿均可用', async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'lark-t02-e2e-')); // 创建隔离测试根目录。
  let activeStop: (() => Promise<void>) | null = null; // 记录当前运行子进程关闭句柄以便异常收尾。
  try { // 无论成功或失败均确保子进程关闭与临时目录清理。
    const mockAppV1 = path.join(tempRoot, 'build-v1'); // 模拟 v1 程序构建源。
    const mockAppV2 = path.join(tempRoot, 'build-v2'); // 模拟 v2 升级程序构建源。
    fs.mkdirSync(mockAppV1, { recursive: true }); // 创建 v1 源目录。
    fs.mkdirSync(mockAppV2, { recursive: true }); // 创建 v2 源目录。
    await writeFile(path.join(mockAppV1, 'FlyNote.exe'), 'binary-v1', 'utf8'); // 写入 v1 模拟程序。
    await writeFile(path.join(mockAppV1, 'version.txt'), '1.0.0', 'utf8'); // 写入 v1 版本标识。
    await writeFile(path.join(mockAppV2, 'FlyNote.exe'), 'binary-v2', 'utf8'); // 写入 v2 模拟程序。
    await writeFile(path.join(mockAppV2, 'version.txt'), '2.0.0', 'utf8'); // 写入 v2 版本标识。

    const machineAPortable = path.join(tempRoot, 'machine-a', 'LarkPortable'); // 机器 A 便携根目录。
    await assemblePortableBundle({ // 组装机器 A 的标准 T02 便携目录。
      appSourceDir: mockAppV1, // 使用 v1 程序。
      outputDir: machineAPortable, // 输出至机器 A 目录。
      version: '1.0.0', // 版本号 1.0.0。
    });

    const machineAExe = path.join(machineAPortable, 'app', 'FlyNote.exe'); // 机器 A 主程序路径。
    const layoutA = portablePaths.resolvePortableLayout(machineAExe, {}); // 解析机器 A 布局。
    portablePaths.ensurePortableDirectories(layoutA); // 确保目录存在。

    const serverA = await startPortableServer(layoutA); // 第一阶段：在机器 A 启动服务写入全量资料。
    activeStop = serverA.stop; // 登记关闭句柄。

    const uploadRes = await fetch(`${serverA.baseUrl}/api/upload`, { // 上传一张本地 PNG 图片。
      method: 'POST', // 使用图片上传接口。
      headers: { 'Content-Type': 'application/json' }, // JSON 请求体。
      body: JSON.stringify({ dataUrl: SAMPLE_PNG_DATA_URL }), // 合法 1x1 PNG。
    });
    assert.equal(uploadRes.status, 201); // 确认图片上传成功。
    const uploadJson = (await uploadRes.json()) as { url: string }; // 解析返回相对图片路径。
    assert.match(uploadJson.url, /^\/uploads\/.+\.png$/); // 验证为相对路径，不绑定本机盘符。

    const docContent = `<p>便携版跨机迁移验证正文</p><p><img src="${uploadJson.url}" alt="测试图"></p>`; // 含图片引用的中文正文。
    const createDocRes = await fetch(`${serverA.baseUrl}/api/docs`, { // 创建持久化文档。
      method: 'POST', // 使用创建文档接口。
      headers: { 'Content-Type': 'application/json' }, // JSON 请求体。
      body: JSON.stringify({ // 提交文档字段。
        id: 't02-portable-doc', // 固定文档 ID 便于后续回读。
        title: '便携迁移测试文档', // 中文标题。
        content: docContent, // 含相对图片路径的正文。
      }),
    });
    assert.equal(createDocRes.ok, true); // 确认文档创建成功。

    const backupRes = await fetch(`${serverA.baseUrl}/api/backups`, { method: 'POST' }); // 创建完整一致性备份。
    assert.equal(backupRes.status, 201); // 确认备份创建成功。
    const backupJson = (await backupRes.json()) as { manifest: { backupId: string } }; // 读取备份标识。
    const createdBackupId = backupJson.manifest.backupId; // 保存备份 ID 供升级及迁移后核验。

    const userPrefsPath = path.join(layoutA.userDataDir, 'preferences.json'); // 模拟 userData 内的用户偏好配置。
    const userDraftsPath = path.join(layoutA.userDataDir, 'drafts-snapshot.json'); // 模拟 userData 内的本地未提交草稿。
    const expectedPrefs = { theme: 'dark', sidebarWidth: 260, editorWidth: 'wide' }; // 期望保留的用户配置。
    const expectedDrafts = { // 期望保留的未提交草稿记录。
      lark_lite_unsaved_drafts_v1: {
        't02-portable-doc': {
          docId: 't02-portable-doc',
          patch: { title: '未提交草稿标题' },
          baseUpdatedAt: 1700000000000,
          savedAt: 1700000005000,
        },
      },
    };
    await writeFile(userPrefsPath, JSON.stringify(expectedPrefs, null, 2), 'utf8'); // 写入偏好配置到 userData/。
    await writeFile(userDraftsPath, JSON.stringify(expectedDrafts, null, 2), 'utf8'); // 写入本地草稿到 userData/。

    await serverA.stop(); // 退出机器 A 服务，确保 SQLite 正常收尾。
    activeStop = null; // 清空活动关闭句柄。

    assert.equal(fs.existsSync(path.join(layoutA.appDir, 'lark_lite.db')), false); // 确认数据库绝不落在 app/ 内。
    assert.equal(fs.existsSync(path.join(layoutA.dataDir, 'lark_lite.db')), true); // 确认数据库落在同级 data/ 内。

    // 第二阶段：模拟升级，仅替换 app/ 目录，保留同级 data/、backups/、userData/。
    await rm(layoutA.appDir, { recursive: true, force: true }); // 移除旧版 app/ 目录。
    await cp(mockAppV2, layoutA.appDir, { recursive: true }); // 替换为新版 v2 程序文件。

    const upgradedVersion = await readFile(path.join(layoutA.appDir, 'version.txt'), 'utf8'); // 读取替换后的程序版本。
    assert.equal(upgradedVersion, '2.0.0'); // 确认程序已更新至 2.0.0。

    const serverUpgraded = await startPortableServer(layoutA); // 使用新版 app/ 重新启动服务。
    activeStop = serverUpgraded.stop; // 登记关闭句柄。
    const upgradedDocRes = await fetch(`${serverUpgraded.baseUrl}/api/docs/t02-portable-doc`); // 回读文档。
    assert.equal(upgradedDocRes.ok, true); // 文档可读。
    const upgradedDocJson = (await upgradedDocRes.json()) as { doc: { title: string; content: string } }; // 解析文档响应。
    assert.equal(upgradedDocJson.doc.title, '便携迁移测试文档'); // 升级后标题一致。
    assert.equal(upgradedDocJson.doc.content, docContent); // 升级后正文一致。

    const upgradedImageRes = await fetch(`${serverUpgraded.baseUrl}${uploadJson.url}`); // 回读图片资源。
    assert.equal(upgradedImageRes.ok, true); // 图片可访问。
    assert.deepEqual(Buffer.from(await upgradedImageRes.arrayBuffer()), SAMPLE_PNG_BYTES); // 图片字节完全一致。

    await serverUpgraded.stop(); // 退出升级后的服务，准备执行跨机迁移。
    activeStop = null; // 清空句柄。

    // 第三阶段：模拟复制到另一台电脑（含中文与空格的新路径），并彻底删除原目录消除绝对路径依赖。
    const machineBPortable = path.join(tempRoot, '另一台电脑 路径', 'LarkPortable'); // 机器 B 便携目录路径。
    await cp(machineAPortable, machineBPortable, { recursive: true }); // 完整复制整个便携目录。
    await rm(machineAPortable, { recursive: true, force: true }); // 删除机器 A 原目录，验证零路径残留依赖。

    const machineBExe = path.join(machineBPortable, 'app', 'FlyNote.exe'); // 机器 B 主程序路径。
    const layoutB = portablePaths.resolvePortableLayout(machineBExe, {}); // 在机器 B 解析目录布局。
    assert.equal(layoutB.portableRoot, machineBPortable); // 确认新根目录指向机器 B。

    const serverB = await startPortableServer(layoutB); // 在机器 B 启动内置服务。
    activeStop = serverB.stop; // 登记关闭句柄。

    const healthB = (await (await fetch(`${serverB.baseUrl}/api/health`)).json()) as { integrity: string }; // 校验数据库完整性。
    assert.equal(healthB.integrity, 'ok'); // SQLite 完整性必须为 ok。

    const docBRes = await fetch(`${serverB.baseUrl}/api/docs/t02-portable-doc`); // 验证文档可用。
    assert.equal(docBRes.ok, true); // 文档查询成功。
    const docBJson = (await docBRes.json()) as { doc: { title: string; content: string } }; // 解析文档内容。
    assert.equal(docBJson.doc.title, '便携迁移测试文档'); // 迁移后标题完整。
    assert.equal(docBJson.doc.content, docContent); // 迁移后正文完整。

    const imageBRes = await fetch(`${serverB.baseUrl}${uploadJson.url}`); // 验证图片可用。
    assert.equal(imageBRes.ok, true); // 图片请求成功。
    assert.deepEqual(Buffer.from(await imageBRes.arrayBuffer()), SAMPLE_PNG_BYTES); // 迁移后图片字节完全一致。

    const backupsBRes = await fetch(`${serverB.baseUrl}/api/backups`); // 验证备份列表可用。
    assert.equal(backupsBRes.ok, true); // 备份列表查询成功。
    const backupsBJson = (await backupsBRes.json()) as {
      backups: Array<{ backupId: string; valid: boolean; manifest?: { missingUploads: string[] } }>;
    };
    const migratedBackup = backupsBJson.backups.find((item) => item.backupId === createdBackupId); // 查找机器 A 创建的备份。
    assert.ok(migratedBackup); // 迁移后能识别原备份。
    assert.equal(migratedBackup.valid, true); // 原备份在新路径校验通过。
    assert.equal(migratedBackup.manifest?.missingUploads.length, 0); // 备份内引用的图片无缺失。

    // 在机器 B 修改文档后从机器 A 的备份执行恢复，验证跨机备份可真实恢复。
    const mutateRes = await fetch(`${serverB.baseUrl}/api/docs/t02-portable-doc`, { // 写入临时改动。
      method: 'PUT', // 更新文档。
      headers: { 'Content-Type': 'application/json' }, // JSON 请求体。
      body: JSON.stringify({ title: '机器B临时改动', content: '<p>待恢复覆盖</p>' }), // 临时内容。
    });
    assert.equal(mutateRes.ok, true); // 修改成功。

    const restoreRes = await fetch(`${serverB.baseUrl}/api/backups/${createdBackupId}/restore`, { method: 'POST' }); // 执行跨机备份恢复。
    assert.equal(restoreRes.ok, true); // 恢复接口返回成功。
    const restoredDocJson = (await (await fetch(`${serverB.baseUrl}/api/docs/t02-portable-doc`)).json()) as {
      doc: { title: string; content: string };
    };
    assert.equal(restoredDocJson.doc.title, '便携迁移测试文档'); // 恢复后标题回到备份状态。
    assert.equal(restoredDocJson.doc.content, docContent); // 恢复后正文与图片引用回到备份状态。

    // 验证 userData/ 下的配置与草稿随便携目录完整迁移。
    const migratedPrefs = JSON.parse(await readFile(path.join(layoutB.userDataDir, 'preferences.json'), 'utf8')) as unknown;
    const migratedDrafts = JSON.parse(await readFile(path.join(layoutB.userDataDir, 'drafts-snapshot.json'), 'utf8')) as unknown;
    assert.deepEqual(migratedPrefs, expectedPrefs); // 配置内容一致。
    assert.deepEqual(migratedDrafts, expectedDrafts); // 草稿内容一致。

    await serverB.stop(); // 优雅关闭机器 B 服务。
    activeStop = null; // 清空句柄。
  } finally { // 兜底释放进程与临时目录。
    if (activeStop) { // 若中途断言失败仍有运行子进程，先停止释放文件锁。
      await activeStop(); // 关闭子进程。
    }
    await rm(tempRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 }); // 带重试清理隔离测试目录，避免 Windows 句柄短暂延迟释放导致 EBUSY。
  }
});
