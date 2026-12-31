/** 使用项目已安装 Electron 启动隐藏验证，测试有超时，不打开真实应用。 */
import path from 'node:path'; // 项目内运行时位置。
import { createRequire } from 'node:module'; // 读取项目 Electron 的可执行文件路径。
import { spawn } from 'node:child_process'; // 隐藏启动独立验证应用。
import fs from 'node:fs/promises'; // Electron 退出后清理仍曾被 profile 持有的临时文件。
import os from 'node:os'; // 创建隔离资料根。

const require = createRequire(import.meta.url); // 只查询项目已锁定依赖。
const executable = require('electron'); // 已安装的真实 Electron 路径。
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lark-electron-lan-')); // 启动器持有本次合成目录。
try {
const exitCode = await new Promise((resolve, reject) => { // resolve 接收退出码，reject 接收启动错误。
  const child = spawn(executable, [path.resolve('scripts/verify-lan-desktop.cjs')], { windowsHide: true, stdio: 'inherit', env: { ...process.env, LARK_LAN_VERIFY_ROOT: root } }); // 测试窗口也设 show:false，目录由父端生成。
  const timer = setTimeout(() => { // 无参数超时回调，不遗留隐藏进程。
    child.kill(); // 只关闭本次启动的测试宿主。
    reject(new Error('Electron 隐藏验证三十秒未结束')); // 不将卡住视为通过。
  }, 30000); // 最大运行时间，单位毫秒。
  child.once('error', (error) => { // error 为启动错误。
    clearTimeout(timer); // 避免残留计时器。
    reject(error); // 传播真实失败。
  });
  child.once('exit', (code) => { // code 为进程退出码。
    clearTimeout(timer); // 清理验证超时。
    resolve(code); // 返回实际断言结果。
  });
});
if (exitCode !== 0) { // 非零或异常终止不能视为通过。
  throw new Error('Electron 隐藏验证未通过，退出码：' + exitCode); // 失败向外传播。
}
} finally {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); // 只删除父端创建的隔离目录。
}
