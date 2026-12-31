import assert from 'node:assert/strict'; // 引入严格断言模块
import { spawn, type ChildProcess } from 'node:child_process'; // 引入子进程模块用于真实启动与重启后端服务
import fs from 'node:fs'; // 引入文件系统模块用于管理隔离临时目录
import net from 'node:net'; // 引入网络模块用于分配空闲本地端口
import os from 'node:os'; // 引入系统模块获取临时目录路径
import path from 'node:path'; // 引入路径处理模块
import test from 'node:test'; // 引入 Node.js 原生测试运行器
import type { DocItem } from '@/types/document'; // 引入文档项类型
import {
  detectDraftRecoveryCandidates, // 引入草稿恢复检测函数
  loadAllDrafts, // 引入草稿读取函数
  removeLocalDraft, // 引入草稿清理函数
  saveLocalDraft, // 引入草稿写入函数
  type KeyValueStorageLike, // 引入存储接口类型
} from '@/features/documents/draftStorage'; // 引入草稿存储模块（S04）
import {
  LEGACY_DOCS_KEY, // 旧数据键名
  MIGRATED_FLAG_KEY, // 迁移完成标记键名
  runLegacyMigration, // 安全迁移主函数
} from '@/features/documents/legacyMigration'; // 引入旧数据迁移模块（S05）
import { DocumentSaveManager, type DocPatch } from '@/features/documents/saveManager'; // 引入保存队列管理器
import { createLogger } from '../server/logger'; // 验证轮转和异常脱敏，不启动额外服务。

/**
 * 内存键值存储模拟器（用于无浏览器环境测试 localStorage 行为）
 */
class MemoryStorage implements KeyValueStorageLike { // 定义内存存储类
  private readonly store = new Map<string, string>(); // 内部键值映射表

  public getItem(key: string): string | null { // 读取键值
    return this.store.get(key) ?? null; // 不存在返回 null
  } // getItem 结束

  public setItem(key: string, value: string): void { // 写入键值
    this.store.set(key, value); // 保存字符串值
  } // setItem 结束

  public removeItem(key: string): void { // 删除键值
    this.store.delete(key); // 移除项
  } // removeItem 结束
} // 内存存储类结束

/**
 * 分配一个本机临时空闲 TCP 端口，避免与开发服务 3001 冲突
 */
async function allocateFreePort(): Promise<number> { // 定义空闲端口分配函数
  return new Promise((resolve, reject) => { // 返回 Promise
    const server = net.createServer(); // 创建临时 TCP 服务
    server.listen(0, '127.0.0.1', () => { // 绑定随机空闲端口
      const addr = server.address(); // 读取实际绑定地址
      if (!addr || typeof addr === 'string') { // 校验地址格式
        server.close(); // 关闭服务
        reject(new Error('无法获取临时端口号')); // 拒绝
        return; // 退出
      } // 校验结束
      const port = addr.port; // 提取端口号
      server.close(() => resolve(port)); // 关闭临时监听并返回端口
    }); // listen 结束
    server.on('error', reject); // 异常透传
  }); // Promise 结束
} // 端口分配结束

/**
 * 独立后端测试进程控制器（支持启动、真实重启与关闭，严格使用临时数据目录）
 */
class TestBackendController { // 定义后端进程控制器类
  public readonly dataDir: string; // 隔离临时数据目录
  public readonly port: number; // 监听端口
  public readonly baseUrl: string; // 接口基础地址
  private proc: ChildProcess | null = null; // 后端子进程句柄

  constructor(dataDir: string, port: number) { // 构造函数
    this.dataDir = dataDir; // 保存临时目录
    this.port = port; // 保存端口
    this.baseUrl = `http://127.0.0.1:${port}`; // 拼接基础 URL
  } // 构造函数结束

  /**
   * 启动后端服务并轮询健康检查直至就绪
   */
  public async start(): Promise<void> { // 定义启动方法
    const tsxBin = path.resolve(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs'); // 直接定位 tsx 入口避免 shell 包装差异
    this.proc = spawn(process.execPath, [tsxBin, 'server/index.ts'], { // 启动后端进程
      cwd: process.cwd(), // 工作目录
      env: { // 注入隔离环境变量
        ...process.env, // 继承基础环境
        API_PORT: String(this.port), // 指定测试端口
        LARK_DATA_DIR: this.dataDir, // 指定临时隔离数据目录（Q01）
        LARK_BACKUP_DIR: path.join(this.dataDir, 'backups'), // 避免测试写入真实备份目录。
        LARK_BACKUP_MINUTES: '0', // 禁止宿主机定时配置干扰手动备份验证。
      }, // env 结束
      stdio: 'pipe', // 捕获输出防止污染测试日志
    }); // spawn 结束

    const deadline = Date.now() + 10000; // 最长等待 10 秒就绪
    while (Date.now() < deadline) { // 轮询健康检查接口
      try { // 发起健康检查
        const res = await fetch(`${this.baseUrl}/api/health`); // 请求 /api/health
        if (res.ok) return; // 就绪则返回
      } catch { // 尚未监听则继续等待
        // 忽略启动期连接拒绝
      } // 捕获结束
      await new Promise((r) => setTimeout(r, 80)); // 间隔 80ms 重试
    } // 轮询结束
    throw new Error('测试后端启动超时'); // 超时报错
  } // 启动方法结束

  /**
   * 停止当前后端进程并等待退出
   */
  public async stop(): Promise<void> { // 定义停止方法
    if (!this.proc) return; // 未运行直接返回
    const target = this.proc; // 暂存句柄
    this.proc = null; // 置空
    await new Promise<void>((resolve) => { // 等待子进程退出
      const timer = setTimeout(() => { // 兜底超时释放
        resolve(); // 强制结束等待
      }, 2000); // 2 秒兜底
      target.once('exit', () => { // 监听退出事件
        clearTimeout(timer); // 清理兜底计时器
        resolve(); // 完成退出
      }); // 监听结束
      target.kill(); // 终止后端进程
    }); // Promise 结束
  } // 停止方法结束

  /**
   * 真实重启后端进程以验证磁盘持久化数据（Q02 要求验证重启后数据）
   */
  public async restart(): Promise<void> { // 定义重启方法
    await this.stop(); // 先停止旧进程
    await this.start(); // 再启动新进程重新加载磁盘数据库
  } // 重启方法结束

  /**
   * 发起后端 JSON API 请求的便捷封装
   */
  public async requestJson<T>(urlPath: string, init?: RequestInit): Promise<{ status: number; body: T }> { // 定义请求方法
    const res = await fetch(`${this.baseUrl}${urlPath}`, { // 发起 HTTP 请求
      ...init, // 透传请求配置
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) }, // 默认 JSON 请求头
    }); // 请求结束
    const body = (await res.json()) as T; // 解析 JSON 响应
    return { status: res.status, body }; // 返回状态码与响应体
  } // 请求方法结束

  /**
   * 清理临时数据目录（Windows 下子进程退出后文件句柄释放偶有短暂延迟，启用重试避免偶发 EPERM）
   */
  public cleanup(): void { // 定义清理方法
    fs.rmSync(this.dataDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 }); // 带重试递归删除临时目录
  } // 清理方法结束
} // 后端进程控制器类结束

/** 通过真实 HTTP 串联拆分后的路由，返回验证响应字段和资源挂载的异步任务。 */
test('A03: 跨路由创建、检索、回收、恢复和上传保持原接口契约', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-routes-')); // 所有数据库、图片与日志均写入隔离目录。
  const backend = new TestBackendController(directory, await allocateFreePort()); // 使用独立端口启动实际入口。
  try {
    await backend.start(); // 健康检查成功后再发送业务请求。
    const created = await backend.requestJson<{ doc: DocItem }>('/api/docs', {
      method: 'POST', // 使用原客户端的新建接口。
      body: JSON.stringify({ title: '跨路由验证' }), // 唯一标题用于核对搜索命中。
    });
    assert.equal(created.status, 201); // 新建必须返回创建状态。
    const id = created.body.doc.id; // 后续路由共享服务端分配的文档 ID。
    const history = await backend.requestJson<{ versions: unknown[] }>(`/api/docs/${id}/versions`); // 详情路径不能遮挡版本子路由。
    assert.equal(history.body.versions.length, 1); // 新建时已有创建快照。
    const search = await backend.requestJson<{ hits: DocItem[] }>('/api/search?q=跨路由验证'); // 验证中文查询参数。
    assert.equal(search.body.hits[0]?.id, id); // 命中同一文档。
    await backend.requestJson(`/api/docs/${id}`, { method: 'DELETE' }); // 通过文档路由软删除。
    const missing = await backend.requestJson(`/api/docs/${id}`); // 正常目录不能再读取该文档。
    assert.equal(missing.status, 404); // 保留缺失文档状态码。
    const restored = await backend.requestJson<{ restoredIds: string[] }>(`/api/trash/${id}/restore`, { method: 'POST' }); // 不指定父目录时恢复原位置。
    assert.deepEqual(restored.body.restoredIds, [id]); // 回收站路由需返回实际恢复列表。
    const tasks = await backend.requestJson<{ lists: unknown[] }>('/api/tasks'); // 检查任务与清单的组合响应。
    assert.ok(tasks.body.lists.length > 0); // 默认清单在初始化时创建。
    const reminders = await backend.requestJson<{ items: unknown[] }>('/api/tasks/reminders/claim', {
      method: 'POST', // 通过独立提醒路由领取到期计划。
      body: JSON.stringify({ clientId: 'route-test' }), // 隔离领取客户端。
    });
    assert.deepEqual(reminders.body.items, []); // 新库没有到期任务。
    const invalid = await backend.requestJson('/api/upload', { method: 'POST', body: '{}' }); // 缺少图片字段。
    assert.equal(invalid.status, 400); // 格式错误不能进入写入服务。
    const image = 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='; // 1×1 像素 GIF，检查落盘字节。
    const uploaded = await backend.requestJson<{ url: string }>('/api/upload', {
      method: 'POST', // 通过原上传接口写入临时目录。
      body: JSON.stringify({ dataUrl: 'data:image/gif;base64,' + image }), // 与浏览器文件读取结果一致。
    });
    assert.equal(uploaded.status, 201); // 确认上传成功。
    const response = await fetch(backend.baseUrl + uploaded.body.url); // 使用返回的静态资源地址读取。
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from(image, 'base64')); // 校验完整字节。
    const backups = await backend.requestJson<{ scheduleStatus: string }>('/api/backups'); // 确认调度状态仍可由列表读取。
    assert.equal(backups.body.scheduleStatus, '定时备份未启用'); // 测试进程默认禁用定时任务。
  } finally {
    await backend.stop(); // 等待子进程关闭数据库。
    backend.cleanup(); // 删除本次隔离目录。
  }
});

/** 在临时库制造真实备份失败，返回重启并核对日志的异步任务。 */
test('F16: 重启后保留手动备份失败原因', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-log-')); // 每次使用独立临时目录。
  const backend = new TestBackendController(directory, await allocateFreePort()); // 独立端口避免影响开发服务。
  try {
    fs.writeFileSync(path.join(directory, 'backups'), 'occupied'); // 用普通文件占用备份目录，触发创建失败。
    await backend.start(); // 等待健康检查通过。
    const response = await backend.requestJson('/api/backups', { method: 'POST' }); // 触发手动备份。
    assert.ok(response.status >= 400); // 确认确实走到失败分支。
    await backend.restart(); // 重新打开同一资料库。
    const records = fs.readFileSync(path.join(directory, 'logs', 'server.jsonl'), 'utf8'); // 读取两次启动之间的事件。
    assert.match(records, /"level":"error","operation":"创建备份失败","reason":"(EEXIST|ENOTDIR|EPERM)"/); // 保留系统原因。
    assert.equal(records.split('服务已启动').length - 1, 2); // 新进程追加而非覆盖。
  } finally {
    await backend.stop(); // 先释放数据库文件句柄。
    backend.cleanup(); // 仅清理该用例的临时资料库。
  }
});

/** 用预填文件触发四次轮转，验证留存上限与敏感信息过滤，返回同步断言结果。 */
test('F16: 日志轮转、脱敏与写入降级', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-roll-')); // 独立日志目录。
  const file = path.join(directory, 'server.jsonl'); // 当前事件流文件。
  const log = createLogger(directory); // 绑定本次测试目录。
  try {
    for (let round = 1; round <= 4; round += 1) { // 超出三份归档容量一次。
      fs.writeFileSync(file, String(round).repeat(1024 * 1024)); // 预填 1 MiB ASCII 标记以识别档案顺序。
      log('error', '备份失败', new Error('ENOSPC 正文 草稿 data:image/png;base64,SECRET')); // 模拟异常夹带用户内容。
    }
    assert.equal(fs.readdirSync(directory).length, 4); // 仅保留当前文件与三份归档。
    assert.equal(fs.readFileSync(file + '.3', 'utf8')[0], '2'); // 首份已淘汰，第二份成为最旧档案。
    const record = fs.readFileSync(file, 'utf8'); // 检查最新一条事件的内容。
    assert.match(record, /磁盘空间不足/); // 保留可排查的原因。
    assert.doesNotMatch(record, /正文|草稿|data:image|SECRET/); // 原始异常不得写入。
    createLogger(file)('warn', '模拟日志目录不可用'); // 文件占用目录时仍应返回，不抛异常。
  } finally {
    fs.rmSync(directory, { recursive: true, force: true }); // 无论断言结果如何均清理本次临时文件。
  }
});

/**
 * 封装针对测试后端的更新请求（支持模拟 409 冲突异常结构）
 */
async function putDocToBackend(
  backend: TestBackendController, // 测试后端实例
  docId: string, // 文档 ID
  patch: DocPatch, // 更新补丁
  options?: { expectedUpdatedAt?: number; force?: boolean }, // 乐观锁选项
): Promise<DocItem> { // 定义提交函数
  const payload: Record<string, unknown> = { ...patch }; // 组装请求体
  if (options?.expectedUpdatedAt !== undefined) payload.expectedUpdatedAt = options.expectedUpdatedAt; // 附带基线版本
  if (options?.force) payload.force = true; // 附带强制覆盖标记
  const { status, body } = await backend.requestJson<{ doc?: DocItem; error?: string; serverDoc?: DocItem }>(
    `/api/docs/${encodeURIComponent(docId)}`, // 请求路径
    { method: 'PUT', body: JSON.stringify(payload) }, // 请求配置
  ); // 请求结束
  if (status === 409) { // 构造与前端一致的冲突错误对象
    const err = new Error(body.error || '版本冲突') as Error & { isConflict: true; serverDoc?: DocItem }; // 创建错误对象
    err.isConflict = true; // 设置冲突标记
    err.serverDoc = body.serverDoc; // 附加服务端最新文档
    throw err; // 抛出冲突异常
  } // 409 处理结束
  if (status >= 400 || !body.doc) { // 其他错误抛出异常
    throw new Error(body.error || `HTTP ${status}`); // 抛出错误
  } // 错误判断结束
  return body.doc; // 返回更新后的文档
} // 提交函数结束

test('Q02/S01/S07: 断网时保留标题与正文全部脏字段，恢复后手动重试并经重启核验', async () => { // 用例 1：S01 与 S07
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-q02-s01-')); // 创建隔离临时目录
  const port = await allocateFreePort(); // 分配随机端口
  const backend = new TestBackendController(dataDir, port); // 创建控制器
  await backend.start(); // 启动真实后端

  try { // 执行测试逻辑
    const created = await backend.requestJson<{ doc: DocItem }>('/api/docs', { // 创建测试文档
      method: 'POST', // POST 方法
      body: JSON.stringify({ title: '初始标题', content: '<p>初始正文</p>' }), // 初始数据
    }); // 创建结束
    const docId = created.body.doc.id; // 提取文档 ID

    let offline = true; // 模拟后端断网开关
    const seenStatuses: string[] = []; // 记录状态轨迹以验证 S07
    const manager = new DocumentSaveManager({ // 创建保存管理器
      debounceMs: 30, // 测试使用短防抖加速执行
      persist: async (id, patch, options) => { // 注入可断网的持久化函数
        if (offline) throw new Error('网络已断开'); // 模拟断网失败
        return putDocToBackend(backend, id, patch, options); // 正常落盘
      }, // persist 结束
      onStateChange: (snaps) => { // 记录状态变化
        if (snaps[docId]) seenStatuses.push(snaps[docId].status); // 收集状态
      }, // onStateChange 结束
    }); // 管理器结束

    manager.enqueue(docId, { title: '断网修改后的标题' }); // 先改标题
    assert.equal(manager.getSnapshot(docId).status, 'unsaved'); // S07：立即进入未保存态
    await manager.flush(docId); // 触发保存（此时断网失败）
    assert.equal(manager.getSnapshot(docId).status, 'error'); // S07：进入失败态

    manager.enqueue(docId, { content: '<p>断网后继续编辑的正文</p>' }); // 断网态再改正文
    await manager.flush(docId); // 再次失败
    assert.equal(manager.getSnapshot(docId).status, 'error'); // 仍为失败态
    assert.deepEqual(manager.getSnapshot(docId).pendingPatch, { // S01：标题与正文两处修改均被合并保留
      title: '断网修改后的标题', // 保留标题
      content: '<p>断网后继续编辑的正文</p>', // 保留正文
    }); // 断言结束

    offline = false; // 恢复网络连接
    await manager.retry(docId); // 手动重试保存
    assert.equal(manager.getSnapshot(docId).status, 'saved'); // S07：恢复已保存态
    assert.ok(seenStatuses.includes('unsaved') && seenStatuses.includes('saving') && seenStatuses.includes('error') && seenStatuses.includes('saved')); // 验证状态完备

    await backend.restart(); // 真实重启后端进程验证磁盘数据
    const listed = await backend.requestJson<{ docs: DocItem[] }>('/api/docs'); // 重新读取全量文档
    const persisted = listed.body.docs.find((d) => d.id === docId); // 查找目标文档
    assert.ok(persisted); // 确认存在
    assert.equal(persisted.title, '断网修改后的标题'); // 核对标题落盘
    assert.equal(persisted.content, '<p>断网后继续编辑的正文</p>'); // 核对正文落盘
    manager.dispose(); // 释放管理器
  } finally { // 始终清理进程与临时目录
    await backend.stop(); // 停止后端
    backend.cleanup(); // 删除临时目录
  } // finally 结束
}); // 用例 1 结束

test('Q02/S02: 人为延迟首次保存后继续输入，按序串行提交且最终以最新修改为准', async () => { // 用例 2：S02
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-q02-s02-')); // 创建隔离目录
  const port = await allocateFreePort(); // 分配端口
  const backend = new TestBackendController(dataDir, port); // 创建控制器
  await backend.start(); // 启动后端

  try { // 执行测试
    const created = await backend.requestJson<{ doc: DocItem }>('/api/docs', { // 新建测试文档
      method: 'POST', // POST
      body: JSON.stringify({ title: '顺序测试', content: '<p>v0</p>' }), // 初始内容
    }); // 创建结束
    const docId = created.body.doc.id; // 文档 ID

    let callIndex = 0; // 记录请求序号
    const submittedOrder: string[] = []; // 记录后端收到的提交顺序
    const manager = new DocumentSaveManager({ // 创建保存管理器
      debounceMs: 20, // 短防抖
      persist: async (id, patch, options) => { // 延迟首次请求 180ms
        callIndex += 1; // 递增计数
        const currentCall = callIndex; // 捕获当前次序
        submittedOrder.push(String(patch.content ?? '')); // 记录提交顺序
        if (currentCall === 1) { // 人为延迟首次保存
          await new Promise((r) => setTimeout(r, 180)); // 延迟 180ms
        } // 延迟结束
        return putDocToBackend(backend, id, patch, options); // 写入后端
      }, // persist 结束
    }); // 管理器结束

    manager.enqueue(docId, { content: '<p>v1-旧请求</p>' }); // 第一次修改
    const firstFlush = manager.flush(docId); // 立即发出首次保存（在途延迟中）
    await new Promise((r) => setTimeout(r, 30)); // 等待首次请求进入在途态
    assert.equal(manager.getSnapshot(docId).status, 'saving'); // 此时处于保存中

    manager.enqueue(docId, { content: '<p>v2-最新修改</p>' }); // 在途期间再次输入最新内容
    await firstFlush; // 等待首次及自动串联的下一轮全部完成
    await manager.flush(docId); // 确保队列清空

    assert.equal(manager.getSnapshot(docId).status, 'saved'); // 最终状态为已保存
    assert.deepEqual(submittedOrder, ['<p>v1-旧请求</p>', '<p>v2-最新修改</p>']); // 严格按修改顺序串行提交

    await backend.restart(); // 重启后端核验磁盘最终内容
    const listed = await backend.requestJson<{ docs: DocItem[] }>('/api/docs'); // 拉取列表
    const persisted = listed.body.docs.find((d) => d.id === docId); // 查找文档
    assert.equal(persisted?.content, '<p>v2-最新修改</p>'); // 确认最终内容以最新修改为准
    manager.dispose(); // 清理
  } finally { // 清理资源
    await backend.stop(); // 停止后端
    backend.cleanup(); // 删除目录
  } // finally 结束
}); // 用例 2 结束

test('Q02/S03: 文档 A 保存失败后切换编辑文档 B，A 可单独恢复且 B 状态与内容不受影响', async () => { // 用例 3：S03
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-q02-s03-')); // 临时目录
  const port = await allocateFreePort(); // 随机端口
  const backend = new TestBackendController(dataDir, port); // 控制器
  await backend.start(); // 启动

  try { // 测试体
    const docA = (await backend.requestJson<{ doc: DocItem }>('/api/docs', {
      method: 'POST', // 新建文档 A
      body: JSON.stringify({ title: '文档A', content: '<p>A0</p>' }), // A 初始数据
    })).body.doc; // 获取 A
    const docB = (await backend.requestJson<{ doc: DocItem }>('/api/docs', {
      method: 'POST', // 新建文档 B
      body: JSON.stringify({ title: '文档B', content: '<p>B0</p>' }), // B 初始数据
    })).body.doc; // 获取 B

    let failDocA = true; // 仅让文档 A 保存失败
    const manager = new DocumentSaveManager({ // 保存管理器
      debounceMs: 20, // 短防抖
      persist: async (id, patch, options) => { // 注入按文档故障模拟
        if (id === docA.id && failDocA) throw new Error('文档 A 模拟超时'); // A 失败
        return putDocToBackend(backend, id, patch, options); // 其他正常落盘
      }, // persist 结束
    }); // 管理器结束

    manager.enqueue(docA.id, { content: '<p>A1-未同步内容</p>' }); // 编辑 A
    await manager.flush(docA.id); // 切走时冲刷 A（失败）
    assert.equal(manager.getSnapshot(docA.id).status, 'error'); // A 为失败态

    manager.enqueue(docB.id, { content: '<p>B1-正常保存</p>' }); // 切到 B 编辑
    await manager.flush(docB.id); // 保存 B
    assert.equal(manager.getSnapshot(docB.id).status, 'saved'); // B 为已保存态，不受 A 失败污染
    assert.equal(manager.getSnapshot(docA.id).status, 'error'); // A 仍保持独立失败态并保留脏数据

    failDocA = false; // 恢复 A 通道
    await manager.retry(docA.id); // 单独恢复 A
    assert.equal(manager.getSnapshot(docA.id).status, 'saved'); // A 恢复成功

    await backend.restart(); // 重启核验两篇文档均正确落盘
    const docs = (await backend.requestJson<{ docs: DocItem[] }>('/api/docs')).body.docs; // 读取全部
    assert.equal(docs.find((d) => d.id === docA.id)?.content, '<p>A1-未同步内容</p>'); // 核验 A
    assert.equal(docs.find((d) => d.id === docB.id)?.content, '<p>B1-正常保存</p>'); // 核验 B
    manager.dispose(); // 清理
  } finally { // 清理资源
    await backend.stop(); // 停止
    backend.cleanup(); // 删除临时目录
  } // finally 结束
}); // 用例 3 结束

test('Q02/S04/S07: 600ms 内异常退出保留按文档本地草稿，重开可预览并识别服务端更新版本', async () => { // 用例 4：S04 与 local-draft
  const storage = new MemoryStorage(); // 模拟浏览器 localStorage
  const serverDoc: DocItem = { // 构造服务端文档基线
    id: 'doc_draft_1', // 文档 ID
    title: '服务端原标题', // 标题
    icon: '📄', // 图标
    content: '<p>服务端原正文</p>', // 正文
    pinned: false, // 未置顶
    isFolder: false, // 文档
    parentId: null, // 根目录
    createdAt: 1000, // 创建时间
    updatedAt: 2000, // 基线更新时间
  }; // 文档结束

  const manager = new DocumentSaveManager({ // 模拟异常退出前的编辑器实例
    debounceMs: 600, // 600ms 防抖
    persist: async () => serverDoc, // 尚未触发即刷新退出
    onDraftChange: (id, patch) => saveLocalDraft(id, patch, serverDoc.updatedAt, storage), // 实时写入草稿
    onDraftClear: (id) => removeLocalDraft(id, storage), // 清理草稿
  }); // 管理器结束

  manager.enqueue(serverDoc.id, { title: '未落盘草稿标题', content: '<p>600毫秒内输入的新正文</p>' }); // 输入后未满 600ms 即崩溃退出
  manager.dispose(); // 模拟页面突然关闭（防抖未触发）

  const drafts = loadAllDrafts(storage); // 重开页面后读取本地草稿
  assert.ok(drafts[serverDoc.id]); // 草稿已持久化

  const candidatesSameVersion = detectDraftRecoveryCandidates([serverDoc], drafts); // 服务端未变更场景
  assert.equal(candidatesSameVersion.length, 1); // 检测到 1 条候选
  assert.equal(candidatesSameVersion[0].hasNewerServerVersion, false); // 服务端无更新版本
  assert.equal(candidatesSameVersion[0].previewTitle, '未落盘草稿标题'); // 可预览标题
  assert.ok(candidatesSameVersion[0].previewSnippet.includes('600毫秒内输入的新正文')); // 可预览正文摘要

  const newerServerDoc: DocItem = { ...serverDoc, updatedAt: 5000, content: '<p>其他窗口写入的更新正文</p>' }; // 模拟服务端已有更新版本
  const candidatesNewerServer = detectDraftRecoveryCandidates([newerServerDoc], drafts); // 检测版本对比
  assert.equal(candidatesNewerServer.length, 1); // 仍提示候选
  assert.equal(candidatesNewerServer[0].hasNewerServerVersion, true); // 明确标记服务端已有更新版本，禁止静默覆盖

  const reopenedManager = new DocumentSaveManager({ debounceMs: 600, persist: async () => serverDoc }); // 模拟用户确认恢复草稿
  reopenedManager.markLocalDraft(serverDoc.id, drafts[serverDoc.id].patch); // 恢复为本地草稿态
  assert.equal(reopenedManager.getSnapshot(serverDoc.id).status, 'local-draft'); // S07：精确区分 local-draft 状态
  reopenedManager.dispose(); // 清理
}); // 用例 4 结束

test('Q02/S05: 旧数据迁移区分解析失败、请求失败与成功，失败保留原数据且重复导入不产生重复文档', async () => { // 用例 5：S05
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-q02-s05-')); // 临时目录
  const port = await allocateFreePort(); // 分配端口
  const backend = new TestBackendController(dataDir, port); // 控制器
  await backend.start(); // 启动后端

  try { // 执行迁移测试
    const storageBroken = new MemoryStorage(); // 场景 1：JSON 损坏
    storageBroken.setItem(LEGACY_DOCS_KEY, '{broken_json'); // 写入损坏数据
    const parseRes = await runLegacyMigration(storageBroken, async () => []); // 执行迁移
    assert.equal(parseRes.status, 'parse-error'); // 明确识别为解析失败
    assert.equal(storageBroken.getItem(MIGRATED_FLAG_KEY), null); // 绝不误标已完成
    assert.equal(storageBroken.getItem(LEGACY_DOCS_KEY), '{broken_json'); // 保留原始数据

    const storageRetry = new MemoryStorage(); // 场景 2：后端请求失败后重试
    const legacyPayload: DocItem[] = [ // 构造旧版文档数据
      {
        id: 'legacy_doc_001', // 固定 ID 验证幂等去重
        title: '旧版迁移文档', // 标题
        icon: '📝', // 图标
        content: '<p>来自旧版 localStorage</p>', // 正文
        pinned: false, // 未置顶
        isFolder: false, // 文档
        parentId: null, // 根目录
        createdAt: 1000, // 创建时间
        updatedAt: 2000, // 更新时间
      }, // 文档项结束
    ]; // 数组结束
    storageRetry.setItem(LEGACY_DOCS_KEY, JSON.stringify(legacyPayload)); // 写入合法旧数据

    const reqFailRes = await runLegacyMigration(storageRetry, async () => { // 模拟首次请求失败
      throw new Error('后端暂不可用'); // 抛出异常
    }); // 调用结束
    assert.equal(reqFailRes.status, 'request-error'); // 明确识别为请求失败
    assert.equal(storageRetry.getItem(MIGRATED_FLAG_KEY), null); // 失败不打完成标记
    assert.ok(storageRetry.getItem(LEGACY_DOCS_KEY)); // 原数据完整保留

    const migrateToBackend = async (docs: DocItem[]): Promise<DocItem[]> => { // 真实调用后端批量导入接口
      const res = await backend.requestJson<{ importedCount: number; docs: DocItem[] }>('/api/docs/import-batch', {
        method: 'POST', // POST
        body: JSON.stringify({ docs }), // 发送旧文档
      }); // 请求结束
      assert.equal(res.status, 200); // 校验成功
      return res.body.docs; // 返回最新列表
    }; // 导入函数结束

    const successRes = await runLegacyMigration(storageRetry, migrateToBackend); // 重试迁移成功
    assert.equal(successRes.status, 'success'); // 迁移成功
    assert.equal(storageRetry.getItem(MIGRATED_FLAG_KEY), 'true'); // 成功后打标

    const duplicateImport = await backend.requestJson<{ importedCount: number; docs: DocItem[] }>('/api/docs/import-batch', {
      method: 'POST', // 同一批数据再次直接调用后端导入验证幂等去重
      body: JSON.stringify({ docs: legacyPayload }), // 相同批次
    }); // 重复导入结束
    assert.equal(duplicateImport.body.importedCount, 0); // 重复导入新增数为 0

    await backend.restart(); // 重启后端核对文档数无重复
    const allDocs = (await backend.requestJson<{ docs: DocItem[] }>('/api/docs')).body.docs; // 读取全部
    const matched = allDocs.filter((d) => d.id === 'legacy_doc_001'); // 按 ID 过滤
    assert.equal(matched.length, 1); // 仅存在唯一一篇文档
  } finally { // 清理资源
    await backend.stop(); // 停止
    backend.cleanup(); // 删除目录
  } // finally 结束
}); // 用例 5 结束

test('Q02/S06: 输入后立即删除文档或父目录，延迟旧请求完成后不复活也不污染其他文档状态', async () => { // 用例 6：S06
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-q02-s06-')); // 临时目录
  const port = await allocateFreePort(); // 端口
  const backend = new TestBackendController(dataDir, port); // 控制器
  await backend.start(); // 启动

  try { // 执行测试
    const folder = (await backend.requestJson<{ doc: DocItem }>('/api/docs', {
      method: 'POST', // 创建父文件夹
      body: JSON.stringify({ title: '待删目录', isFolder: true }), // 文件夹参数
    })).body.doc; // 获取文件夹
    const childDoc = (await backend.requestJson<{ doc: DocItem }>('/api/docs', {
      method: 'POST', // 在文件夹下创建子文档
      body: JSON.stringify({ title: '子文档', parentId: folder.id, content: '<p>初始</p>' }), // 子文档参数
    })).body.doc; // 获取子文档
    const otherDoc = (await backend.requestJson<{ doc: DocItem }>('/api/docs', {
      method: 'POST', // 创建无关文档
      body: JSON.stringify({ title: '保留文档', content: '<p>保留</p>' }), // 保留文档参数
    })).body.doc; // 获取保留文档

    const manager = new DocumentSaveManager({ // 创建管理器
      debounceMs: 20, // 短防抖
      persist: async (id, patch, options) => { // 人为延迟子文档保存请求模拟在途竞争
        if (id === childDoc.id) await new Promise((r) => setTimeout(r, 150)); // 延迟 150ms
        return putDocToBackend(backend, id, patch, options); // 提交后端
      }, // persist 结束
    }); // 管理器结束

    manager.enqueue(childDoc.id, { content: '<p>删除前最后一刻输入</p>' }); // 输入内容
    const inFlightSave = manager.flush(childDoc.id); // 进入在途保存
    await new Promise((r) => setTimeout(r, 20)); // 确保请求已发出

    manager.markDeleted([folder.id, childDoc.id]); // 删除父目录前先通知保存管理器标记子树已删
    const delRes = await backend.requestJson<{ ok: boolean; deletedIds: string[] }>(
      `/api/docs/${encodeURIComponent(folder.id)}`, // 删除父文件夹
      { method: 'DELETE' }, // DELETE 方法
    ); // 删除结束
    assert.equal(delRes.status, 200); // 删除成功

    await inFlightSave; // 等待旧的延迟保存请求结束

    assert.equal(manager.getAllSnapshots()[childDoc.id], undefined); // 已删文档不残留错误状态
    assert.equal(manager.getSnapshot(otherDoc.id).status, 'saved'); // 其他文档状态不受影响

    await backend.restart(); // 重启后端验证已删文档未复活
    const docs = (await backend.requestJson<{ docs: DocItem[] }>('/api/docs')).body.docs; // 读取全部
    assert.equal(docs.some((d) => d.id === childDoc.id), false); // 子文档不存在
    assert.equal(docs.some((d) => d.id === folder.id), false); // 父目录不存在
    assert.equal(docs.some((d) => d.id === otherDoc.id), true); // 保留文档正常存在
    manager.dispose(); // 清理
  } finally { // 清理资源
    await backend.stop(); // 停止
    backend.cleanup(); // 删除目录
  } // finally 结束
}); // 用例 6 结束

test('Q02/S08: 多窗口先后修改同一文档触发 409 冲突并阻止静默覆盖，确认覆盖后落盘', async () => { // 用例 7：S08
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-q02-s08-')); // 临时目录
  const port = await allocateFreePort(); // 端口
  const backend = new TestBackendController(dataDir, port); // 控制器
  await backend.start(); // 启动

  try { // 执行测试
    const initial = (await backend.requestJson<{ doc: DocItem }>('/api/docs', {
      method: 'POST', // 新建共享文档
      body: JSON.stringify({ title: '多窗口文档', content: '<p>初始版本</p>' }), // 初始内容
    })).body.doc; // 获取初始文档

    const tab1Version = initial.updatedAt; // 窗口 1 持有的基线版本号
    const tab2Version = initial.updatedAt; // 窗口 2 持有的相同基线版本号

    const tab1Saved = await putDocToBackend(backend, initial.id, { content: '<p>窗口1先提交的内容</p>' }, {
      expectedUpdatedAt: tab1Version, // 窗口 1 提交成功
    }); // 窗口 1 保存结束
    assert.ok(tab1Saved.updatedAt > tab1Version); // 版本号严格递增

    const tab2Manager = new DocumentSaveManager({ // 模拟窗口 2 保存管理器
      debounceMs: 20, // 短防抖
      persist: (id, patch, options) => putDocToBackend(backend, id, patch, options), // 绑定提交函数
      getExpectedUpdatedAt: () => tab2Version, // 窗口 2 仍持有旧版本号
    }); // 管理器结束

    tab2Manager.enqueue(initial.id, { content: '<p>窗口2后提交的内容</p>' }); // 窗口 2 编辑
    await tab2Manager.flush(initial.id); // 触发保存（预期收到 409 冲突）

    const conflictSnap = tab2Manager.getSnapshot(initial.id); // 读取窗口 2 状态
    assert.equal(conflictSnap.status, 'error'); // 暂停保存
    assert.equal(conflictSnap.isConflict, true); // 准确标记多窗口冲突
    assert.equal(conflictSnap.serverDoc?.content, '<p>窗口1先提交的内容</p>'); // 返回服务端最新版本供查看对比

    const beforeForceDocs = (await backend.requestJson<{ docs: DocItem[] }>('/api/docs')).body.docs; // 确认此时服务端未被静默覆盖
    assert.equal(beforeForceDocs.find((d) => d.id === initial.id)?.content, '<p>窗口1先提交的内容</p>'); // 仍为窗口 1 内容

    await tab2Manager.retry(initial.id, { force: true }); // 窗口 2 明确确认强制覆盖
    assert.equal(tab2Manager.getSnapshot(initial.id).status, 'saved'); // 覆盖成功

    await backend.restart(); // 重启核验最终落盘结果
    const afterForceDocs = (await backend.requestJson<{ docs: DocItem[] }>('/api/docs')).body.docs; // 读取全部
    assert.equal(afterForceDocs.find((d) => d.id === initial.id)?.content, '<p>窗口2后提交的内容</p>'); // 确认强制覆盖已持久落盘
    tab2Manager.dispose(); // 清理
  } finally { // 清理资源
    await backend.stop(); // 停止
    backend.cleanup(); // 删除目录
  } // finally 结束
}); // 用例 7 结束

/** 无参回归测试，在隔离服务验证错误批次原子拒绝和合法乱序导入，返回测试 Promise，断言失败时抛错并清理目录。 */
test('Q05: 拒绝非法导入整批且保留原文档，支持子项先于父目录', async () => { // 注册真实 API 回归用例。
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-q05-')); // 每次使用独立数据库及上传目录。
  const backend = new TestBackendController(dataDir, await allocateFreePort()); // 使用空闲端口隔离测试服务。
  try { // 测试失败也要停止服务并回收临时目录。
    await backend.start(); // 等待独立服务就绪。
    const before = await backend.requestJson('/api/docs'); // 记录原有文档与正文，检查拒绝时无修改。
    const doc = { // 作为合法首项，检测错误批次是否只写入了前半部分。
      id: 'q05-doc', // 测试文档固定 ID。
      title: '迁移测试', // 文档标题。
      icon: '📄', // 文档图标。
      content: '<p>保留正文</p>', // 用于验证完整导入的正文。
      pinned: false, // 不置顶。
      isFolder: false, // 普通文档不能作为父目录。
      parentId: null, // 默认放在根目录。
      createdAt: 1000, // 创建时间，单位毫秒。
      updatedAt: 2000, // 最后更新时间，单位毫秒。
    };
    /** 提交 docs 数组，返回状态码和解析后的导入结果，网络或 JSON 异常向测试抛出。 */
    const submit = (docs: unknown[]) => backend.requestJson<{ importedCount: number; docs: DocItem[] }>('/api/docs/import-batch', { // 复用真实迁移路由。
      method: 'POST', // 以批量写入方式提交。
      body: JSON.stringify({ docs }), // docs 可包含恶意或残缺数据。
    });
    const folder = { ...doc, id: 'q05-folder', isFolder: true, content: '' }; // 构造独立父目录，正文为空。
    for (const invalid of [ // invalid 逐次作为第二项触发字段或关系校验失败。
      null, doc, // 空节点和重复主键。
      { ...folder, content: {} }, // 正文类型错误。
      { ...folder, pinned: 'false' }, // 非布尔置顶值。
      { ...folder, createdAt: -1 }, // 非法时间戳。
      { ...folder, parentId: 'missing' }, // 父目录不存在。
      { ...folder, parentId: doc.id }, // 父项为普通文档。
      { ...folder, parentId: folder.id }, // 自引用。
    ]) {
      const rejected = await submit([doc, invalid]); // 首项合法但整批必须拒绝。
      assert.equal(rejected.status, 400); // 请求错误不能导致服务内部异常。
    }
    const child = { ...doc, parentId: folder.id }; // 先提交子节点，再提交其父目录。
    const cycle = await submit([{ ...child, isFolder: true }, { ...folder, parentId: child.id }]); // 两个目录互为祖先。
    assert.equal(cycle.status, 400); // 拒绝多级循环。
    assert.deepEqual(await backend.requestJson('/api/docs'), before); // 全部错误请求后目录和正文保持原样。
    const accepted = await submit([child, folder]); // 合法乱序请求应完整写入。
    assert.equal(accepted.body.importedCount, 2); // 父子节点均已写入。
    const repeated = await submit([child, folder]); // 重发相同批次验证幂等。
    assert.equal(repeated.body.importedCount, 0); // 重试不会重复创建节点。
  } finally { // 无论断言是否通过都清理隔离资源。
    await backend.stop(); // 等待测试服务退出。
    backend.cleanup(); // 移除本次测试的临时目录。
  }
});
