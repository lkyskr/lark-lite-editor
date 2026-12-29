/** E10 运行器：在临时目录构建浏览器夹具，使用独立 Edge 配置，结束后删除临时文件。 */
import { test } from 'node:test'; // 使用项目现有 Node 测试运行器。
import assert from 'node:assert/strict'; // 对无头浏览器输出执行严格断言。
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'; // 临时文件不进入真实资料库。
import { existsSync } from 'node:fs'; // 判断本机浏览器是否可用。
import { tmpdir } from 'node:os'; // 选择系统临时目录。
import { join, resolve } from 'node:path'; // 构造跨目录绝对路径。
import { pathToFileURL } from 'node:url'; // 将夹具路径转为浏览器可访问地址。
import { spawn } from 'node:child_process'; // 不经 shell 启动浏览器，避免路径转义问题。
import { setTimeout as delay } from 'node:timers/promises'; // 等待浏览器启动及页面执行，不阻塞事件循环。
import { build } from 'vite'; // 复用现有构建依赖，不引入额外测试框架。

/** 可通过 LARK_TEST_BROWSER 指定 Chromium 路径；默认使用 Windows Edge。 */
const browserPath = process.env.LARK_TEST_BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

test('E10: HTML 格式清理、纯文本粘贴与相邻编辑的独立撤销重做', {
  skip: existsSync(browserPath) ? false : '未找到 Edge；可设置 LARK_TEST_BROWSER 指向 Chromium',
}, async () => {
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
      logLevel: 'error', // 只输出失败诊断，减少构建噪声。
      define: { 'process.env.NODE_ENV': '"production"' }, // 库模式也替换运行环境，浏览器无需 Node 的 process 全局。
      build: {
        outDir: temporaryDirectory, // 构建输出与浏览器配置都位于临时目录。
        emptyOutDir: false, // 禁止清空系统临时目录之外的文件。
        lib: { entry: resolve('tests/clipboard.browser.ts'), formats: ['iife'], name: 'ClipboardRegression', fileName: () => 'test.js' },
      },
    });
    const htmlPath = join(temporaryDirectory, 'index.html'); // 同目录经典脚本可通过 file URL 离线执行。
    await writeFile(htmlPath, '<!doctype html><html><head><meta charset="utf-8"></head><body><script src="test.js"></script></body></html>');
    const profilePath = join(temporaryDirectory, 'profile'); // 仅本测试拥有的浏览器配置目录。
    const browserProcess = spawn(browserPath, [
      '--headless', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0',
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
    const pageList = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); // 查询隔离浏览器的页面。
    const page = pageList.find((item: { url: string }) => item.url === pathToFileURL(htmlPath).href); // 只连接测试夹具。
    assert.ok(page, '未找到测试页面');
    socket = new WebSocket(page.webSocketDebuggerUrl); // 连接页面 CDP，不访问用户其他窗口。
    await new Promise<void>((resolveOpen, rejectOpen) => {
      socket!.addEventListener('open', () => resolveOpen(), { once: true }); // 连接完成后才能发送命令。
      socket!.addEventListener('error', () => rejectOpen(new Error('CDP 连接失败')), { once: true });
    });
    const result = await command('Runtime.evaluate', {
      // 页面刚创建时脚本可能仍在加载；等待 load，再读取夹具同步执行结果。
      expression: 'new Promise(resolve => { if (document.readyState === "complete") resolve(document.body.outerHTML); else window.addEventListener("load", () => resolve(document.body.outerHTML), {once:true}); })',
      awaitPromise: true, returnByValue: true,
    });
    assert.match(String((result.result as { value: string }).value), /data-result="passed"/); // 无结果和失败均不能算通过。
  } finally {
    if (socket?.readyState === WebSocket.OPEN) {
      await command('Browser.close').catch(() => {}); // 只关闭本用例启动的隔离浏览器，关闭时断连可忽略。
      socket.close(); // 释放 Node 侧调试连接。
    }
    await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); // 等待浏览器文件句柄释放后清理。
  }
});
