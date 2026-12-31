/** 本机双实例启动器：真实 Electron A/B 窗口、持久隔离资料及统一退出；不绕过正式版单实例规则。 */
import fs from 'node:fs/promises'; // 检查构建产物并创建测试根目录。
import path from 'node:path'; // 从脚本位置定位项目，避免依赖终端工作目录。
import net from 'node:net'; // 在启动窗口前检查两端 TCP 端口。
import dgram from 'node:dgram'; // 检查两端 UDP 发现端口。
import { spawn } from 'node:child_process'; // 隐藏辅助控制台，窗口可见性由 Electron 配置决定。
import { createRequire } from 'node:module'; // 复用项目 Electron 和 CJS 测试配置。
import { fileURLToPath } from 'node:url'; // 识别直接运行入口。

const projectRoot = fileURLToPath(new URL('../', import.meta.url)); // 仓库根目录，不作为资料库。
const require = createRequire(import.meta.url); // 当前脚本的模块加载器。
const { resolveLocalLanTest } = require('../desktop/localLanTest.cjs'); // 复用主进程相同的端口与目录配置。

/** port 为回环 TCP 端口；空闲时返回完成 Promise，占用时抛明确错误，不保留监听句柄。 */
async function checkTcpPort(port) {
  await new Promise((resolve, reject) => { // resolve 表示检查完成，reject 表示端口不可用。
    const server = net.createServer(); // 仅探测本机端口，不提供任何业务接口。
    server.once('error', () => reject(new Error(`本机测试端口 ${port} 被占用，请关闭旧测试窗口后重试`))); // 无参数错误回调，返回可采取行动的提示。
    server.listen(port, '127.0.0.1', () => { // 无参数回调，绑定成功即释放。
      server.close(resolve); // 退出探测后才能启动真实实例。
    });
  });
}

/** port 为回环 UDP 端口；空闲时完成，占用时拒绝，不发送报文或保留句柄。 */
async function checkUdpPort(port) {
  await new Promise((resolve, reject) => { // resolve/reject 仅用于当前探测生命周期。
    const socket = dgram.createSocket('udp4'); // 不启用地址复用，确保能发现已运行的测试端。
    socket.once('error', () => { // 无参数回调；绑定失败后关闭探测对象。
      try {
        socket.close(); // 不遗留未绑定套接字。
      } catch { // 绑定失败时可能尚未创建可关闭的底层句柄。
        // 当前探测没有活动句柄，继续报告端口冲突即可。
      }
      reject(new Error(`本机发现端口 ${port} 被占用，请关闭旧测试实例后重试`)); // 清晰错误，不启动半套窗口。
    });
    socket.bind(port, '127.0.0.1', () => { // 无参数回调；只检查回环可用性。
      socket.close(resolve); // 无业务数据发出。
    });
  });
}

/** child 为本次启动子进程，slot 为 A/B；等待真实页面就绪，提前退出或二十秒超时均拒绝。 */
async function waitReady(child, slot) {
  await new Promise((resolve, reject) => { // resolve 表示页面就绪，reject 表示启动失败。
    const timer = setTimeout(() => reject(new Error(`测试实例 ${slot} 启动超时，请检查端口与目录权限`)), 20000); // 无参数超时回调，避免永久等待。
    /** message 为子端生命周期信息；只认可对应槽位的页面就绪消息，无返回值。 */
    function handleMessage(message) {
      if (message?.type === 'lan-test:ready' && message.slot === slot) { // 不把单纯监听端口当作窗口成功。
        clearTimeout(timer); // 页面已经完成实际加载。
        child.off('exit', handleExit); // 成功后不再使用启动阶段错误处理。
        child.off('message', handleMessage); // 解除一次性就绪监听。
        resolve(); // 通知启动器继续。
      }
    }
    /** code 为启动阶段退出码；提前退出不能算启动成功，无返回值。 */
    function handleExit(code) {
      clearTimeout(timer); // 不保留超时回调。
      reject(new Error(`测试实例 ${slot} 未就绪就退出（${code}），请关闭已打开的同槽位窗口`)); // 不绕过同槽位锁。
    }
    child.on('message', handleMessage); // 在子进程实际加载之前订阅 IPC。
    child.once('exit', handleExit); // 及时识别失败，不等待超时。
    child.once('error', (error) => { // error 为 Electron 无法启动等系统错误。
      clearTimeout(timer); // 启动失败不遗留计时器。
      reject(error); // 交统一清理流程。
    });
  });
}

/** childList 为本启动器拥有的子进程；请求优雅退出并等待，十秒后才强制停止当前测试子进程。 */
async function stopChildren(childList) {
  await Promise.all(childList.map(async (child) => { // child 为 A 或 B，互不使用用户的其他进程。
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) { // 启动失败或已退出时无需重复发送。
      return; // 直接释放当前等待。
    }
    await new Promise((resolve) => { // resolve 在当前子进程完全退出后完成。
      const timer = setTimeout(() => child.kill(), 10000); // 无参数兜底回调，仅针对本次进程句柄。
      child.once('exit', () => { // 无参数回调，操作系统已释放进程句柄。
        clearTimeout(timer); // 取消不再需要的兜底终止。
        resolve(); // 可以结束启动器或清理验证目录。
      });
      if (child.connected) { // 专用 IPC 仍可用时先请求正常关窗及文件流清理。
        child.send('lan-test:quit', () => { // 无参数回调；进程退出由上面的事件确认。
          // IPC 已关闭时不重复报错，十秒兜底仍会回收本次子进程。
        });
      } else {
        child.kill(); // 无 IPC 时只回收当前测试子进程。
      }
    });
  }));
}

/**
 * 启动真实 A/B 桌面实例，构建与测试资料分开。
 * @param {object} options 启动选项。
 * @param {string} [options.root] 测试资料根目录，默认项目 .lan-test，保留以供重启续传。
 * @param {boolean} [options.hidden=false] 自动验证可隐藏窗口；人工启动默认显示。
 * @param {boolean} [options.debugging=false] 仅隐藏验证可开启随机回环 CDP 端口，人工模式不启用。
 * @param {'A' | 'B'} [options.instance] 仅重开指定槽位，省略时启动两端，便于手工测试离线重连。
 * @returns {Promise<object>} 当前实例配置、子进程及 stop 方法；启动失败会清理已启动的一端并抛错。
 */
export async function startLanPair(options = {}) {
  const root = path.resolve(options.root || path.join(projectRoot, '.lan-test')); // 两端测试资料根，绝不使用正式 data/。
  const mainPath = path.join(projectRoot, '.desktop-build', 'main.cjs'); // 使用真实构建主进程与真实 preload。
  await fs.access(mainPath).catch(() => { // 无参数回调；构建入口缺失时给出可执行指引。
    throw new Error('请先运行 npm run dev:lan-dual 构建双实例测试入口'); // 不启动过期的替代壳层。
  });
  const executable = require('electron'); // 使用项目已安装且锁定版本的运行时。
  if (options.instance && !['A', 'B'].includes(options.instance)) { // 不允许创建任意第三个槽位。
    throw new Error('单端重开参数只能是 --instance=A 或 --instance=B'); // 在打开窗口前报错。
  }
  const slotList = options.instance ? [options.instance] : ['A', 'B']; // 默认为双端，也允许只重开已关闭的一端。
  const configList = slotList.map((slot) => resolveLocalLanTest([`--lan-test=${slot}`], executable, { ...process.env, LARK_LAN_TEST_ROOT: root })); // slot 对应主进程相同的配置。
  await Promise.all(configList.flatMap((config) => [checkTcpPort(config.apiPort), checkTcpPort(config.tcpPort), checkUdpPort(config.udpPort)])); // config 为单端配置，先完成六个端口检查。
  await fs.mkdir(root, { recursive: true }); // 只创建测试根目录，不删除已有测试资料。
  const childList = []; // 本启动器拥有的进程，失败时统一清理。
  try {
    const readyList = []; // 两端页面就绪 Promise。
    for (const config of configList) { // config 为当前 A/B 配置。
      const childEnv = { ...process.env, LARK_LAN_TEST_ROOT: root }; // 隔离根只传给当前子端。
      delete childEnv.ELECTRON_RUN_AS_NODE; // 保证启动真实 Electron 而非 Node 兼容模式。
      const args = [mainPath, `--lan-test=${config.slot}`]; // 主进程必须收到显式测试参数。
      if (options.hidden) { // 只有自动验证主动指定时隐藏。
        args.push('--lan-test-hidden'); // 人工启动不传该参数。
        if (options.debugging) { // 实际 UI 验证才提供随机调试端口。
          args.push('--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1'); // 仅本机可访问，不使用固定调试端口。
        }
      }
      const child = spawn(executable, args, { env: childEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] }); // 只隐藏控制台，真实 A/B 窗口仍按配置显示。
      childList.push(child); // 立即登记，后续失败也能回收。
      child.stdout.on('data', (chunk) => process.stdout.write(chunk)); // chunk 为当前子端日志，不接入用户其他进程。
      child.stderr.on('data', (chunk) => process.stderr.write(chunk)); // chunk 为当前子端错误，便于诊断启动失败。
      readyList.push(waitReady(child, config.slot)); // 注册真实页面就绪等待。
    }
    await Promise.all(readyList); // 两个窗口都完成加载后才认为启动成功。
    return { // 验证工具与人工入口共用生命周期。
      configList, // A/B 端口和独立测试目录。
      childList, // 本启动器拥有的真实 Electron 进程。
      stop: () => stopChildren(childList), // 无参数，优雅退出并等待文件流清理。
    };
  } catch (error) { // error 为任意一端的启动失败。
    await stopChildren(childList); // 不遗留另一端窗口或测试锁。
    throw error; // 由终端显示明确原因。
  }
}

/** 无参数；显示真实 A/B 窗口，保留资料，关闭窗口或 Ctrl+C 后统一收尾。 */
async function main() {
  const instanceFlag = process.argv.find((argument) => argument.startsWith('--instance=')); // argument 为可选的单端重开参数。
  const instance = instanceFlag ? instanceFlag.slice('--instance='.length) : undefined; // 省略参数时打开 A/B 两端。
  const pair = await startLanPair({ instance }); // 默认可见窗口与持久测试目录，单端重开沿用相同数据。
  console.log(instance ? `测试实例 ${instance} 已重开，可在另一端观察重新上线。` : '双实例已启动：A 在左，B 在右。进入“通讯录”找到另一端后即可发送文件。'); // 告知实际可用操作。
  console.log(`测试资料与接收文件保存在：${path.join(projectRoot, '.lan-test')}`); // 本地路径便于手工核对，不发往对端。
  /** 无参数；终端停止时请求两端优雅退出，不删除测试资料。 */
  function stop() {
    void pair.stop(); // 等待由下方退出监听统一完成。
  }
  process.once('SIGINT', stop); // Ctrl+C 同时结束当前测试会话。
  process.once('SIGTERM', stop); // 终端关闭时同样清理。
  await Promise.all(pair.childList.map((child) => new Promise((resolve) => { // child 为本次 A/B 进程，resolve 在其退出后完成。
    if (child.exitCode !== null || child.signalCode !== null) { // 就绪后立即关窗也不能漏掉已发生的退出事件。
      resolve(); // 无需再等待一次不存在的退出。
      return; // 不注册重复监听。
    }
    child.once('exit', (code) => { // code 为对应窗口的退出结果。
      if (code) { // 一端异常时不遗留失去配对的后台进程。
        process.exitCode = 1; // 终端报告失败。
        void pair.stop(); // 关闭本启动器拥有的另一端。
      }
      resolve(); // 正常关闭一端时允许另一端继续做离线测试。
    });
  })));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) { // 仅命令行直接执行时打开可见窗口。
  main().catch((error) => { // error 为已完成进程清理后的启动或运行错误。
    console.error(error.message); // 显示可操作原因，不输出用户资料。
    process.exitCode = 1; // 便于终端识别失败。
  });
}
