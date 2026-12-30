/** 便携版目录布局解析与初始化模块：将程序隔离在 app/，数据、备份与配置草稿独立于同级目录（T02）。 */
const fs = require('node:fs'); // 引入文件系统模块用于初始化便携数据目录。
const path = require('node:path'); // 引入路径模块用于解析跨平台绝对路径。

const APP_DIR_NAME = 'app'; // 便携版程序文件所在子目录名。
const DATA_DIR_NAME = 'data'; // SQLite 数据库与图片资源目录名。
const UPLOADS_DIR_NAME = 'uploads'; // 上传图片子目录名（位于 data/uploads）。
const BACKUPS_DIR_NAME = 'backups'; // 手动与定时备份目录名。
const USER_DATA_DIR_NAME = 'userData'; // Electron 配置、偏好与草稿目录名。

/**
 * 读取非空环境变量并解析为规范绝对路径，未设置或仅含空白时返回回退路径。
 * @param {string | undefined} rawValue 原始环境变量字符串。
 * @param {string} fallbackPath 回退目录绝对路径。
 * @returns {string} 解析后的绝对路径。
 */
function resolveEnvPathOrFallback(rawValue, fallbackPath) {
  if (typeof rawValue === 'string') { // 仅处理字符串类型的环境变量。
    const trimmed = rawValue.trim(); // 去除首尾空白避免误判空路径。
    if (trimmed.length > 0) { // 显式指定有效路径时优先采用。
      return path.resolve(trimmed); // 转为规范绝对路径。
    }
  }
  return path.resolve(fallbackPath); // 未指定时使用规范化回退路径。
}

/**
 * 根据可执行文件路径与环境变量解析便携根目录。
 * 当程序位于 <portableRoot>/app/ 下时，自动将上级目录识别为便携根目录；升级时仅替换 app/ 即可保留全部用户数据。
 * @param {string} exePath 当前可执行文件完整路径。
 * @param {NodeJS.ProcessEnv} [env=process.env] 环境变量字典，支持 LARK_PORTABLE_ROOT 显式覆盖。
 * @returns {string} 便携根目录绝对路径。
 */
function resolvePortableRoot(exePath, env = process.env) {
  const overrideRoot = env.LARK_PORTABLE_ROOT; // 读取显式指定的便携根目录覆盖值。
  if (typeof overrideRoot === 'string') { // 检查是否为字符串。
    const trimmed = overrideRoot.trim(); // 去除首尾空白。
    if (trimmed.length > 0) { // 存在非空覆盖路径时直接使用。
      return path.resolve(trimmed); // 返回规范化覆盖根目录。
    }
  }

  const exeDir = path.dirname(path.resolve(exePath)); // 获取可执行文件所在目录。
  if (path.basename(exeDir).toLowerCase() === APP_DIR_NAME) { // 程序位于 app/ 子目录内（标准 T02 布局）。
    return path.dirname(exeDir); // 返回 app/ 的同级父目录作为便携根目录。
  }
  return exeDir; // 兼容非 app/ 扁平目录启动，沿用可执行文件所在目录。
}

/**
 * 计算便携版完整目录布局，包含程序目录与独立的 data/、backups/、userData/ 目录。
 * @param {string} exePath 当前可执行文件完整路径。
 * @param {NodeJS.ProcessEnv} [env=process.env] 环境变量字典，支持分别覆盖各数据目录。
 * @returns {{
 *   portableRoot: string,
 *   appDir: string,
 *   exeDir: string,
 *   isAppSubdir: boolean,
 *   dataDir: string,
 *   uploadsDir: string,
 *   backupsDir: string,
 *   userDataDir: string,
 * }} 便携版目录布局对象。
 */
function resolvePortableLayout(exePath, env = process.env) {
  const portableRoot = resolvePortableRoot(exePath, env); // 解析便携根目录。
  const exeDir = path.dirname(path.resolve(exePath)); // 解析当前可执行文件所在目录。
  const appDir = path.join(portableRoot, APP_DIR_NAME); // 标准程序目录路径。
  const isAppSubdir = path.resolve(exeDir).toLowerCase() === path.resolve(appDir).toLowerCase(); // 标记程序是否运行于标准 app/ 子目录。
  const dataDir = resolveEnvPathOrFallback(env.LARK_DATA_DIR, path.join(portableRoot, DATA_DIR_NAME)); // 解析数据库与图片根目录。
  const uploadsDir = path.join(dataDir, UPLOADS_DIR_NAME); // 解析图片上传目录。
  const backupsDir = resolveEnvPathOrFallback(env.LARK_BACKUP_DIR, path.join(portableRoot, BACKUPS_DIR_NAME)); // 解析备份目录。
  const userDataDir = resolveEnvPathOrFallback(env.LARK_USER_DATA_DIR, path.join(portableRoot, USER_DATA_DIR_NAME)); // 解析配置与草稿目录。

  return { // 返回完整便携目录布局。
    portableRoot, // 便携根目录。
    appDir, // 标准程序目录。
    exeDir, // 实际可执行文件目录。
    isAppSubdir, // 是否采用 app/ 分离布局。
    dataDir, // 数据根目录。
    uploadsDir, // 图片上传目录。
    backupsDir, // 备份根目录。
    userDataDir, // 用户配置与草稿目录。
  };
}

/**
 * 同步创建便携版所需的独立用户目录，确保数据与程序边界在首次启动时即清晰落盘。
 * @param {ReturnType<typeof resolvePortableLayout>} layout 便携目录布局对象。
 * @returns {void} 无返回值；目录无写入权限时抛出文件系统异常。
 */
function ensurePortableDirectories(layout) {
  const requiredDirs = [ // 列出需提前确保存在的用户数据目录。
    layout.dataDir, // 数据库所在目录。
    layout.uploadsDir, // 上传图片目录。
    layout.backupsDir, // 备份目录。
    layout.userDataDir, // 浏览器配置与草稿目录。
  ];
  for (const dirPath of requiredDirs) { // 逐个递归创建目录。
    fs.mkdirSync(dirPath, { recursive: true }); // 目录已存在时保持幂等无副作用。
  }
}

/**
 * 将便携目录布局写入进程环境变量，供内置服务端与后续升级模块读取。
 * @param {ReturnType<typeof resolvePortableLayout>} layout 便携目录布局对象。
 * @param {NodeJS.ProcessEnv} [env=process.env] 目标环境变量对象。
 * @returns {void} 无返回值。
 */
function applyPortableEnv(layout, env = process.env) {
  env.LARK_PORTABLE_ROOT = layout.portableRoot; // 写入便携根目录。
  env.LARK_DATA_DIR = layout.dataDir; // 写入数据目录。
  env.LARK_BACKUP_DIR = layout.backupsDir; // 写入备份目录。
  env.LARK_USER_DATA_DIR = layout.userDataDir; // 写入配置与草稿目录。
}

module.exports = { // 导出便携路径常量与解析函数供主进程及测试复用。
  APP_DIR_NAME, // 程序目录名常量。
  DATA_DIR_NAME, // 数据目录名常量。
  UPLOADS_DIR_NAME, // 图片目录名常量。
  BACKUPS_DIR_NAME, // 备份目录名常量。
  USER_DATA_DIR_NAME, // 配置与草稿目录名常量。
  resolvePortableRoot, // 便携根目录解析函数。
  resolvePortableLayout, // 完整目录布局解析函数。
  ensurePortableDirectories, // 便携目录初始化函数。
  applyPortableEnv, // 环境变量注入函数。
};
