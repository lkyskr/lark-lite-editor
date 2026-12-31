/** 用两个真实隐藏桌面窗口验证 A/B 隔离、UDP 自动发现、消息及原生拖入文件互传；不接触正式资料。 */
import assert from 'node:assert/strict'; // 核对真实运行结果。
import fs from 'node:fs/promises'; // 生成合成来源并核对接收文件。
import os from 'node:os'; // 临时测试资料根。
import path from 'node:path'; // 构造当前测试的明确路径。
import net from 'node:net'; // 退出后核对端口确实释放。
import { setTimeout as delay } from 'node:timers/promises'; // 异步短轮询，不阻塞 UI。
import { startLanPair } from './start-lan-dual.mjs'; // 与人工启动复用同一真实主进程入口。
const captureDirectory = process.env.LARK_LAN_UI_CAPTURE_DIR; // 可选的验收截图输出目录，不影响产品运行或用户资料。

/** client 为本次真实页面，name 为固定截图文件名；配置输出目录时保存实际渲染结果，否则无副作用。 */
async function captureUI(client, name) {
  if (!captureDirectory) { // 普通回归不生成额外截图文件。
    return; // 保持默认验收行为。
  }
  await fs.mkdir(captureDirectory, { recursive: true }); // 只创建明确指定的验收产物目录。
  const screenshot = await client.command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); // 捕获真实 Chromium 及原生顶层 dialog 的合成画面。
  await fs.writeFile(path.join(captureDirectory, name), Buffer.from(screenshot.data, 'base64')); // 截图仅包含当前合成测试资料。
}

/** client 为发送页面，files 为合成文件或目录绝对路径，captureName 为可选拖入截图；走原生拖入并等待文件确认卡片。 */
async function dragChatFiles(client, files, captureName) {
  const point = await client.evaluate('(() => { const rect = document.querySelector(".lan-message-scroll").getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; })()'); // 坐标来自实际聊天正文，避免误落在会话侧栏。
  const data = { items: [], files, dragOperationsMask: 1 }; // Chromium 提供真实 File，原路径仍只在 preload 内部解析。
  for (const type of ['dragEnter', 'dragOver']) { // type 为实际拖入的两个前置阶段。
    await client.command('Input.dispatchDragEvent', { type, ...point, data }); // 不模拟页面内部 Vue 状态。
  }
  await waitFor(() => client.evaluate('document.querySelector(".lan-chat-drop-overlay")?.textContent ?? ""'), (text) => text.includes('拖拽至此即可发送给'), '聊天区域拖入提示'); // 覆盖层必须真实可见。
  assert.equal(await client.evaluate('Boolean(document.querySelector(".document-drop-overlay"))'), false); // 聊天拖入不能同时触发全局文档导入。
  if (captureName) { // 只有明确请求时保留参考图对照产物。
    await captureUI(client, captureName); // 保存松开前的真实覆盖层画面。
  }
  await client.command('Input.dispatchDragEvent', { type: 'drop', ...point, data }); // 真正松开，主进程读取原文件摘要。
  await waitFor(() => client.evaluate('Boolean(document.querySelector("dialog.lan-send-dialog[open]"))'), Boolean, '文件摘要发送确认'); // 不接受通用文本确认框代替。
  assert.equal(await client.evaluate('Boolean(document.querySelector(".lan-chat-drop-overlay"))'), false); // 松开后即收起放置区域。
  assert.equal(await client.evaluate('Boolean(document.querySelector("dialog.document-import-dialog[open]"))'), false); // 拖文件或目录均不得打开文档导入弹窗。
}

/** client/config 为本次发送实例，root 为合成资料根；验证上传仅限云文档、真实进度和暂停继续，并保存参考样式截图。 */
async function verifyCloudUpload(client, config, root) {
  const source = path.join(root, 'SKILL.md'); // 与参考图同名的合成 Markdown 文件，不读取用户技能文件。
  const title = '云文档区域上传验收'; // 唯一标题用于核对实际落库数量。
  await fs.writeFile(source, '# ' + title + '\n\nisolated cloud upload '.repeat(40000)); // 足够观察真实网络进度的 UTF-8 样本。
  const before = (await api(config, '/api/docs?metaOnly=true')).docs.length; // 区域外拖入前的隔离文档数量。
  for (const label of ['通讯录', '文件', '任务', '设置']) { // label 为不应接收云文档上传的实际模块。
    await client.evaluate(`document.querySelector('button[title="${label}"]')?.click(); true;`); // 点击真实一级导航。
    await waitFor(() => client.evaluate('document.title'), (text) => text.startsWith(label), '切换模块 ' + label); // 等待真实模块切换。
    const point = await client.evaluate('(() => { const rect = document.querySelector(".lark-main-workspace").getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; })()'); // 当前模块的真实落点。
    for (const type of ['dragEnter', 'dragOver', 'drop']) { // type 为完整系统文件拖入阶段。
      await client.command('Input.dispatchDragEvent', { type, ...point, data: { items: [], files: [source], dragOperationsMask: 1 } }); // 不使用页面合成事件替代原生拖入。
    }
    assert.equal(await client.evaluate('Boolean(document.querySelector(".document-drop-overlay, .document-upload-panel, dialog.document-import-dialog[open]"))'), false); // 其它模块不得显示上传或确认。
    assert.equal((await api(config, '/api/docs?metaOnly=true')).docs.length, before); // 其它模块拖入不产生文档写入。
  }
  await waitFor(() => client.evaluate('Boolean(document.querySelector(".app-message"))'), (visible) => !visible, '上一项操作反馈自动关闭'); // 截图不混入文件传输验证的旧提示。
  await client.evaluate('document.querySelector(\'button[title="云文档"]\')?.click(); true;'); // 打开真实云文档主页。
  await waitFor(() => client.evaluate('Boolean(document.querySelector(".doc-home-page"))'), Boolean, '云文档主页'); // 确认工作区已实际挂载。
  const point = await client.evaluate('(() => { const rect = document.querySelector(".document-drop-zone").getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; })()'); // 只有该区域拥有文件上传权限。
  const data = { items: [], files: [source], dragOperationsMask: 1 }; // 本次合成源对应的原生拖拽数据。
  for (const type of ['dragEnter', 'dragOver']) { // type 为松开前的实际拖入阶段。
    await client.command('Input.dispatchDragEvent', { type, ...point, data }); // 真实提示来自区域 DOM 事件。
  }
  await waitFor(() => client.evaluate('document.querySelector(".document-drop-card")?.textContent ?? ""'), (text) => text.includes('上传到 云盘'), '云文档上传目标'); // 不接受旧全局导入提示。
  await captureUI(client, 'cloud-drop-overlay.png'); // 保存参考图中的淡色遮罩及上传目标。
  await client.command('Network.enable'); // 仅对本次隔离页面设置可观察的真实网络速度。
  await client.command('Network.emulateNetworkConditions', { offline: false, latency: 100, downloadThroughput: 2 * 1024 * 1024, uploadThroughput: 128 * 1024 }); // 足够观察上传，不修改生产限速配置。
  try { // 失败也恢复当前测试页面的网络条件。
    await client.command('Input.dispatchDragEvent', { type: 'drop', ...point, data }); // 松开即开始上传，不点击导入确认。
    await waitFor(() => client.evaluate('document.querySelector(".document-upload-percent")?.textContent ?? ""'), (text) => Number.parseInt(text, 10) > 0 && Number.parseInt(text, 10) < 100, '实际请求上传进度'); // 百分比必须来自真实发送事件。
    assert.equal(await client.evaluate('Boolean(document.querySelector("dialog.document-import-dialog[open]"))'), false); // 拖入不能出现旧的二次确认。
    await captureUI(client, 'cloud-upload-progress.png'); // 保存上传计数、速度、文件名和当前比例。
    await client.evaluate('Array.from(document.querySelectorAll(".document-upload-summary button")).find((button) => button.textContent.trim() === "全部暂停")?.click(); true;'); // 通过真实面板暂停请求。
    await waitFor(() => client.evaluate('Array.from(document.querySelectorAll(".document-upload-summary button")).some((button) => button.textContent.trim() === "全部继续" && !button.disabled)'), Boolean, '暂停请求完成清理'); // 不允许两个队列循环同时运行。
    await client.evaluate('Array.from(document.querySelectorAll(".document-upload-summary button")).find((button) => button.textContent.trim() === "全部继续")?.click(); true;'); // 使用相同任务编号继续。
    await waitFor(() => client.evaluate('document.querySelector(".document-upload-header")?.textContent ?? ""'), (text) => text.includes('全部上传成功'), '云文档自动上传完成'); // 真实成功响应才显示完成。
  } finally {
    await client.command('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); // 恢复该测试页面的正常网络，不影响用户其它窗口。
  }
  assert.equal(await client.evaluate('Boolean(document.querySelector(".doc-home-page"))'), true); // 自动上传完成后不强制打开文档。
  const docs = (await api(config, '/api/docs?metaOnly=true')).docs; // 服务端实际目录结果。
  assert.equal(docs.filter((doc) => doc.title === title).length, 1); // 暂停重试不能创建两份同名文档。
  assert.equal(docs.length, before + 1); // 区域外和重试都没有额外写入。
  await captureUI(client, 'cloud-upload-success.png'); // 保存绿色完成态、体积汇总与打开操作。
  await client.evaluate('document.querySelector(".document-upload-open")?.click(); true;'); // 使用完成项的真实打开入口。
  await waitFor(() => client.evaluate('Boolean(document.querySelector(".lark-content-stage"))'), Boolean, '打开已上传文档'); // 走原有工作区切换，不直接操纵 Vue。
  await client.evaluate('document.querySelector(\'button[aria-label="关闭上传列表"]\')?.click(); true;'); // 完成后关闭列表，释放本批文件引用。
  await waitFor(() => client.evaluate('Boolean(document.querySelector(".document-upload-panel"))'), (visible) => !visible, '关闭已完成上传列表'); // 不留废弃覆盖层。
  console.log('云文档真实验收通过：其它模块不上传、区域内自动上传、实际进度、暂停继续不重复、完成列表及主动打开。'); // 只报告实际验证范围。
}

/** read 为异步观察方法，accept 为条件，label 为失败说明；返回满足条件的结果，二十秒超时抛错。 */
async function waitFor(read, accept, label) {
  const end = Date.now() + 20000; // 当前观察最长等待二十秒。
  while (Date.now() < end) { // 只轮询真实可观察结果，不篡改业务状态。
    const value = await read(); // 读取当前 UI 或服务结果。
    if (accept(value)) { // 满足验收条件后立即返回。
      return value; // 交后续断言使用。
    }
    await delay(50); // 给异步发现、Vue 挂载和文件流让出事件循环。
  }
  throw new Error(label + '超时'); // 不把无结果视为通过。
}

/** config 为当前槽位，route 为本机 API 路径，body 为可选 JSON，method 为请求方法；返回真实响应，失败抛错。 */
async function api(config, route, body, method = body === undefined ? 'GET' : 'POST') {
  const response = await fetch(`http://127.0.0.1:${config.apiPort}${route}`, { // 仅访问当前隔离实例的回环管理服务。
    method, // 默认沿用查询或提交，设置修改显式使用 PUT。
    headers: { 'Content-Type': 'application/json' }, // 与业务 API 契约一致。
    body: body === undefined ? undefined : JSON.stringify(body), // 不传文件路径授权后门。
    signal: AbortSignal.timeout(5000), // 测试服务故障时明确失败。
  });
  assert.equal(response.ok, true, `测试 API 失败：${route} ${response.status}`); // 不隐藏 HTTP 错误。
  return response.json(); // 保留真实状态供断言。
}

/** config 为当前实例；连接随机回环 CDP 页面，返回 command/evaluate/close，仅用于本次自动验证。 */
async function connectPage(config) {
  const portFile = path.join(config.profileRoot, 'userData', 'DevToolsActivePort'); // Electron 在独立 profile 内记录随机调试端口。
  const portText = await waitFor(() => fs.readFile(portFile, 'utf8').catch(() => ''), Boolean, 'Electron 随机调试端口'); // 首次启动时等待 Chrome 写入当前 profile 的端口记录。
  const port = Number(portText.split('\n')[0]); // 不使用其他浏览器或固定调试端口。
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); // 只查询该测试进程的页面。
  const page = pages.find((item) => item.url.startsWith(`http://127.0.0.1:${config.apiPort}`)); // item 必须为当前真实应用页面。
  assert.ok(page, '没有找到本次测试的真实页面'); // 不连接用户其他标签。
  const socket = new WebSocket(page.webSocketDebuggerUrl); // 对应单个隐藏测试窗口。
  const waiters = new Map(); // 当前 CDP 在途命令与超时资源。
  let sequence = 0; // 关联命令和响应的递增编号。
  await new Promise((resolve, reject) => { // resolve/reject 对应调试连接成功或失败。
    socket.addEventListener('open', resolve, { once: true }); // 连接后才能发送操作。
    socket.addEventListener('error', reject, { once: true }); // 传播实际连接错误。
  });
  socket.addEventListener('message', (event) => { // event 为当前窗口的 CDP 响应。
    const message = JSON.parse(String(event.data)); // 仅解析该回环调试连接的数据。
    const waiter = waiters.get(message.id); // 找到对应命令的完成回调。
    if (!waiter) { // 忽略非本脚本命令的生命周期事件。
      return; // 不误解析其他页面事件。
    }
    waiters.delete(message.id); // 响应到达即可释放关联记录。
    clearTimeout(waiter.timer); // 不保留已经完成的超时。
    if (message.error) { // 真实 CDP 操作失败。
      waiter.reject(new Error(JSON.stringify(message.error))); // 将诊断交验收失败处理。
    } else {
      waiter.resolve(message.result); // 返回原始调试响应。
    }
  });
  /** method 为 CDP 操作，params 为该操作参数；返回响应，十五秒超时拒绝。 */
  function command(method, params = {}) {
    return new Promise((resolve, reject) => { // resolve/reject 为单条命令的完成回调。
      const id = ++sequence; // 当前命令唯一编号。
      const timer = setTimeout(() => { // 无参数超时回调，避免页面卡住时无限等待。
        waiters.delete(id); // 释放超时命令。
        reject(new Error(`测试窗口命令超时：${method}`)); // 提供明确定位信息。
      }, 15000);
      waiters.set(id, { resolve, reject, timer }); // 当前命令持有的三个生命周期资源。
      socket.send(JSON.stringify({ id, method, params })); // 只向当前测试窗口发送固定验证操作。
    });
  }
  return { // 验证专用操作，不进入产品 API。
    command, // 真实 Chromium 文件拖入使用 Input.dispatchDragEvent。
    evaluate: async (expression) => { // expression 为本脚本固定 UI 操作或观察表达式。
      const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); // 不接入 Node 或关闭沙箱。
      assert.equal(Boolean(result.exceptionDetails), false, '测试页面表达式执行失败'); // 不吞掉 UI 异常。
      return result.result?.value; // 仅返回可序列化的观察值。
    },
    close: () => socket.close(), // 无参数，释放该隐藏窗口的调试连接。
  };
}

/** config 为当前实例，expectedConversation 为真实私聊 ID；点击实际消息导航和会话项，返回就绪 Promise。 */
async function openConversation(client, expectedConversation, peerName) {
  await client.evaluate('document.querySelector(\'button[title="消息"]\')?.click(); true;'); // 点击实际侧栏，不直接操纵 Vue 状态。
  await waitFor(() => client.evaluate(`Array.from(document.querySelectorAll('.lan-conv-row')).some((item) => item.textContent.includes(${JSON.stringify(peerName)}))`), Boolean, '私聊会话显示'); // item 为真实会话按钮，等待刷新后再点击。
  await client.evaluate(`Array.from(document.querySelectorAll('.lan-conv-row')).find((item) => item.textContent.includes(${JSON.stringify(peerName)}))?.click(); true;`); // 固定对应测试同事。
  await waitFor(() => client.evaluate('document.querySelector("[data-lan-drop]")?.getAttribute("data-lan-drop")'), (id) => id === expectedConversation, '选择私聊'); // id 必须与准备的对端匹配。
}

let windowRequestSequence = 0; // 本次验证拥有的窗口状态请求编号，不写入产品数据。
/** child 为本次测试子进程，action 为观察、隐藏或最小化；返回原生窗口状态，超时抛错并释放监听。 */
async function testWindowState(child, action = 'state') {
  const requestId = ++windowRequestSequence; // 关联本次 IPC 请求与响应。
  return new Promise((resolve, reject) => { // resolve/reject 分别表示真实窗口响应或五秒超时。
    /** message 为子进程状态响应；只处理当前请求，成功后释放计时器和监听。 */
    function receive(message) {
      if (message?.type === 'lan-test:window-state' && message.requestId === requestId) { // 不消费就绪或其它窗口请求。
        clearTimeout(timer); // 正常响应无需继续等待。
        child.off('message', receive); // 释放本次观察监听。
        resolve(message); // 返回真实 isVisible/isMinimized/isFocused 状态。
      }
    }
    const timer = setTimeout(() => { // 无参数超时回调，避免原生窗口崩溃后无限等待。
      child.off('message', receive); // 超时也释放本次监听。
      reject(new Error('测试窗口状态响应超时')); // 不以页面状态代替原生验收。
    }, 5000); // 最长等待五秒。
    child.on('message', receive); // 先监听再发送，避免漏掉快速响应。
    child.send({ type: 'lan-test:window', action, requestId }); // 仅调用本次显式测试子进程的受限父子通道。
  });
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lark-dual-desktop-')); // 全部验证资料只在本次临时根下。
let pair; // 真实 A/B 生命周期资源，失败时仍需清理。
let restarted; // 单独重开的 A 实例，验证资料和身份沿用后也需要回收。
const clients = []; // 当前两个 CDP 连接，退出前逐项关闭。
try {
  pair = await startLanPair({ root, hidden: true, debugging: true }); // 与人工启动完全相同的应用，只有可见性和随机调试开关不同。
  const [first, second] = pair.configList; // first 为 A，second 为 B，各自有独立库和 profile。
  const firstSettings = (await api(first, '/api/lan/settings')).settings; // 读取 A 的真实本机身份。
  const secondSettings = (await api(second, '/api/lan/settings')).settings; // 读取 B 的真实本机身份。
  assert.notEqual(firstSettings.deviceId, secondSettings.deviceId); // 两端不是共享资料库的两个页面。
  assert.equal(firstSettings.displayName, '本机测试 A'); // 通讯录可明确辨认 A。
  assert.equal(secondSettings.displayName, '本机测试 B'); // 通讯录可明确辨认 B。
  for (const [current, other] of [[first, secondSettings], [second, firstSettings]]) { // current 为被观察端，other 为另一端身份。
    const devices = await waitFor(async () => (await api(current, '/api/lan/devices')).devices, (list) => list.some((device) => device.deviceId === other.deviceId && device.status === 'online'), 'UDP 自动发现'); // 不手动插入通讯录。
    assert.equal(devices.length, 1); // 回环测试不能混入真实局域网设备。
    assert.equal(devices[0].ip, '127.0.0.1'); // 实际发现来源必须为回环地址。
    assert.equal(devices[0].fileProto, 2); // 原有协议能力仍经真实 UDP 公布。
  }
  const conversationA = (await api(first, '/api/lan/conversations/dm', { peerDeviceId: secondSettings.deviceId })).conversation; // 用真实 API 建立 A 的私聊。
  const conversationB = (await api(second, '/api/lan/conversations/dm', { peerDeviceId: firstSettings.deviceId })).conversation; // 建立 B 的对应私聊。
  await api(first, `/api/lan/conversations/${conversationA.id}/messages`, { content: '本机双实例消息验证', kind: 'text' }); // 也验证不同 TCP 端口的普通消息兼容。
  await waitFor(async () => (await api(second, `/api/lan/conversations/${conversationB.id}/messages`)).messages, (list) => list.some((message) => message.content === '本机双实例消息验证'), '真实消息送达'); // 不通过文件控制接口伪造消息。
  const clientA = await connectPage(first); // A 的真实应用 UI。
  const clientB = await connectPage(second); // B 的真实应用 UI。
  clients.push(clientA, clientB); // 登记调试连接，失败同样释放。
  await openConversation(clientA, conversationA.id, secondSettings.displayName); // 与手工选择收件人同一路径。
  await openConversation(clientB, conversationB.id, firstSettings.displayName); // B 能看到对应接收卡片。
  const emojiContent = '本地表情互传 [飞书:了解] [飞书:微笑]'; // 合成正文覆盖文字图案与小黄脸，不读取用户消息。
  for (const [sender, conversation, receiver] of [[first, conversationA, clientB], [second, conversationB, clientA]]) { // sender 为实际发送端，conversation 为对应会话，receiver 为对端真实页面。
    await api(sender, `/api/lan/conversations/${conversation.id}/messages`, { content: emojiContent, kind: 'text' }); // 使用现有生产消息通道互传稳定文字标记。
    await waitFor(() => receiver.evaluate(`Array.from(document.querySelectorAll('.lan-bubble')).some((bubble) => bubble.textContent.includes('本地表情互传') && Array.from(bubble.querySelectorAll('img')).filter((image) => image.complete && image.naturalWidth > 0 && image.getAttribute('src').startsWith('emoji/feishu/')).length === 2)`), Boolean, '对端本地表情原图加载'); // 必须真实解码本机 PNG，只有文字送达不算通过。
  }
  await clientA.evaluate('window.larkDesktop.focusWindow().then(() => true)'); // 显示本次独立验收窗口，使截图具有真实合成帧。
  await clientA.evaluate('document.querySelector(\'button[title="选择表情"]\')?.click(); true;'); // 通过实际输入工具按钮打开生产面板。
  await waitFor(() => clientA.evaluate('Boolean(document.querySelector(".lan-emoji-popover"))'), Boolean, '真实桌面表情面板'); // 确认面板存在后保存截图。
  await captureUI(clientA, 'emoji-panel.png'); // 可选保存浅色主题真实外观。
  await clientA.evaluate('document.documentElement.dataset.theme = "dark"; true;'); // 只在隔离验收页面切换主题，不写用户设置。
  await captureUI(clientA, 'emoji-panel-dark.png'); // 核对同一面板的主题变量适配。
  await clientA.evaluate('document.documentElement.dataset.theme = "light"; document.querySelector(\'button[title="选择表情"]\')?.click(); true;'); // 恢复验收页面并关闭面板，避免影响后续原有用例。
  for (const [sender, conversation, receiver, text] of [ // 每轮分别验证一个方向，接收端始终停留在当前私聊。
    [first, conversationA, clientB, 'A到B正文刷新验证'], // A 发送、B 观察真实正文。
    [second, conversationB, clientA, 'B到A正文刷新验证'], // B 回复、A 观察真实正文。
  ]) {
    const startedAt = performance.now(); // 从提交开始计时，包含后台派送及界面轮询时间。
    await api(sender, `/api/lan/conversations/${conversation.id}/messages`, { content: text, kind: 'text' }); // 通过生产入口提交普通消息。
    await waitFor(() => receiver.evaluate(`Array.from(document.querySelectorAll('.lan-bubble')).some((item) => item.textContent.includes(${JSON.stringify(text)}))`), Boolean, '当前聊天正文刷新'); // 必须出现在聊天正文，侧栏摘要不算收到。
    console.log(`${text}：${Math.round(performance.now() - startedAt)}ms`); // 记录实际观察延迟，不宣称网络保证。
  }
  await clientB.evaluate(`
    // root 为本次实际消息工作区，计数仅存在当前验收页面 DOM，不进入产品代码。
    const root = document.documentElement; // HTML 根保留观察器，切换模块导致消息组件卸载时也能记录新动画。
    root.dataset.nudgeStarts = '0'; // 动画开始次数用于验证收到震动，而非仅收到文本。
    // event 为真实 CSS 动画事件，仅统计聊天区域自身的震动动画。
    root.addEventListener('animationstart', (event) => {
      if (event.animationName.includes('lan-nudge-shake')) { // Vue scoped CSS 可能附加作用域后缀。
        root.dataset.nudgeStarts = String(Number(root.dataset.nudgeStarts) + 1); // 登记真实播放次数。
      }
    });
    true; // 表示观察器安装完成。
  `); // 接收端只记录真实动画，不手动触发震动。
  await clientA.evaluate('document.querySelector(\'button[title="发送窗口震动提醒"]\')?.click(); true;'); // 通过真实发送按钮创建震动消息。
  await waitFor(() => clientB.evaluate('Number(document.documentElement.dataset.nudgeStarts)'), (count) => count === 1, '对端实际播放震动'); // 对端必须收到消息后产生动画事件。
  await waitFor(() => clientB.evaluate('Boolean(document.querySelector(".lan-chat-main.is-nudging"))'), (active) => !active, '震动动画结束复位'); // 动画结束事件应释放状态，不残留震动类。
  await clientB.evaluate('Array.from(document.querySelectorAll(".lan-conv-row")).find((item) => item.textContent.includes("文件传输助手"))?.click(); true;'); // 切换会话，避免把历史震动当成新提醒。
  await waitFor(() => clientB.evaluate('document.querySelector("[data-lan-drop]")?.getAttribute("data-lan-drop")'), (id) => id === 'assistant:self', '切换到助手'); // 确认真实会话已经切换。
  await openConversation(clientB, conversationB.id, firstSettings.displayName); // 回到含历史震动的会话。
  await waitFor(() => clientB.evaluate('document.querySelector(".lan-message-scroll")?.textContent.includes("发送了一次窗口震动提醒")'), Boolean, '重新加载历史震动'); // 必须等待历史正文加载完成。
  assert.equal(await clientB.evaluate('Number(document.documentElement.dataset.nudgeStarts)'), 1); // 历史加载及相同记录刷新不得再次震动。
  for (const [action, expectedCount] of [['state', 2], ['minimize', 3], ['hide', 4]]) { // action 覆盖其它页面、最小化和模拟托盘隐藏，expectedCount 为预期真实动画累计次数。
    await clientB.evaluate('document.querySelector(\'button[title="文件"]\')?.click(); true;'); // 让消息组件完全卸载，不能依赖旧页面监听。
    await waitFor(() => clientB.evaluate('Boolean(document.querySelector(".lan-files-page"))'), Boolean, '切到文件页面'); // 确认接收端确实不在消息页。
    await testWindowState(pair.childList[1], action); // 使用真实系统窗口状态，不模拟 document.hidden。
    await clientA.evaluate('document.querySelector(\'button[title="发送窗口震动提醒"]\')?.click(); true;'); // 发送端仍走实际按钮和普通投递通道。
    await waitFor(() => clientB.evaluate('document.querySelector("[data-lan-drop]")?.getAttribute("data-lan-drop")'), (id) => id === conversationB.id, '震动自动打开对应会话'); // 跨页面回到真正发送人的会话。
    await waitFor(() => clientB.evaluate('Number(document.documentElement.dataset.nudgeStarts)'), (count) => count === expectedCount, '跨页面震动播放一次'); // 新挂载组件也必须播放且只播放一次。
    const state = await testWindowState(pair.childList[1]); // 读取唤起后的原生窗口状态。
    assert.equal(state.visible, true); // 隐藏到托盘的窗口必须真正显示。
    assert.equal(state.minimized, false); // 最小化窗口必须还原。
    console.log(`震动唤起 ${action}：visible=${state.visible}, minimized=${state.minimized}, focused=${state.focused}`); // 如实记录操作系统实际聚焦结果。
    await waitFor(() => clientB.evaluate('Boolean(document.querySelector(".lan-chat-main.is-nudging"))'), (active) => !active, '跨页面动画结束'); // 下轮测试从稳定终态开始。
  }
  await api(second, '/api/lan/settings', { allowWindowNudge: false }, 'PUT'); // 关闭接收端真实设置，验证后台不会强行打扰。
  await testWindowState(pair.childList[1], 'hide'); // 让窗口处于真实隐藏状态。
  const disabledNudge = (await api(first, `/api/lan/conversations/${conversationA.id}/messages`, { content: '禁用震动验收', kind: 'nudge' })).message; // 创建不同编号的震动，避免以去重代替设置判断。
  await waitFor(async () => (await api(second, `/api/lan/conversations/${conversationB.id}/messages`)).messages, (list) => list.some((message) => message.id === disabledNudge.id), '禁用时震动消息仍正常送达'); // 必须确认收到后再判断没有唤起。
  assert.equal((await testWindowState(pair.childList[1])).visible, false); // 禁用接收震动时维持隐藏。
  assert.equal(await clientB.evaluate('Number(document.documentElement.dataset.nudgeStarts)'), 4); // 不播放禁用期间的震动。
  await api(second, '/api/lan/settings', { allowWindowNudge: true }, 'PUT'); // 恢复默认允许接收，继续其它场景。
  const repeated = await fetch(`http://127.0.0.1:${second.tcpPort}/deliver`, { // 模拟回执丢失后的真实对端重投，不直接调用服务内部函数。
    method: 'POST', // 与普通消息投递使用相同入口。
    headers: { 'Content-Type': 'application/json' }, // 对端消息 JSON 契约。
    body: JSON.stringify({ from: firstSettings.deviceId, to: secondSettings.deviceId, message: disabledNudge }), // 重用刚收到的编号，必须只返回幂等回执。
    signal: AbortSignal.timeout(5000), // 断言失败时不无限等待。
  });
  assert.equal(repeated.ok, true); // 重投仍须返回正常回执。
  assert.equal((await testWindowState(pair.childList[1])).visible, false); // 即使此时已重新启用，重复投递也不能唤醒。
  await clientB.evaluate('document.querySelector(\'button[title="文件"]\')?.click(); true;'); // 切出消息页，验证普通文字不会抢占页面。
  await waitFor(() => clientB.evaluate('Boolean(document.querySelector(".lan-files-page"))'), Boolean, '普通消息对照页'); // 确认对照场景起点。
  const ordinary = (await api(first, `/api/lan/conversations/${conversationA.id}/messages`, { content: '普通消息不强制唤起', kind: 'text' })).message; // 新编号普通消息，仍走真实投递。
  await waitFor(async () => (await api(second, `/api/lan/conversations/${conversationB.id}/messages`)).messages, (list) => list.some((message) => message.id === ordinary.id), '普通消息送达对照'); // 收到后再验证不打扰。
  assert.equal((await testWindowState(pair.childList[1])).visible, false); // 普通文字不弹出隐藏窗口。
  assert.equal(await clientB.evaluate('Boolean(document.querySelector(".lan-files-page"))'), true); // 普通文字不强制跳到消息页。
  await clientA.evaluate('document.querySelector(\'button[title="发送窗口震动提醒"]\')?.click(); true;'); // 重新启用后发送全新震动，应恢复正常唤起。
  await waitFor(() => clientB.evaluate('Number(document.documentElement.dataset.nudgeStarts)'), (count) => count === 5, '重新启用后新震动唤起'); // 不能把禁用期间的历史记录补播。
  assert.equal((await testWindowState(pair.childList[1])).visible, true); // 新的有效提醒恢复真实窗口。
  await clientA.evaluate('window.larkDesktop.focusWindow()'); // 截图前显示原本隐藏的发送窗口，确保原生模态框能产生实际合成帧。
  const samplePath = path.join(root, 'README-便携版说明.txt'); // 用与参考图一致的文本文件名验证真实授权摘要。
  await fs.writeFile(samplePath, Buffer.alloc(1229, 84)); // 一点二 KiB 合成文件，不读取用户资料。
  const folderPath = path.join(root, 'lan-test'); // 合成目录只在本次隔离根内。
  await fs.mkdir(path.join(folderPath, 'empty-folder'), { recursive: true }); // 同时保留一个空子目录，验证真实目录传输。
  await fs.writeFile(path.join(folderPath, 'folder-entry.txt'), 'folder transfer verification'); // 可核对的合成目录内容。
  for (const closeMode of ['cancel', 'close', 'escape']) { // closeMode 覆盖取消按钮、右上角关闭及 Escape 三种取消路径。
    await dragChatFiles(clientA, [samplePath], closeMode === 'cancel' ? 'drag-overlay.png' : undefined); // 每次重新进行真实拖入授权。
    assert.equal(await clientA.evaluate('document.querySelector("#lan-send-dialog-title")?.textContent'), '发送给 本机测试 B'); // 收件人必须与拖入时会话一致。
    assert.equal(await clientA.evaluate('document.querySelector(".lan-send-dialog-name")?.textContent'), 'README-便携版说明.txt'); // 文件名来自真实授权。
    assert.equal(await clientA.evaluate('document.querySelector(".lan-send-dialog-size")?.textContent'), '1.2 KB'); // 大小单位与参考图一致。
    assert.equal((await api(first, '/api/lan/transfers')).transfers.length, 0); // 点击发送前绝不能创建任务。
    if (closeMode === 'cancel') { // 第一轮保存真实文件确认卡片，供视觉对照。
      await captureUI(clientA, 'file-dialog.png'); // 捕获文件图标、名称、大小与两个按钮。
      await clientA.evaluate('document.querySelector(".lan-send-dialog-button:not(.is-primary)")?.click(); true;'); // 实际点击取消。
    } else if (closeMode === 'close') { // 验证右上角关闭与取消行为相同。
      await clientA.evaluate('document.querySelector(".lan-send-dialog-close")?.click(); true;'); // 实际点击关闭叉号。
    } else { // Escape 使用真实键盘事件，不直接调用取消方法。
      await clientA.command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); // 原生 dialog 处理取消。
      await clientA.command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); // 释放测试键，避免影响后续输入。
    }
    await waitFor(() => clientA.evaluate('Boolean(document.querySelector("dialog.lan-send-dialog[open]"))'), (open) => !open, '取消后关闭文件确认'); // 确认没有残留模态层。
    assert.equal((await api(first, '/api/lan/transfers')).transfers.length, 0); // 取消不能留下文件卡片或任务。
  }
  await dragChatFiles(clientA, [folderPath]); // 原生拖入目录，必须显示目录摘要而不是文档导入。
  assert.equal(await clientA.evaluate('Boolean(document.querySelector(".lan-send-folder-icon"))'), true); // 目录使用参考图的实心文件夹图标。
  await captureUI(clientA, 'folder-dialog.png'); // 保存真实目录确认卡片供视觉核对。
  await clientA.evaluate('document.querySelector(".lan-send-dialog-button:not(.is-primary)")?.click(); true;'); // 首次目录预览取消，保持后续基线无任务。
  await waitFor(() => clientA.evaluate('Boolean(document.querySelector("dialog.lan-send-dialog[open]"))'), (open) => !open, '取消目录确认'); // 释放本次目录授权。
  await api(second, '/api/lan/settings', { speedLimitMbps: 1 }, 'PUT'); // 仅限隔离实例限速为每秒一 MB，确保能观察活动速度。
  const sourcePath = path.join(root, 'dual-instance-synthetic.bin'); // 只生成本次验证合成来源。
  const content = Buffer.alloc(4 * 1024 * 1024, 83); // 四 MiB 合成内容，限速后留出多个真实测速周期。
  await fs.writeFile(sourcePath, content); // 不读取用户文件。
  await dragChatFiles(clientA, [sourcePath]); // 真实拖入文件，沿用与预览取消相同的授权入口。
  await clientA.evaluate('document.querySelector(".lan-send-dialog-button.is-primary")?.click(); true;'); // 只有点击真实发送按钮才开始创建任务，不再出现第二次确认。
  await waitFor(() => clientB.evaluate('Array.from(document.querySelectorAll(".lan-tool-chip")).some((button) => button.textContent.trim() === "接收")'), Boolean, '文件接收卡'); // B 的 UI 展示实际待接收任务。
  await clientB.evaluate('Array.from(document.querySelectorAll(".lan-tool-chip")).find((button) => button.textContent.trim() === "接收")?.click(); true;'); // 实际点击 B 的接收按钮。
  const speedText = await waitFor(() => clientB.evaluate('document.querySelector(".lan-file-card-speed")?.textContent ?? ""'), (text) => /[1-9]/.test(text) && text.includes('/s'), '接收卡片实时速度'); // 验证真实 Vue 界面显示非零速率，不只检查 API。
  console.log(`实际接收卡片速度：${speedText}`); // 记录本次实际展示内容。
  await clientB.evaluate('document.querySelector(\'button[title="文件"]\')?.click(); true;'); // 验证文件中心也读取同一速率状态。
  await waitFor(() => clientB.evaluate('Array.from(document.querySelectorAll(".lan-xfer-meta")).some((item) => /[1-9].*\\/s/.test(item.textContent))'), Boolean, '文件中心实时速度'); // 实际 DOM 必须显示非零速度。
  await openConversation(clientB, conversationB.id, firstSettings.displayName); // 返回原私聊，继续核对完成卡片。
  await waitFor(async () => (await api(second, '/api/lan/transfers')).transfers, (list) => list.some((task) => task.name === 'dual-instance-synthetic.bin' && task.status === 'completed'), '接收完成'); // 真实落盘后才能成功。
  await waitFor(async () => (await api(first, '/api/lan/transfers')).transfers, (list) => list.some((task) => task.status === 'completed'), '发送完成回执'); // 确认双方状态收敛。
  assert.deepEqual(await fs.readFile(path.join(second.profileRoot, 'received', 'dual-instance-synthetic.bin')), content); // 接收目录和字节内容均正确。
  await dragChatFiles(clientA, [folderPath]); // 目录确认后也必须走真实传输，而非仅显示预览。
  await clientA.evaluate('document.querySelector(".lan-send-dialog-button.is-primary")?.click(); true;'); // 明确确认发送整个目录。
  await waitFor(() => clientB.evaluate('Array.from(document.querySelectorAll(".lan-tool-chip")).some((button) => button.textContent.trim() === "接收")'), Boolean, '目录接收卡'); // 接收方看到新建目录任务。
  await clientB.evaluate('Array.from(document.querySelectorAll(".lan-tool-chip")).find((button) => button.textContent.trim() === "接收")?.click(); true;'); // 使用真实接收按钮。
  await waitFor(async () => (await api(second, '/api/lan/transfers')).transfers, (list) => list.some((task) => task.name === 'lan-test' && task.status === 'completed'), '目录传输完成'); // 最终落盘才算成功。
  assert.equal(await fs.readFile(path.join(second.profileRoot, 'received', 'lan-test', 'folder-entry.txt'), 'utf8'), 'folder transfer verification'); // 核对真实目录内容。
  assert.equal((await fs.stat(path.join(second.profileRoot, 'received', 'lan-test', 'empty-folder'))).isDirectory(), true); // 空子目录也必须保留。
  const taskCount = (await api(first, '/api/lan/transfers')).transfers.length; // 混合预览前的真实任务基线。
  await dragChatFiles(clientA, [samplePath, folderPath]); // 多选文件与目录也使用同一个确认卡片。
  assert.equal(await clientA.evaluate('document.querySelectorAll(".lan-send-dialog-item").length'), 2); // 两项真实摘要均可见。
  await clientA.evaluate('document.querySelector(".lan-send-dialog-button:not(.is-primary)")?.click(); true;'); // 取消整批混合项目。
  await waitFor(() => clientA.evaluate('Boolean(document.querySelector("dialog.lan-send-dialog[open]"))'), (open) => !open, '取消混合文件确认'); // 不残留模态层。
  assert.equal((await api(first, '/api/lan/transfers')).transfers.length, taskCount); // 取消不重复创建任何任务。
  await waitFor(() => clientB.evaluate('Boolean(document.querySelector(".lan-file-card-speed"))'), (visible) => !visible, '完成后隐藏实时速度'); // 终态不保留旧速率。
  assert.equal(await clientB.evaluate('window.larkDesktop.revealTransfer("nonexistent-transfer")'), false); // 受限桥必须拒绝无效任务编号。
  const receivedTask = (await api(second, '/api/lan/transfers')).transfers.find((task) => task.name === 'dual-instance-synthetic.bin'); // 查找本次合成文件的真实完成记录。
  assert.ok(receivedTask, '缺少合成接收记录'); // 禁止对未知任务宣称定位成功。
  assert.equal(await clientB.evaluate(`window.larkDesktop.revealTransfer(${JSON.stringify(receivedTask.id)})`), true); // 实际调用宿主 shell，唤起资源管理器定位合成文件，不运行文件内容。
  await fs.unlink(path.join(second.profileRoot, 'received', 'dual-instance-synthetic.bin')); // 只删除本次已经核对过的合成文件，模拟用户移走文件。
  assert.equal(await clientB.evaluate(`window.larkDesktop.revealTransfer(${JSON.stringify(receivedTask.id)})`), false); // 已移动文件不得显示假成功。
  await verifyCloudUpload(clientA, first, root); // 用同一真实程序验证云文档区域与后台上传，不访问正式资料。
  await new Promise((resolve, reject) => { // resolve 在 A 完全退出后完成，reject 接收专用 IPC 错误。
    pair.childList[0].once('exit', resolve); // 先订阅退出，避免漏掉快速关闭。
    pair.childList[0].send('lan-test:quit', (error) => { // error 为当前测试子进程通道错误。
      if (error) { // 异常关闭不能默认为成功。
        reject(error); // 交验证清理流程。
      }
    });
  });
  await waitFor(async () => (await api(second, '/api/lan/devices')).devices, (list) => list.some((device) => device.deviceId === firstSettings.deviceId && device.status === 'offline'), '关闭 A 后离线'); // B 继续运行，依靠真实心跳超时离线。
  restarted = await startLanPair({ root, instance: 'A', hidden: true }); // 只重开 A，B 的端口和状态保持运行。
  assert.equal((await api(restarted.configList[0], '/api/lan/settings')).settings.deviceId, firstSettings.deviceId); // 沿用 A 的同一个隔离资料库身份。
  await waitFor(async () => (await api(second, '/api/lan/devices')).devices, (list) => list.some((device) => device.deviceId === firstSettings.deviceId && device.status === 'online'), '重开 A 后上线'); // 自动重新发现，不手工插入联系人。
  console.log('双实例验证通过：文件/目录真实拖入预览、取消关闭及 Escape、确认后传输与空目录核对、混合预览不重复建任务；震动唤起、速度、系统定位及退出重连均通过。'); // 只输出实际验证范围。
} finally {
  for (const client of clients) { // client 为当前验证拥有的调试连接。
    client.close(); // 不操作用户其他浏览器或窗口。
  }
  await restarted?.stop(); // 先回收单独重开的 A，避免保留第二个启动器持有的进程。
  await pair?.stop(); // 确认文件句柄与两个真实进程全部退出。
  if (pair) { // 启动成功时才检查已用过的端口。
    for (const config of pair.configList) { // config 为 A/B 已退出实例。
      for (const port of [config.apiPort, config.tcpPort]) { // port 为本端管理和文件服务端口。
        const server = net.createServer(); // 只用于断言无残留监听。
        await new Promise((resolve, reject) => { // resolve/reject 对应端口释放成功或失败。
          server.once('error', reject); // 占用就明确失败。
          server.listen(port, '127.0.0.1', () => server.close(resolve)); // 无参数绑定回调，检查后立即释放。
        });
      }
    }
  }
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); // 只清理当前 mkdtemp 创建的合成资料。
}
