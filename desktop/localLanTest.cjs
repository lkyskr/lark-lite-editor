/** 本机局域网双实例配置；只接受显式 A/B 参数，强制隔离数据、配置和端口，不改变正常启动默认值。 */
const path = require('node:path'); // 按本机路径规则构造隔离目录。
const { resolvePortableRoot } = require('./portablePaths.cjs'); // 复用便携根目录解析，避免与正式布局分叉。

/**
 * 解析显式双实例参数，不创建目录、不修改环境。
 * @param {string[]} args 当前进程命令行参数。
 * @param {string} exePath Electron 或打包程序的绝对路径。
 * @param {NodeJS.ProcessEnv} env 仅用于读取测试根目录覆盖，原始环境不被修改。
 * @returns {object | null} A/B 的固定配置；无参数返回 null，参数非法抛错。
 */
function resolveLocalLanTest(args, exePath, env = process.env) {
  const flags = args.filter((argument) => argument === '--lan-test' || argument.startsWith('--lan-test=')); // argument 为待检查参数，缺少槽位也须明确拒绝。
  if (!flags.length) { // 正常启动完全不启用测试环境。
    return null; // 保留正式单实例行为。
  }
  if (flags.length !== 1 || !['--lan-test=A', '--lan-test=B'].includes(flags[0])) { // 不接受第三个实例或含糊参数。
    throw new Error('本机测试参数只能是 --lan-test=A 或 --lan-test=B'); // 防止误用正式数据。
  }
  const slot = flags[0].slice(-1); // 当前窗口固定槽位 A 或 B。
  const first = slot === 'A'; // 确定本端及对端的互补端口。
  const root = path.resolve(env.LARK_LAN_TEST_ROOT || path.join(resolvePortableRoot(exePath, env), 'lan-test')); // 测试资料根目录，位于正式 data/ 之外。
  const profileRoot = path.join(root, slot); // A/B 从根目录起独立，不能继承已有真实资料库路径。
  return { // 固定配置只由主进程消费。
    slot, // 可辨认的实例标记。
    root, // 两端共享的测试根目录，用于说明和启动器。
    profileRoot, // 当前端独立便携根目录。
    apiPort: first ? 44187 : 44188, // 两端管理服务均只监听回环地址。
    tcpPort: first ? 44236 : 44237, // 当前端独立文件/消息接收端口。
    udpPort: first ? 44234 : 44235, // 当前端定向发现端口。
    peerTcpPort: first ? 44237 : 44236, // 只允许匹配另一测试端的消息端口。
    peerUdpPort: first ? 44235 : 44234, // UDP 只探测这一回环目标。
    hidden: args.includes('--lan-test-hidden'), // 自动验证可使用隐藏窗口，人工启动默认显示。
  };
}

/**
 * 将已经解析的 A/B 配置应用到子进程环境，不访问磁盘。
 * @param {object} config resolveLocalLanTest 返回的显式测试配置。
 * @param {NodeJS.ProcessEnv} env 待写入的环境，仅影响当前实例。
 * @returns {void} 无返回值；覆盖真实资料路径，确保测试实例不能误用继承配置。
 */
function applyLocalLanTest(config, env = process.env) {
  env.LARK_PORTABLE_ROOT = config.profileRoot; // 测试实例使用独立便携根。
  env.LARK_DATA_DIR = path.join(config.profileRoot, 'data'); // SQLite 与上传目录与正式库分离。
  env.LARK_BACKUP_DIR = path.join(config.profileRoot, 'backups'); // 测试备份不进入正式目录。
  env.LARK_USER_DATA_DIR = path.join(config.profileRoot, 'userData'); // Chromium 配置和单实例锁也按 A/B 分开。
  env.API_PORT = String(config.apiPort); // 当前实例页面使用独立固定源。
  env.LARK_LAN_TCP_PORT = String(config.tcpPort); // 独立接收服务端口。
  env.LARK_LAN_UDP_PORT = String(config.udpPort); // 独立发现端口。
  env.LARK_LAN_TEST_PEER_TCP_PORT = String(config.peerTcpPort); // 限定另一测试端的消息投递端口。
  env.LARK_LAN_TEST_PEER_UDP_PORT = String(config.peerUdpPort); // 限定回环发现目标。
  env.LARK_LAN_LOCAL_TEST = '1'; // 后端只有显式测试环境才改用回环网卡。
  env.LARK_LAN_TEST_INSTANCE = config.slot; // 用于初始化姓名与窗口标识。
  env.LARK_BACKUP_MINUTES = '0'; // 手工传输测试不启用定时备份。
}

module.exports = { // 纯配置方法供主进程、启动器与隔离单元测试复用。
  resolveLocalLanTest, // 无副作用解析 A/B 参数。
  applyLocalLanTest, // 仅覆盖当前实例环境。
};
