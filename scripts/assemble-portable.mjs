/** 便携版目录组装脚本（T02）：将程序放入 app/，创建同级 data/、backups/、userData/ 及根目录启动脚本。 */
import { execFile } from 'node:child_process'; // 调用系统压缩工具生成便携 ZIP。
import { access, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'; // 覆盖程序产物，同时保留便携根目录内已有的用户资料。
import path from 'node:path'; // 构造跨平台文件路径。
import { fileURLToPath } from 'node:url'; // 将当前脚本 URL 转换为文件系统路径。
import { promisify } from 'node:util'; // 将 execFile 包装为异步 Promise 接口。

const execFileAsync = promisify(execFile); // 异步执行外部进程，便于统一错误处理。
const DEFAULT_EXE_NAME = 'FlyNote.exe'; // Windows 主程序可执行文件名（FlyNote飞笺）。
const LAUNCHER_FILE_NAME = 'FlyNote.cmd'; // 便携根目录快捷启动脚本文件名。
const DUAL_LAUNCHER_FILE_NAME = 'FlyNote-双实例测试.cmd'; // 显式本机测试入口，不替换正式启动器。
const README_FILE_NAME = 'README-便携版说明.txt'; // 便携根目录简明使用与迁移说明文件名。
const FORBIDDEN_APP_DATA_DIRS = ['data', 'backups', 'userData', 'lan-test']; // 正式及双实例测试资料不能混入程序目录，重复组装时保留。

/**
 * 检查目标路径是否存在。
 * @param {string} targetPath 待检测的文件或目录路径。
 * @returns {Promise<boolean>} 存在返回 true，不存在返回 false。
 */
async function pathExists(targetPath) {
  try { // 通过只读访问判断路径是否存在。
    await access(targetPath); // 路径可访问时正常返回。
    return true; // 返回存在标记。
  } catch { // 访问失败视为不存在。
    return false; // 返回不存在标记。
  }
}

/**
 * 生成 Windows 便携根目录启动脚本内容，支持从便携根目录直接双击启动 app/ 内主程序。
 * @param {string} exeName 主程序可执行文件名。
 * @returns {string} CRLF 换行的批处理脚本正文。
 */
export function buildLauncherScript(exeName = DEFAULT_EXE_NAME) {
  const lines = [ // 按行组织批处理指令，避免路径包含空格时解析失败。
    '@echo off', // 关闭命令行回显。
    'setlocal', // 隔离脚本内局部变量。
    'set "PORTABLE_ROOT=%~dp0"', // 解析当前启动脚本所在的便携根目录。
    `start "" "%PORTABLE_ROOT%app\\${exeName}"`, // 异步启动 app/ 下的主程序，不残留黑色控制台窗口。
  ];
  return `${lines.join('\r\n')}\r\n`; // Windows 批处理统一使用 CRLF 换行。
}

/** exeName 为程序名；返回 CRLF 的显式 A/B 启动脚本，仅打开隔离测试实例，不改正式启动器。 */
export function buildDualLauncherScript(exeName = DEFAULT_EXE_NAME) {
  const lines = [ // 批处理每个操作单独一行，支持便携目录包含空格。
    '@echo off', // 不回显路径与环境。
    'rem 本机双实例测试：资料在便携根目录 lan-test 的 A/B 子目录内，关窗即退出该端。', // 双击时不依赖 Node.js。
    'setlocal', // 变量不影响其他终端或正式程序。
    'set "PORTABLE_ROOT=%~dp0"', // 仅定位当前便携程序。
    `start "" "%PORTABLE_ROOT%app\\${exeName}" --lan-test=A`, // A 使用独立目录、端口和单实例锁。
    `start "" "%PORTABLE_ROOT%app\\${exeName}" --lan-test=B`, // B 与 A 通过回环 UDP 自动发现。
  ];
  return `${lines.join('\r\n')}\r\n`; // Windows 批处理统一换行。
}

/**
 * 生成便携版根目录使用说明，明确目录归属、升级只换 app/ 及整目录跨机迁移步骤。
 * @param {string} version 当前构建版本号。
 * @param {string} exeName 主程序可执行文件名。
 * @returns {string} UTF-8 说明文档文本。
 */
export function buildPortableReadme(version, exeName = DEFAULT_EXE_NAME) {
  const lines = [ // 按段落组织清晰易读的中文说明。
    `FlyNote飞笺 便携版（v${version}）`, // 标题与版本号。
    '', // 空行分隔。
    '目录说明：', // 目录用途总览。
    `- app\\          程序文件（含 ${exeName}），升级时仅替换此目录。`, // 程序目录说明。
    '- data\\         本地 SQLite 数据库（lark_lite.db）与上传图片（uploads\\）。', // 数据目录说明。
    '- backups\\      手动备份与定时备份快照。', // 备份目录说明。
    '- userData\\     软件界面偏好、主题配置与未提交本地草稿。', // 配置草稿目录说明。
    '', // 空行分隔。
    '使用与迁移：', // 常用操作说明。
    '- 双实例文件测试：双击 FlyNote-双实例测试.cmd，在 A/B 的通讯录中选择另一端后发送文件。', // 测试入口不替代正式使用方式。
    '- 测试资料保存在 lan-test/A 与 lan-test/B，接收文件在各自 received 目录；关窗即退出，正式 data 不受影响。', // 说明隔离位置和退出语义。
    `1. 双击根目录的 "${LAUNCHER_FILE_NAME}"，或进入 app\\ 目录双击 "${exeName}" 启动。`, // 启动方式。
    '2. 点击窗口关闭按钮默认最小化到右下角系统托盘以持续接收任务到期提醒；如需完全退出，请右键托盘图标选择「彻底退出」。', // 托盘常驻与退出说明。
    '3. 迁移到另一台电脑：先右键托盘图标彻底退出程序，再将整个便携文件夹完整复制过去即可，文档、图片、备份、配置与草稿均会保留。', // 迁移方式。
    '4. 升级程序：先右键托盘图标彻底退出程序，仅替换 app\\ 目录内容，不要删除同级的 data\\、backups\\ 与 userData\\。', // 升级方式。
  ];
  return `${lines.join('\r\n')}\r\n`; // Windows 记事本友好换行格式。
}

/**
 * 组装 T02 标准便携目录结构（app/ + 同级 data/、backups/、userData/ + 启动脚本 + 说明文档）。
 * @param {{
 *   appSourceDir: string,
 *   outputDir: string,
 *   version: string,
 *   exeName?: string,
 * }} options 组装参数。
 * @returns {Promise<{
 *   portableRoot: string,
 *   appDir: string,
 *   dataDir: string,
 *   uploadsDir: string,
 *   backupsDir: string,
 *   userDataDir: string,
 *   launcherPath: string,
 *   readmePath: string,
 * }>} 组装完成后的便携目录路径清单。
 */
export async function assemblePortableBundle(options) {
  const appSourceDir = path.resolve(options.appSourceDir); // 解析程序源目录绝对路径。
  const outputDir = path.resolve(options.outputDir); // 解析目标便携目录绝对路径。
  const exeName = options.exeName ?? DEFAULT_EXE_NAME; // 确定主程序文件名。
  const version = options.version; // 当前发布版本号。

  const sourceRelativeToOutput = path.relative(outputDir, appSourceDir); // 判断程序源目录是否落在待清空目录中。
  const outputRelativeToSource = path.relative(appSourceDir, outputDir); // 判断输出目录是否嵌入程序源目录。
  if ( // 拒绝同一路径、相互嵌套目录及磁盘根目录，避免删除输入或递归复制。
    path.dirname(outputDir) === outputDir // 磁盘根目录绝不能作为可清空的构建输出。
    || !sourceRelativeToOutput // 源目录与输出目录相同。
    || (!sourceRelativeToOutput.startsWith(`..${path.sep}`) && sourceRelativeToOutput !== '..'
      && !path.isAbsolute(sourceRelativeToOutput)) // 程序源目录位于输出目录之内。
    || (!outputRelativeToSource.startsWith(`..${path.sep}`) && outputRelativeToSource !== '..'
      && !path.isAbsolute(outputRelativeToSource)) // 输出目录位于程序源目录之内。
  ) {
    throw new Error('程序源目录与便携输出目录必须独立，且输出目录不能是磁盘根目录'); // 在任何删除发生前停止。
  }

  if (!(await pathExists(appSourceDir))) { // 确认程序源目录已生成。
    throw new Error(`未找到桌面程序源目录: ${appSourceDir}`); // 缺少构建输入时立即中止。
  }

  for (const forbiddenName of FORBIDDEN_APP_DATA_DIRS) { // 检查源目录是否混入真实用户数据。
    const forbiddenPath = path.join(appSourceDir, forbiddenName); // 拼接待排查路径。
    if (await pathExists(forbiddenPath)) { // 严禁将真实资料带入分发包。
      throw new Error(`程序源目录包含禁止打包的用户目录: ${forbiddenName}`); // 发现违规目录立即报错。
    }
  }

  const appDir = path.join(outputDir, 'app'); // 目标程序目录路径。
  const dataDir = path.join(outputDir, 'data'); // 同级数据目录路径。
  const uploadsDir = path.join(dataDir, 'uploads'); // 同级图片上传目录路径。
  const backupsDir = path.join(outputDir, 'backups'); // 同级备份目录路径。
  const userDataDir = path.join(outputDir, 'userData'); // 同级配置与草稿目录路径。
  const launcherPath = path.join(outputDir, LAUNCHER_FILE_NAME); // 根目录快捷启动脚本路径。
  const dualLauncherPath = path.join(outputDir, DUAL_LAUNCHER_FILE_NAME); // 根目录本机双实例测试脚本，不要求安装 Node。
  const readmePath = path.join(outputDir, README_FILE_NAME); // 根目录说明文档路径。

  await mkdir(outputDir, { recursive: true }); // 创建便携根目录。
  await rm(appDir, { recursive: true, force: true }); // 上述路径检查已确认输出与源独立；仅清空固定 app 子目录，避免残留旧程序，保留同级用户资料。
  await cp(appSourceDir, appDir, { recursive: true }); // 将全部程序文件复制到 app/ 子目录。
  await mkdir(uploadsDir, { recursive: true }); // 补齐数据与图片目录，已有文件保持原样。
  await mkdir(backupsDir, { recursive: true }); // 补齐备份目录，保留已有备份。
  await mkdir(userDataDir, { recursive: true }); // 补齐配置目录，保留偏好和草稿。
  await writeFile(launcherPath, buildLauncherScript(exeName), 'utf8'); // 写入根目录启动脚本。
  await writeFile(dualLauncherPath, buildDualLauncherScript(exeName), 'utf8'); // 分发显式测试入口，原启动器保持不变。
  await writeFile(readmePath, buildPortableReadme(version, exeName), 'utf8'); // 写入便携使用说明。

  return { // 返回完整路径清单供调用方或测试断言。
    portableRoot: outputDir, // 便携根目录。
    appDir, // 程序目录。
    dataDir, // 数据目录。
    uploadsDir, // 图片目录。
    backupsDir, // 备份目录。
    userDataDir, // 配置与草稿目录。
    launcherPath, // 启动脚本路径。
    readmePath, // 说明文档路径。
  };
}

/**
 * 将程序与启动说明打包为 Windows ZIP；只创建空数据目录，不收录已有用户资料。
 * @param {string} portableDir 已组装的便携目录绝对路径。
 * @param {string} zipPath 目标 ZIP 文件绝对路径。
 * @returns {Promise<void>} 压缩完成后返回。
 */
export async function createPortableZip(portableDir, zipPath) {
  const resolvedSource = path.resolve(portableDir); // 规范化源目录路径。
  const resolvedZip = path.resolve(zipPath); // 规范化目标压缩包路径。
  await rm(resolvedZip, { force: true }); // 若存在同名旧压缩包则先删除。
  const escapedSource = resolvedSource.replace(/'/g, "''"); // 转义 PowerShell 单引号字面量。
  const escapedZip = resolvedZip.replace(/'/g, "''"); // 转义目标路径单引号字面量。
  const command = [ // 逐行生成 PowerShell 脚本，使用明确白名单，避免发布本机用户资料。
    "$ErrorActionPreference = 'Stop'", // 任一压缩错误都令子进程失败。
    'Add-Type -AssemblyName System.IO.Compression.FileSystem', // 加载系统 .NET ZIP 实现，不依赖 Archive 模块。
    `$bundleRoot = '${escapedSource}'`, // 便携根目录，仅用来定位发布文件。
    `$bundleArchive = [System.IO.Compression.ZipFile]::Open('${escapedZip}', 'Create')`, // 创建可写归档句柄。
    'try {', // 确保异常发生时也会关闭归档。
    "  $bundleFiles = @(Get-ChildItem -LiteralPath (Join-Path $bundleRoot 'app') -Recurse -File -Force)", // 只枚举程序文件，含隐藏程序资源。
    `  $bundleFiles += @('${LAUNCHER_FILE_NAME}', '${DUAL_LAUNCHER_FILE_NAME}', '${README_FILE_NAME}') | ForEach-Object { Get-Item -LiteralPath (Join-Path $bundleRoot $_) }`, // 追加三个固定根目录发布文件；回调当前项为文件名。
    '  foreach ($bundleFile in $bundleFiles) {', // 按白名单文件逐个写入压缩包。
    "    $bundleEntry = $bundleFile.FullName.Substring($bundleRoot.Length + 1).Replace('\\', '/')", // 去除根目录及路径分隔符，生成跨平台 ZIP 相对条目名。
    '    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($bundleArchive, $bundleFile.FullName, $bundleEntry) | Out-Null', // 写入当前文件并丢弃条目对象输出。
    '  }', // 完成程序与说明文件写入。
    "  foreach ($bundleDirectory in @('data/', 'data/uploads/', 'backups/', 'userData/')) {", // 分发空数据布局，不读取任何已有资料。
    '    $bundleArchive.CreateEntry($bundleDirectory) | Out-Null', // 创建空目录条目。
    '  }', // 完成空目录布局。
    '} finally { $bundleArchive.Dispose() }', // 无论成功失败都释放文件句柄并完成归档收尾。
  ].join('\n'); // 保留脚本语句边界及异常处理顺序。
  await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command]); // 调用 Windows 内置压缩命令生成 ZIP。
}

/**
 * 脚本直接运行入口：读取 release/win-unpacked，覆盖 release/portable 的程序文件并生成不含用户数据的便携 ZIP。
 * @returns {Promise<void>} 执行完成时返回。
 */
async function main() {
  const projectRoot = fileURLToPath(new URL('../', import.meta.url)); // 定位仓库根目录。
  const packageInfo = JSON.parse(await readFile(path.join(projectRoot, 'package.json'), 'utf8')); // 读取仓库版本号。
  const appSourceDir = path.join(projectRoot, 'release', 'win-unpacked'); // electron-builder 生成的程序目录。
  const portableDir = path.join(projectRoot, 'release', 'portable'); // 固定输出路径，重复构建自动更新程序并保留同级数据。
  const zipPath = path.join(projectRoot, 'release', `FlyNote-${packageInfo.version}-win-x64-portable.zip`); // 最终便携 ZIP 路径。

  await assemblePortableBundle({ // 执行便携目录组装。
    appSourceDir, // 程序源目录。
    outputDir: portableDir, // 便携输出目录。
    version: packageInfo.version, // 发布版本号。
    exeName: DEFAULT_EXE_NAME, // 主程序名。
  });
  await createPortableZip(portableDir, zipPath); // 打包为最终便携 ZIP。
  console.log(`便携目录组装完成: ${portableDir}`); // 输出便携目录路径。
  console.log(`便携压缩包已生成: ${zipPath}`); // 输出压缩包路径。
}

const currentScriptPath = fileURLToPath(import.meta.url); // 当前脚本绝对路径。
const invokedScriptPath = process.argv[1] ? path.resolve(process.argv[1]) : ''; // 命令行入口脚本路径。
if (invokedScriptPath && path.resolve(currentScriptPath).toLowerCase() === invokedScriptPath.toLowerCase()) { // 仅直接执行本脚本时运行主流程。
  await main(); // 执行组装与压缩。
}
