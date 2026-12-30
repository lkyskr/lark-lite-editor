/** 浏览器回归共用运行器：隔离构建、浏览器配置和资源清理，不连接真实资料库。 */
import assert from 'node:assert/strict'; // 对无头浏览器输出执行严格断言。
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'; // 临时文件不进入真实资料库。
import { existsSync } from 'node:fs'; // 判断本机浏览器是否可用。
import { tmpdir } from 'node:os'; // 选择系统临时目录。
import { join, resolve } from 'node:path'; // 构造跨目录绝对路径。
import { pathToFileURL } from 'node:url'; // 将夹具路径转为浏览器可访问地址。
import { spawn } from 'node:child_process'; // 不经 shell 启动浏览器，避免路径转义问题。
import { setTimeout as delay } from 'node:timers/promises'; // 等待浏览器启动及页面执行，不阻塞事件循环。
import { build } from 'vite'; // 复用现有构建依赖，不引入额外测试框架。
import vue from '@vitejs/plugin-vue'; // 界面夹具直接编译实际 Vue 组件，不复制产品模板。

/** 可通过 LARK_TEST_BROWSER 指定 Chromium 路径；默认使用 Windows Edge。 */
const browserPath = process.env.LARK_TEST_BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
/** 测试调用方据此明确报告浏览器缺失，避免无声跳过。 */
export const browserAvailable = existsSync(browserPath);

/** entry 为浏览器侧 TS 夹具路径；返回全部断言完成的 Promise，失败时抛出页面诊断。 */
export async function runBrowserFixture(entry: string): Promise<void> {
  const temporaryDirectory = await mkdtemp(join(tmpdir(), 'lark-clipboard-')); // 本用例独占的文件和浏览器数据目录。
  let socket: WebSocket | undefined; // 只持有本次隔离浏览器的调试连接，结束后关闭。
  let commandId = 0; // CDP 请求递增编号，匹配响应。
  /**
   * 发送单个 CDP 命令；串行调用，10 秒无响应即失败。
   * @param method 浏览器调试协议方法名称。
   * @param params 方法参数，默认空对象表示无参调用。
   * @returns 当前请求的结果对象，协议错误和超时拒绝 Promise。
   */
  async function command(method: string, params: object = {}): Promise<Record<string, unknown>> {
    const id = ++commandId; // 为本次请求分配唯一编号。
    return new Promise((resolveCommand, rejectCommand) => {
      const timeout = setTimeout(() => { // 浏览器无响应时释放监听并报告失败。
        socket?.removeEventListener('message', handleMessage);
        rejectCommand(new Error(`CDP 超时：${method}`));
      }, 10_000);
      /** 只接收当前编号响应，忽略浏览器事件及其他请求响应。 */
      function handleMessage(event: MessageEvent): void {
        const message = JSON.parse(String(event.data)); // CDP 为本地浏览器返回的 JSON。
        if (message.id === id) {
          clearTimeout(timeout); // 收到响应即释放超时计时器和监听。
          socket?.removeEventListener('message', handleMessage);
          if (message.error) {
            rejectCommand(new Error(JSON.stringify(message.error)));
          } else {
            resolveCommand(message.result);
          }
        }
      }
      socket!.addEventListener('message', handleMessage); // 先注册再发送，避免丢失快速响应。
      socket!.send(JSON.stringify({ id, method, params }));
    });
  }
  try {
    await build({
      configFile: false, // 不加载应用配置，夹具不启动业务页面或后端。
      plugins: [vue()], // 复用项目现有 Vue 编译插件。
      resolve: { alias: { '@': resolve('src') } }, // 与主构建保持一致，支持 @ 指向 src 目录。
      logLevel: 'error', // 只输出失败诊断，减少构建噪声。
      define: { 'process.env.NODE_ENV': '"production"' }, // 库模式也替换运行环境，浏览器无需 Node 的 process 全局。
      build: {
        outDir: temporaryDirectory, // 构建输出与浏览器配置都位于临时目录。
        emptyOutDir: false, // 禁止清空系统临时目录之外的文件。
        lib: { entry: resolve(entry), formats: ['iife'], name: 'BrowserRegression', fileName: () => 'test.js', cssFileName: 'fixture' }, // 固定样式名以便离线夹具加载。
      },
    });
    const htmlPath = join(temporaryDirectory, 'index.html'); // 同目录经典脚本可通过 file URL 离线执行。
    await writeFile(htmlPath, '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="fixture.css"></head><body><script src="test.js"></script></body></html>');
    const profilePath = join(temporaryDirectory, 'profile'); // 仅本测试拥有的浏览器配置目录。
    const browserProcess = spawn(browserPath, [
      '--headless', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', '--window-size=480,800', // 在 480 像素窄窗口中核对溢出。
      `--user-data-dir=${profilePath}`, // 与用户正常浏览器配置隔离。
      pathToFileURL(htmlPath).href,
    ], { windowsHide: true, stdio: 'ignore' }); // Windows 启动器可能提前退出，改用 CDP 读取实际浏览器结果。
    browserProcess.on('error', () => {}); // 启动失败最终由端口超时报告，不产生未处理事件。
    let port = ''; // 启动时由浏览器分配的本地调试端口。
    for (let attempt = 0; attempt < 100; attempt++) { // 最多等待 10 秒，每次间隔 100 毫秒。
      try {
        port = (await readFile(join(profilePath, 'DevToolsActivePort'), 'utf8')).split('\n')[0]!;
        break; // 文件就绪后连接调试端口。
      } catch {
        await delay(100); // 首次启动尚未创建端口文件时重试。
      }
    }
    assert.ok(port, '浏览器在 10 秒内未启动');
    const pageList = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as { url: string; webSocketDebuggerUrl: string }[]; // CDP 列表仅由本测试启动的本地浏览器提供。
    const page = pageList.find((item: { url: string }) => item.url === pathToFileURL(htmlPath).href); // 只连接测试夹具。
    assert.ok(page, '未找到测试页面');
    socket = new WebSocket(page.webSocketDebuggerUrl); // 连接页面 CDP，不访问用户其他窗口。
    await new Promise<void>((resolveOpen, rejectOpen) => {
      socket!.addEventListener('open', () => resolveOpen(), { once: true }); // 连接完成后才能发送命令。
      socket!.addEventListener('error', () => rejectOpen(new Error('CDP 连接失败')), { once: true });
    });
    let result: Record<string, unknown> | undefined; // 首次导航稳定后得到页面结果，启动占位页不算测试结果。
    for (let attempt = 0; attempt < 10; attempt++) { // 最多处理 10 次启动导航，真实断言失败不会重试。
      try {
        result = await command('Runtime.evaluate', {
          // 异步夹具在完成后写入 result；每 25 毫秒核对一次，8 秒未结束则读取失败诊断。
          expression: 'new Promise(resolve => { const end = Date.now() + 8000; const timer = setInterval(() => { if (document.body?.dataset.result || Date.now() > end) { clearInterval(timer); resolve(document.body?.outerHTML); } }, 25); })',
          awaitPromise: true, returnByValue: true,
        });
        break; // 读取成功后立即核对，不重复执行产品操作。
      } catch (error) {
        if (!(error instanceof Error) || !error.message.includes('Execution context was destroyed')) {
          throw error; // 非启动导航错误不能隐藏。
        }
        await delay(100); // 并行构建时页面仍可能从初始空白上下文导航，等待新上下文稳定。
      }
    }
    assert.ok(result, '浏览器页面导航未稳定');
    assert.match(String((result.result as { value: string }).value), /data-result="passed"/); // 无结果和失败均不能算通过。
  } finally {
    if (socket?.readyState === WebSocket.OPEN) {
      await command('Browser.close').catch(() => {}); // 只关闭本用例启动的隔离浏览器，关闭时断连可忽略。
      socket.close(); // 释放 Node 侧调试连接。
    }
    await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); // 等待浏览器文件句柄释放后清理。
  }
}
