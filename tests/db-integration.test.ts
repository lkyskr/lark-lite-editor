import { scanUnusedImages, cleanupImages } from '../server/services/storage/imageCleanup'; // 验证清理前二次核对。
import { importFile, FileImportError } from '../server/services/documents/importFile'; // 验证导入重试与重名保护，不使用真实资料库。
import { listBacklinks } from '../server/repositories/documents/backlinks'; // 验证真实引用、纯文本摘要、来源变化及稳定分页。
import { historyDetail, historyPage } from '../server/repositories/documents/history'; // 校验分页面与按需正文。
import assert from 'node:assert/strict'; // 引入严格断言模块
import fs from 'node:fs'; // 引入文件系统模块
import os from 'node:os'; // 引入系统临时目录模块
import path from 'node:path'; // 引入路径处理模块
import { DatabaseSync } from 'node:sqlite'; // 引入原生 SQLite 驱动用于构造旧库与校验
import test from 'node:test'; // 引入 Node.js 原生测试框架
import express from 'express'; // 为新增导入路由创建独立临时 HTTP 服务。
import { once } from 'node:events'; // 等待监听就绪后发送请求。
import { documentsRouter } from '../server/routes/documents/documents'; // 复用实际路由检查状态码和契约。
import { listDocumentTags, setDocumentTag } from '../server/repositories/documents/documentTags'; // 核对标签与文档的独立生命周期。
import { applyDocumentBatch, DocumentBatchError } from '../server/repositories/documents/documentBatch'; // 检查批量操作的事务边界。
import {
  checkDatabaseIntegrity, // 数据库完整性检查
  closeDatabase, // 关闭连接
  createDocument, // 新建节点
  createManualVersion, // 手动命名版本（M03）
  deleteDocument, // 级联删除节点
  getDb, // 获取底层连接检查 PRAGMA
  getDocumentById, // 单篇按需加载正文（M05）
  getTrashSubtreeImpact, // 统计彻底删除影响范围（M02）
  importDocumentsBatch, // 批量导入
  initDatabase, // 初始化数据库
  listDocumentMetas, // 目录元数据列表（M05）
  listDocuments, // 查询列表
  listDocumentVersions, // 查询历史版本列表（M03）
  listTrashDocuments, // 查询回收站（M01）
  purgeFromTrash, // 彻底永久删除（M02）
  reorderDocument, // 同级手动排序与跨目录精确插入（M06）
  restoreDocumentVersion, // 还原历史版本（M03）
  restoreFromTrash, // 从回收站恢复（M01）
  searchDocuments, // 全文搜索（M04）
  updateDocument, // 更新节点
} from '../server/db'; // 导入待测数据访问层
import { buildVersionDiff } from '../src/features/documents/history/versionDiff'; // 导入版本差异对比工具（M03）
import { buildDocRefHref, extractHeadingsFromHtml, parseDocRefHref, resolveDocRefTarget } from '../src/features/documents/docRef'; // 导入内部文档与标题引用工具（M09）
import { recordRecentDocVisit, removeRecentDocVisits, resolveRecentDocs } from '../src/features/documents/recentDocs'; // 导入最近访问工具（M08）
import {
  createConsistentBackup, // WAL 一致性完整备份（B02）
  createScheduledBackup, // 定时快照轮换与故障保护（B04）。
  inspectBackup, // 恢复前校验（B03）
  restoreFromBackup, // 安全恢复（B03）
} from '../server/services/storage/backup'; // 导入备份与恢复模块

/** K01：引用使用稳定 ID，来源修改和删除后无索引残留；正文不通过列表传输。 */
test('K01: 反向链接精确解析、上下文、来源增删、分页及 HTTP 错误边界', async () => {
  const temporary = createTempDbPath('lark-backlinks-'); // 与真实资料库和其他回归隔离。
  const app = express();
  app.use(documentsRouter); // 列表接口只读，不需要请求体解析器。
  const server = app.listen(0, '127.0.0.1'); // 使用独立空闲端口。
  try {
    await initDatabase(temporary.dbPath);
    await once(server, 'listening');
    const target = createDocument({ id: 'target-引用&1', title: '被引用文档' }); // 特殊字符用于核对 URL 和 HTML 实体解码。
    const folder = createDocument({ isFolder: true, title: '移动目标' });
    const href = `lark-doc://${encodeURIComponent(target.id)}`; // 与 M09 输出相同的稳定 ID 链接。
    const source = createDocument({ title: '来源', content: `<p>前文<a href="${href}"><strong>引用标签</strong></a>后文</p>`
      + '<p><a href="lark-doc://target-引用&amp;1#小节">章节</a></p>' }); // 同一来源的文档和章节引用合并展示。
    createDocument({ content: `<p>${href}</p><a data-href="${href}">不是链接</a>`
      + `<a href="${href}-other">前缀不同</a><a href="lark-doc://%ZZ">编码损坏</a>`
      + `<pre>&lt;a href="${href}"&gt;转义代码&lt;/a&gt;</pre>` }); // 不能把纯文字或转义代码当成引用。
    updateDocument(target.id, { content: `<p><a href="${href}">自身</a></p>` }); // 当前文档的自引用不属于其他来源。
    let page = listBacklinks(target.id)!;
    assert.equal(page.items.length, 1);
    assert.equal(page.items[0]?.referenceCount, 2);
    assert.match(page.items[0]!.contexts[0]!, /前文.*引用标签.*后文/);
    assert.ok(!JSON.stringify(page).includes('<strong>') && !('content' in page.items[0]!)); // 返回纯文本而非来源正文。
    updateDocument(source.id, { content: Array.from({ length: 5 }, () => `<p><a href="${href}">重复引用</a></p>`).join('') }); // 多次引用只保留有限摘要。
    assert.equal(listBacklinks(target.id)?.items[0]?.referenceCount, 5);
    assert.equal(listBacklinks(target.id)?.items[0]?.contexts.length, 3);
    updateDocument(source.id, { title: '重命名来源', parentId: folder.id });
    assert.equal(listBacklinks(target.id)?.items[0]?.title, '重命名来源'); // 移动和重命名不使引用失效。
    updateDocument(source.id, { content: '<p>已取消引用</p>' });
    assert.equal(listBacklinks(target.id)?.items.length, 0);
    updateDocument(source.id, { content: `<p><a href="${href}">再次引用</a></p>` });
    deleteDocument(source.id);
    assert.equal(listBacklinks(target.id)?.items.length, 0); // 软删除立即排除，不扫描历史版本。
    restoreFromTrash(source.id, null);
    assert.equal(listBacklinks(target.id)?.items.length, 1);
    deleteDocument(source.id);
    purgeFromTrash(source.id); // 彻底删除后不能有残留来源。
    for (let index = 0; index < 25; index++) {
      createDocument({ id: `backlink-source-${index}`, content: `<p><a href="${href}">第 ${index} 处</a></p>` });
    }
    page = listBacklinks(target.id)!;
    const secondPage = listBacklinks(target.id, 20)!; // 对同一静态数据集读取后续来源。
    assert.equal(page.items.length, 20);
    assert.equal(page.hasMore, true);
    assert.equal(secondPage.items.length, 5);
    assert.equal(secondPage.hasMore, false);
    assert.equal(new Set([...page.items, ...secondPage.items].map((item) => item.id)).size, 25);
    const address = server.address(); // 查询本测试的实际监听端口。
    assert.ok(address && typeof address !== 'string');
    const url = `http://127.0.0.1:${address.port}/api/docs/${encodeURIComponent(target.id)}/backlinks`;
    assert.equal((await fetch(url)).status, 200);
    assert.equal((await fetch(`${url}?offset=-1`)).status, 400);
    deleteDocument(target.id); // 目标删除后既有弹窗刷新应明确报告 404。
    assert.equal((await fetch(url)).status, 404);
    closeDatabase();
    await initDatabase(temporary.dbPath);
    restoreFromTrash(target.id, null);
    assert.equal(listBacklinks(target.id)?.items.length, 20); // 重开后直接从已保存正文重新解析。
  } finally {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    temporary.cleanup(); // 关闭连接并删除本次临时库。
  }
});

/** K15：真实 HTTP、数据库和快照共用隔离目录，验证响应丢失后的固定 ID 重试。 */
test('K15: 导入目录校验、重名、幂等重试、快照失败回滚及重启读取', async () => {
  const temporary = createTempDbPath('lark-file-import-'); // 独占资料库，失败后也清理。
  const app = express(); // 临时服务不加载备份调度或真实上传路径。
  app.use(express.json({ limit: '25mb' }));
  app.use(documentsRouter);
  const server = app.listen(0, '127.0.0.1'); // 系统分配空闲端口，避免占用用户开发服务。
  try {
    await initDatabase(temporary.dbPath);
    await once(server, 'listening'); // 只有端口就绪后才发请求。
    const address = server.address(); // 获取本测试的实际端口。
    assert.ok(address && typeof address !== 'string');
    const baseUrl = `http://127.0.0.1:${address.port}/api/docs/import-file`; // 固定为新导入接口。
    const folder = createDocument({ isFolder: true, title: '导入目标' });
    const original = createDocument({ title: '相同标题', parentId: folder.id, content: '<p>原文</p>' }); // 已有文档绝不覆盖。
    const payload = { id: 'import_11111111-1111-4111-8111-111111111111', title: '相同标题',
      content: '<p>导入正文</p>', parentId: folder.id }; // 固定请求 ID 模拟同一文件的多次提交。
    const response = await fetch(baseUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    assert.equal(response.status, 201);
    const created = (await response.json() as { doc: { title: string } }).doc; // 响应保留原文档结构。
    assert.equal(created.title, '相同标题（2）');
    const repeat = importFile({ ...payload, content: '<p>不应覆盖</p>' }); // 假定第一次响应未到客户端，重试相同 ID。
    assert.equal(repeat.content, payload.content);
    assert.equal(listDocumentMetas().filter((item) => item.id === payload.id).length, 1);
    assert.equal(getDocumentById(original.id)?.content, '<p>原文</p>');
    assert.equal(listDocumentVersions(payload.id).length, 1); // 幂等重试不新增历史版本。
    const nextPayload = { ...payload, id: 'import_22222222-2222-4222-8222-222222222222' }; // 另一个文件同标题递增。
    assert.equal(importFile(nextPayload).title, '相同标题（3）');
    for (const parentId of ['missing', original.id]) { // 缺失目录和普通文档都必须拒绝。
      const invalid = await fetch(baseUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, id: 'import_33333333-3333-4333-8333-333333333333', parentId }) });
      assert.equal(invalid.status, 400);
    }
    const failedId = 'import_44444444-4444-4444-8444-444444444444'; // 用于模拟文档插入后历史写入失败。
    getDb().exec("CREATE TRIGGER fail_file_history BEFORE INSERT ON document_versions BEGIN SELECT RAISE(ABORT, 'test'); END;");
    assert.throws(() => importFile({ ...payload, id: failedId }));
    assert.equal(getDocumentById(failedId), null); // 文档和快照一起回滚，不留下半成功节点。
    getDb().exec('DROP TRIGGER fail_file_history');
    assert.equal(importFile({ ...payload, id: failedId }).content, payload.content); // 故障解除后可用同一 ID 重试。
    assert.throws(() => importFile({ ...payload, id: 'invalid' }), FileImportError); // 禁止任意 ID 占用现有节点。
    assert.throws(() => importFile({ ...payload, content: 'x'.repeat(20 * 1024 * 1024 + 1) }),
      (error: unknown) => error instanceof FileImportError && error.status === 413); // 服务端独立限制转换后体积。
    deleteDocument(folder.id); // 目录在确认后被其他窗口移入回收站。
    assert.throws(() => importFile(payload), (error: unknown) => error instanceof FileImportError && error.status === 409); // 已删除导入记录重试不能静默复活。
    assert.throws(() => importFile({ ...payload, id: 'import_55555555-5555-4555-8555-555555555555' }), FileImportError);
    const rootPayload = { ...payload, id: 'import_66666666-6666-4666-8666-666666666666', parentId: null }; // 用户改选根目录后创建。
    importFile(rootPayload);
    closeDatabase();
    await initDatabase(temporary.dbPath); // 关闭和重开后核对正文及真实位置。
    assert.equal(getDocumentById(rootPayload.id)?.content, rootPayload.content);
    assert.equal(getDocumentById(rootPayload.id)?.parentId, null);
    assert.equal(listDocumentVersions(rootPayload.id).length, 1);
  } finally {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose())); // 请求完成后关闭本测试服务。
    temporary.cleanup(); // 先关闭数据库，再移除隔离目录。
  }
});

/**
 * 创建独立临时数据库文件路径并在结束时自动清理
 */
function createTempDbPath(prefix: string): { dir: string; dbPath: string; cleanup: () => void } { // 定义临时路径工厂函数
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); // 创建临时目录
  const dbPath = path.join(dir, 'lark_lite.db'); // 拼接临时数据库路径
  return { // 返回路径与清理函数
    dir, // 临时目录
    dbPath, // 临时库路径
    cleanup: () => { // 清理回调
      closeDatabase(); // 先确保关闭连接释放文件锁
      fs.rmSync(dir, { recursive: true, force: true }); // 递归删除临时目录
    }, // 清理结束
  }; // 返回结束
} // 工厂函数结束

/** 在临时库中阻断历史插入，返回重开后核对文档、版本基线和事务释放情况的异步任务。 */
test('A02: 快照写入失败时新建和更新均回滚，重启后可用原版本继续保存', async () => {
  const temporary = createTempDbPath('lark-atomic-history-'); // 隔离数据库与临时触发器。
  try {
    await initDatabase(temporary.dbPath); // 打开本用例独占的数据库文件。
    const original = createDocument({ title: '原始标题', content: '<p>原文</p>' }); // 保存成功的对照记录。
    const versions = listDocumentVersions(original.id); // 记录失败前的完整快照，便于重启后逐字段对比。
    // 仅本连接拒绝插入版本，让主表写入成功后的第二步失败，关闭连接时触发器自动释放。
    getDb().exec(`
      CREATE TEMP TRIGGER reject_history BEFORE INSERT ON document_versions
      BEGIN SELECT RAISE(ABORT, 'history unavailable'); END;
    `);
    // 创建基线失败时，固定 ID 的新文档也必须撤销。
    assert.throws(() => createDocument({ id: 'failed-create' }), /history unavailable/);
    // 改标题强制走新快照分支，避免小幅正文变化触发合并。
    assert.throws(() => updateDocument(original.id, { title: '修改标题', content: '<p>修改</p>' }), /history unavailable/);
    assert.equal(getDocumentById('failed-create'), null); // 在连接关闭前就应完成回滚。
    assert.deepEqual(getDocumentById(original.id), original); // 验证正文、标题和更新时间均未变化。
    closeDatabase(); // 丢弃当前连接，避免读取同一事务内的临时状态。
    await initDatabase(temporary.dbPath); // 使用相同文件模拟服务重启。
    assert.equal(getDocumentById('failed-create'), null); // 确认没有半完成的新增记录。
    assert.deepEqual(listDocumentVersions(original.id), versions); // 失败操作不污染版本时间轴。
    const saved = updateDocument(original.id, { title: '重试成功' }, { expectedUpdatedAt: original.updatedAt }); // 沿用原乐观锁版本。
    assert.equal(saved?.title, '重试成功'); // 验证重开后仍能正常提交。
  } finally {
    temporary.cleanup(); // 即使断言失败也先关闭连接再移除临时目录。
  }
});

test('Q04/D02/D06: 空库初始化、WAL/FULL/5s 参数验证、重开不重复写入与损坏文件不覆盖保护', async () => { // 用例 1
  const ctx = createTempDbPath('lark-q04-d02-'); // 创建隔离目录
  try { // 执行测试
    await initDatabase(ctx.dbPath); // 空目录建库
    assert.equal(checkDatabaseIntegrity(), 'ok'); // 完整性返回 ok

    const db = getDb(); // 读取连接检查 PRAGMA 配置（D06）
    const journalRow = db.prepare('PRAGMA journal_mode').get() as Record<string, unknown>; // 查询日志模式
    const syncRow = db.prepare('PRAGMA synchronous').get() as Record<string, unknown>; // 查询同步级别
    const timeoutRow = db.prepare('PRAGMA busy_timeout').get() as Record<string, unknown>; // 查询锁等待超时
    assert.equal(String(Object.values(journalRow)[0]).toLowerCase(), 'wal'); // 确认启用 WAL
    assert.equal(Number(Object.values(syncRow)[0]), 2); // 确认 synchronous = FULL (2)
    assert.equal(Number(Object.values(timeoutRow)[0]), 5000); // 确认 5000ms 锁等待

    const firstDocs = listDocuments(); // 首次初始化后读取列表
    assert.equal(firstDocs.length, 1); // 自动写入 1 篇欢迎文档

    closeDatabase(); // 正常关闭连接
    await initDatabase(ctx.dbPath); // 再次重开已有库
    assert.equal(listDocuments().length, 1); // 不重复插入欢迎文档（D03）
    assert.equal(checkDatabaseIntegrity(), 'ok'); // 重开后完整性仍为 ok
    closeDatabase(); // 关闭连接

    // 验证损坏文件启动失败时不覆盖原文件（D02）
    const corruptPath = path.join(ctx.dir, 'corrupt.db'); // 构造损坏文件路径
    const rawGarbage = Buffer.from('not-a-valid-sqlite-database-file'); // 无效字节流
    fs.writeFileSync(corruptPath, rawGarbage); // 写入损坏文件
    await assert.rejects(() => initDatabase(corruptPath)); // 启动必须抛错
    assert.deepEqual(fs.readFileSync(corruptPath), rawGarbage); // 原损坏文件未被覆写
  } finally { // 清理临时目录
    ctx.cleanup(); // 释放并删除
  } // finally 结束
}); // 用例 1 结束

test('Q04/D03: 兼容缺失目录字段的旧版数据库，自动事务升级且全部字段零丢失', async () => { // 用例 2
  const ctx = createTempDbPath('lark-q04-d03-'); // 创建隔离目录
  try { // 执行旧库升级测试
    const legacyRaw = new DatabaseSync(ctx.dbPath); // 直接构造缺少 is_folder 与 parent_id 的旧表
    legacyRaw.exec(`
      CREATE TABLE documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        icon TEXT NOT NULL,
        content TEXT NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `); // 建旧表结束
    legacyRaw.prepare(
      'INSERT INTO documents (id, title, icon, content, pinned, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run('old_1', '旧版文档一', '📌', '<p>旧版正文内容</p>', 1, 10001, 20002); // 插入旧记录
    legacyRaw.close(); // 关闭旧连接

    await initDatabase(ctx.dbPath); // 使用新驱动打开并自动升级表结构
    const docs = listDocuments(); // 读取升级后的全部记录
    assert.equal(docs.length, 1); // 不重复插入欢迎文档
    assert.equal(docs[0].id, 'old_1'); // 核对 ID
    assert.equal(docs[0].title, '旧版文档一'); // 核对标题
    assert.equal(docs[0].icon, '📌'); // 核对图标
    assert.equal(docs[0].content, '<p>旧版正文内容</p>'); // 核对正文
    assert.equal(docs[0].pinned, true); // 核对置顶标志
    assert.equal(docs[0].isFolder, false); // 自动补齐文件夹标志默认 false
    assert.equal(docs[0].parentId, null); // 自动补齐父节点默认 null
    assert.equal(docs[0].createdAt, 10001); // 核对创建时间
    assert.equal(docs[0].updatedAt, 20002); // 核对更新时间
    assert.equal(checkDatabaseIntegrity(), 'ok'); // 核对完整性
  } finally { // 清理资源
    ctx.cleanup(); // 清理
  } // finally 结束
}); // 用例 2 结束

test('Q04/D04: 目录循环移动拦截与节点增改移删重启一致性验证', async () => { // 用例 3
  const ctx = createTempDbPath('lark-q04-d04-'); // 隔离目录
  try { // 执行测试
    await initDatabase(ctx.dbPath); // 初始化
    const rootFolder = createDocument({ title: '一级目录', isFolder: true, parentId: null }); // 创建一级目录
    const subFolder = createDocument({ title: '二级目录', isFolder: true, parentId: rootFolder.id }); // 创建二级目录
    const doc = createDocument({ title: '子文档', isFolder: false, parentId: subFolder.id, content: '<p>内容</p>' }); // 创建子文档

    assert.throws(() => updateDocument(rootFolder.id, { parentId: rootFolder.id }), /不能将文件夹移动到自身或其子文件夹下/); // 禁止移入自身
    assert.throws(() => updateDocument(rootFolder.id, { parentId: subFolder.id }), /不能将文件夹移动到自身或其子文件夹下/); // 禁止移入子孙

    assert.throws(() => createDocument({ parentId: doc.id }), /文件夹/); // 普通文档不能挂子项。
    assert.throws(() => updateDocument(doc.id, { parentId: 'missing' }), /不存在/); // 拒绝孤立节点。
    const moved = updateDocument(doc.id, { parentId: rootFolder.id, pinned: true, title: '已移动文档' }); // 合法移动并置顶
    assert.equal(moved?.parentId, rootFolder.id); // 核对新父目录
    assert.equal(moved?.pinned, true); // 核对置顶

    closeDatabase(); // 模拟重启
    await initDatabase(ctx.dbPath); // 重开验证
    const reloaded = listDocuments().find((d) => d.id === doc.id); // 读取重开后记录
    assert.equal(reloaded?.title, '已移动文档'); // 标题一致
    assert.equal(reloaded?.parentId, rootFolder.id); // 父目录一致
    assert.equal(reloaded?.pinned, true); // 置顶状态一致
  } finally { // 清理
    ctx.cleanup(); // 清理
  } // finally 结束
}); // 用例 3 结束

test('Q04/D05: 递归删除与批量导入在原子事务内中途失败整体回滚，重复 ID 跳过计数准确', async () => { // 用例 4
  const ctx = createTempDbPath('lark-q04-d05-'); // 隔离目录
  try { // 执行事务回滚测试
    await initDatabase(ctx.dbPath); // 初始化
    const folder = createDocument({ title: '事务目录', isFolder: true }); // 创建父目录
    const childA = createDocument({ title: '子节点A', parentId: folder.id }); // 子节点 A
    const childB = createDocument({ title: '子节点B', parentId: folder.id }); // 子节点 B

    assert.throws(() => { // 模拟递归删除第 2 个节点时抛出磁盘异常
      deleteDocument(folder.id, (_targetId, index) => { // 注入失败钩子
        if (index === 1) throw new Error('模拟递归删除中途失败'); // 触发异常
      }); // 调用结束
    }, /模拟递归删除中途失败/); // 断言抛错

    const afterRollbackDelete = listDocuments(); // 校验事务回滚后全部节点完整存在
    assert.ok(afterRollbackDelete.some((d) => d.id === folder.id)); // 父目录仍在
    assert.ok(afterRollbackDelete.some((d) => d.id === childA.id)); // 子节点 A 仍在
    assert.ok(afterRollbackDelete.some((d) => d.id === childB.id)); // 子节点 B 仍在

    const batch = [ // 构造批量导入样本
      { id: 'tx_imp_1', title: '导入1', icon: '📄', content: '<p>1</p>', pinned: false, isFolder: false, parentId: null, createdAt: 1, updatedAt: 1 },
      { id: 'tx_imp_2', title: '导入2', icon: '📄', content: '<p>2</p>', pinned: false, isFolder: false, parentId: null, createdAt: 2, updatedAt: 2 },
    ]; // 样本结束

    assert.throws(() => { // 模拟批量导入第 2 条失败
      importDocumentsBatch(batch, (_item, index) => { // 注入失败钩子
        if (index === 1) throw new Error('模拟批量导入中途失败'); // 触发异常
      }); // 调用结束
    }, /模拟批量导入中途失败/); // 断言抛错

    assert.equal(listDocuments().some((d) => d.id === 'tx_imp_1'), false); // 第 1 条也被整体回滚，未产生脏写入

    const insertedFirst = importDocumentsBatch(batch); // 正常执行首次导入
    assert.equal(insertedFirst, 2); // 实际新增 2 条

    const insertedMixed = importDocumentsBatch([ // 混合 2 条重复 ID 与 1 条新 ID
      ...batch, // 重复项
      { id: 'tx_imp_3', title: '导入3', icon: '📄', content: '<p>3</p>', pinned: false, isFolder: false, parentId: null, createdAt: 3, updatedAt: 3 },
    ]); // 二次导入结束
    assert.equal(insertedMixed, 1); // 重复 ID 自动跳过，精确返回实际新增数 1
    assert.equal(checkDatabaseIntegrity(), 'ok'); // 完整性检查通过
  } finally { // 清理
    ctx.cleanup(); // 清理
  } // finally 结束
}); // 用例 4 结束

test('Q04/B02/B03: WAL 运行中一键热备份、恢复前校验、损坏备份拒绝覆盖与安全恢复', async () => { // 用例 5：B02 与 B03
  const ctx = createTempDbPath('lark-q04-b02-'); // 隔离数据库临时目录
  const backupRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-q04-backups-')); // 独立备份根目录

  try { // 执行备份与恢复全流程验证
    await initDatabase(ctx.dbPath); // 在隔离目录建库
    const doc = createDocument({ // 写入包含图片引用的测试文档
      title: '备份前文档', // 标题
      content: '<p>正文与图片 <img src="/uploads/demo.png" /></p>', // 引用图片
    }); // 写入结束
    const uploadsDir = path.join(ctx.dir, 'uploads'); // 隔离图片目录
    fs.writeFileSync(path.join(uploadsDir, 'demo.png'), Buffer.from('fake-png-bytes')); // 写入图片文件

    const manifest = createConsistentBackup({ prefix: 'test', customRoot: backupRoot }); // B02：WAL 运行中热备份
    assert.equal(manifest.integrityCheck, 'ok'); // 快照完整性 ok
    assert.equal(manifest.documentCount, 2); // 欢迎文档 + 测试文档
    assert.equal(manifest.uploadFileCount, 1); // 图片已复制
    assert.deepEqual(manifest.missingUploads, []); // 引用图片零缺失

    // 修改当前库并制造一个损坏备份，验证 B03 损坏备份绝不覆盖现有数据
    updateDocument(doc.id, { title: '备份后的新标题' }); // 更新当前库
    const brokenId = 'broken-backup'; // 损坏备份目录名
    const brokenDir = path.join(backupRoot, brokenId); // 损坏目录路径
    fs.mkdirSync(brokenDir, { recursive: true }); // 创建目录
    fs.writeFileSync(path.join(brokenDir, 'lark_lite.db'), Buffer.from('corrupted-bytes')); // 写入损坏库

    const brokenCheck = inspectBackup(brokenId, backupRoot); // 校验损坏备份
    assert.equal(brokenCheck.valid, false); // 明确判为无效
    await assert.rejects(() => restoreFromBackup(brokenId, backupRoot), /拒绝恢复/); // 拒绝恢复
    assert.equal(listDocuments().find((d) => d.id === doc.id)?.title, '备份后的新标题'); // 当前数据完好未被覆盖

    // 从有效备份恢复：自动生成 pre-restore 安全备份并准确回滚数据
    const restored = await restoreFromBackup(manifest.backupId, backupRoot); // 执行安全恢复
    assert.ok(restored.safetyBackup.backupId.startsWith('pre-restore-')); // 已自动备份恢复前的当前库
    assert.equal(listDocuments().find((d) => d.id === doc.id)?.title, '备份前文档'); // 数据已准确恢复
    assert.equal(fs.existsSync(path.join(uploadsDir, 'demo.png')), true); // 图片已恢复
    assert.equal(checkDatabaseIntegrity(), 'ok'); // 恢复后完整性 ok
  } finally { // 清理全部临时目录
    ctx.cleanup(); // 关闭连接并删除数据目录
    fs.rmSync(backupRoot, { recursive: true, force: true }); // 删除备份目录
  } // finally 结束
}); // 用例 5 结束

test('Q04/M01/M02: 整棵子树移入回收站、恢复至原位置/新位置与彻底删除影响统计', async () => { // 用例 6：M01 与 M02
  const ctx = createTempDbPath('lark-q04-m01-'); // 创建隔离目录
  try { // 执行回收站全流程测试
    await initDatabase(ctx.dbPath); // 初始化
    const parentFolder = createDocument({ title: '父目录', isFolder: true }); // 创建父目录
    const subFolder = createDocument({ title: '子目录', isFolder: true, parentId: parentFolder.id }); // 创建子目录
    const childDoc = createDocument({ title: '子文档', parentId: subFolder.id, content: '<p>正文</p>' }); // 创建子文档
    const altFolder = createDocument({ title: '备用目录', isFolder: true }); // 创建备用目标目录

    const softDeleted = deleteDocument(subFolder.id); // M01：将子目录及子文档移入回收站
    assert.equal(softDeleted.length, 2); // 子目录 + 子文档共 2 项
    assert.equal(listDocuments().some((d) => d.id === subFolder.id || d.id === childDoc.id), false); // 普通列表隐藏
    assert.equal(listTrashDocuments().length, 2); // 回收站包含 2 项

    const impact = getTrashSubtreeImpact(subFolder.id); // M02：统计影响范围
    assert.equal(impact.folderCount, 1); // 1 个文件夹
    assert.equal(impact.documentCount, 1); // 1 篇文档
    assert.equal(impact.total, 2); // 共 2 项

    const restoredOrig = restoreFromTrash(subFolder.id); // M01：原父目录存在时恢复至原位置
    assert.equal(restoredOrig.usedParentId, parentFolder.id); // 恢复至原父目录
    assert.equal(listTrashDocuments().length, 0); // 回收站清空
    assert.equal(listDocuments().find((d) => d.id === subFolder.id)?.parentId, parentFolder.id); // 位置准确还原

    // 再次删除整棵父目录，然后只恢复子文档并指定新位置（模拟原父目录不存在时重选位置）
    deleteDocument(parentFolder.id); // 父目录整棵子树进入回收站
    const restoredNewLoc = restoreFromTrash(childDoc.id, altFolder.id); // 重选位置到备用目录
    assert.equal(restoredNewLoc.usedParentId, altFolder.id); // 新位置生效
    assert.equal(listDocuments().find((d) => d.id === childDoc.id)?.parentId, altFolder.id); // 确认在备用目录下

    // M02：彻底永久删除剩余回收站子树并重启核验
    const purged = purgeFromTrash(parentFolder.id); // 彻底删除父目录与子目录
    assert.equal(purged.length, 2); // 永久移除 2 个文件夹
    assert.equal(listTrashDocuments().length, 0); // 回收站已空

    closeDatabase(); // 重启数据库核验
    await initDatabase(ctx.dbPath); // 重开
    assert.equal(listTrashDocuments().length, 0); // 重启后回收站仍为空
    assert.equal(listDocuments().some((d) => d.id === childDoc.id), true); // 已恢复的子文档完好保留
  } finally { // 清理资源
    ctx.cleanup(); // 清理
  } // finally 结束
}); // 用例 6 结束

test('Q04/M04: 全文搜索支持中文短语与命中摘要，排除 HTML 标签与回收站内容', async () => { // 用例 7：M04
  const ctx = createTempDbPath('lark-q04-m04-'); // 创建隔离目录
  try { // 执行全文搜索测试
    await initDatabase(ctx.dbPath); // 初始化
    const activeDoc = createDocument({ // 创建含中文短语与复杂 HTML 标签的文档
      title: '架构设计记录', // 标题
      content: '<div data-callout="true"><p>本次重点讨论<strong>本地优先存储架构</strong>与增量同步策略。</p></div>', // 含标签正文
    }); // 创建结束
    const trashedDoc = createDocument({ // 创建稍后移入回收站的文档
      title: '废弃方案', // 标题
      content: '<p>这里也提到了本地优先存储架构，但已被移入回收站。</p>', // 正文
    }); // 创建结束
    deleteDocument(trashedDoc.id); // 移入回收站

    const phraseHits = searchDocuments('本地优先存储架构'); // 搜索中文短语
    assert.equal(phraseHits.length, 1); // 仅命中未删除文档，自动排除回收站内容
    assert.equal(phraseHits[0].id, activeDoc.id); // 命中目标正确
    assert.equal(phraseHits[0].matchedInContent, true); // 标记正文命中
    assert.ok(phraseHits[0].snippet.includes('本地优先存储架构')); // 摘要包含命中短语
    assert.equal(phraseHits[0].snippet.includes('<strong'), false); // 摘要不含 HTML 标签

    const htmlTagHits = searchDocuments('data-callout'); // 搜索 HTML 属性名不应误命中
    assert.ok(searchDocuments('本地').some((hit) => hit.id === activeDoc.id)); // 两字关键词使用短词匹配。
    updateDocument(activeDoc.id, { content: '<p>修改后的关键词</p>' }); // 触发索引更新。
    assert.equal(searchDocuments('本地优先存储架构').length, 0); // 旧正文不再命中。
    deleteDocument(activeDoc.id); // 软删除同步移除索引。
    assert.equal(searchDocuments('修改后的关键词').length, 0);
    restoreFromTrash(activeDoc.id); // 还原后重新参与搜索。
    assert.equal(searchDocuments('修改后的关键词').length, 1);
    for (let index = 0; index < 35; index += 1) createDocument({ title: '分页关键词' + index }); // 制造同时间多页结果。
    const joined = [...searchDocuments('分页关键词', 0, 30), ...searchDocuments('分页关键词', 30, 30)]; // 模拟客户端连续读取两页。
    assert.equal(new Set(joined.map((item) => item.id)).size, 35); // 稳定排序不漏项。
    assert.equal(searchDocuments('分页关键词', 0, 30, 'content').length, 0); // 标题命中不污染正文范围。
    assert.equal(htmlTagHits.length, 0); // 成功排除 HTML 标签与属性
  } finally { // 清理资源
    ctx.cleanup(); // 清理
  } // finally 结束
}); // 用例 7 结束

test('Q04/M05: 目录元数据查询不返回正文大字段，按需单篇查询与全文搜索仍可获取完整正文', async () => { // 用例 8：M05
  const ctx = createTempDbPath('lark-q04-m05-'); // 创建隔离目录
  try { // 执行按需加载测试
    await initDatabase(ctx.dbPath); // 初始化
    const created = createDocument({ // 创建带长正文的文档
      title: '长文档样本', // 标题
      content: '<p>这是一篇用于验证按需加载正文的长文档，包含独特关键词：量子计算蓝图。</p>', // 正文
    }); // 创建结束

    const metas = listDocumentMetas(); // 仅拉取目录元数据
    const metaDoc = metas.find((d) => d.id === created.id); // 查找目标
    assert.ok(metaDoc); // 存在元数据
    assert.equal(metaDoc.title, '长文档样本'); // 标题完整
    assert.equal(metaDoc.content, ''); // 元数据接口不含正文大字段

    const fullDoc = getDocumentById(created.id); // 按需拉取单篇完整正文
    assert.ok(fullDoc); // 存在
    assert.ok(fullDoc.content.includes('量子计算蓝图')); // 完整正文准确返回

    const hits = searchDocuments('量子计算蓝图'); // 全文搜索依然可直接命中服务端完整正文
    assert.equal(hits.length, 1); // 准确命中
    assert.equal(hits[0].id, created.id); // ID 匹配
  } finally { // 清理资源
    ctx.cleanup(); // 清理
  } // finally 结束
}); // 用例 8 结束

test('Q04/M03: 历史记录支持自动快照、手动命名版本、差异对比与还原前自动保留当前版本', async () => { // 用例 9：M03
  const ctx = createTempDbPath('lark-q04-m03-'); // 创建隔离目录
  try { // 执行历史版本全流程测试
    await initDatabase(ctx.dbPath); // 初始化
    const doc = createDocument({ // 创建文档自动生成初始基线快照
      title: 'java面试题', // 初始标题
      content: '<p>类加载器基础说明</p>', // 初始正文
    }); // 创建结束

    const vAfterCreate = listDocumentVersions(doc.id); // 查询初始历史
    assert.equal(vAfterCreate.length, 1); // 自动生成 1 条创建记录
    assert.equal(vAfterCreate[0].kind, 'create'); // 类型为 create

    updateDocument(doc.id, { title: '副本java面试题' }); // 修改标题生成重命名记录
    const manualVer = createManualVersion(doc.id, '初稿定稿'); // 手动另存为命名版本
    assert.equal(manualVer.kind, 'manual'); // 类型为 manual
    assert.equal(manualVer.versionName, '初稿定稿'); // 版本名一致

    updateDocument(doc.id, { content: '<p>类加载器基础说明与双亲委派机制详细分析，这里是最新大幅扩写后的正文内容，确保超过节流阈值触发独立自动快照。</p>' }); // 更新正文

    const versionsBeforeRestore = listDocumentVersions(doc.id); // 查看还原前时间轴
    assert.ok(versionsBeforeRestore.length >= 4); // 含创建、重命名、手动版本与最新正文快照

    // 验证版本差异对比算法能正确识别标题与正文增删并统计总变更数
    const diff = buildVersionDiff(
      { title: '副本java面试题', content: '<p>类加载器基础说明</p>' }, // 旧版
      { title: 'java面试题', content: '<p>类加载器基础说明与双亲委派</p>' }, // 新版
    ); // 对比结束
    assert.ok(diff.totalChanges >= 2); // 标题删除“副本” + 正文新增“与双亲委派”
    assert.ok(diff.titleSegments.some((s) => s.type === 'delete' && s.text.includes('副本'))); // 标题删除识别准确

    // 还原至最早的创建版本，验证恢复前自动保留当前最新版本快照（避免二次误操作）
    const earliestVersion = versionsBeforeRestore[versionsBeforeRestore.length - 1]; // 取最早版本
    const restoreRes = restoreDocumentVersion(doc.id, earliestVersion.id); // 执行原子还原
    assert.equal(restoreRes.doc.title, 'java面试题'); // 标题已还原
    assert.equal(restoreRes.doc.content, '<p>类加载器基础说明</p>'); // 正文已还原
    assert.equal(restoreRes.preRestoreVersion.kind, 'pre-restore'); // 恢复前自动写入保护快照
    assert.ok(restoreRes.preRestoreVersion.content.includes('双亲委派机制详细分析')); // 保护快照完整保留了还原前的最新正文

    // 重启数据库核验还原结果与保护快照均持久化落盘
    closeDatabase(); // 关闭
    await initDatabase(ctx.dbPath); // 重开
    const persistedDoc = getDocumentById(doc.id); // 读取当前文档
    assert.equal(persistedDoc?.title, 'java面试题'); // 重启后标题一致
    const persistedVersions = listDocumentVersions(doc.id); // 读取历史记录
    assert.ok(persistedVersions.some((v) => v.kind === 'pre-restore')); // 保护快照已持久化
    assert.ok(persistedVersions.some((v) => v.versionName === '初稿定稿')); // 手动命名版本已持久化
  } finally { // 清理资源
    ctx.cleanup(); // 清理
  } // finally 结束
}); // 用例 9 结束

test('Q04/M08: 最近访问按实际打开时间倒序排列、重复打开不重复记录且已删文档自动移除', () => { // 用例 10：M08
  const mem = new Map<string, string>(); // 内存键值存储模拟器
  const storage = { // 存储适配器
    getItem: (k: string) => mem.get(k) ?? null, // 读取
    setItem: (k: string, v: string) => { mem.set(k, v); }, // 写入
    removeItem: (k: string) => { mem.delete(k); }, // 删除
  }; // 适配器结束

  recordRecentDocVisit('doc_a', 1000, storage); // 首次打开 A
  recordRecentDocVisit('doc_b', 2000, storage); // 打开 B
  const afterReopenA = recordRecentDocVisit('doc_a', 3000, storage); // 再次打开 A
  assert.equal(afterReopenA.length, 2); // 重复打开不产生重复记录
  assert.equal(afterReopenA[0].docId, 'doc_a'); // 按实际打开时间 A 排最前
  assert.equal(afterReopenA[1].docId, 'doc_b'); // B 排第二

  const activeDocs = [ // 构造当前有效文档列表（假设 doc_b 已被删除）
    { id: 'doc_a', title: 'A', icon: '📄', content: '', pinned: false, isFolder: false, parentId: null, createdAt: 1, updatedAt: 1 },
  ]; // 列表结束
  const resolved = resolveRecentDocs(afterReopenA, activeDocs); // 解析有效列表
  assert.equal(resolved.length, 1); // 已删除文档 doc_b 自动过滤
  assert.equal(resolved[0].doc.id, 'doc_a'); // 仅保留有效文档 A

  const afterRemove = removeRecentDocVisits(['doc_a'], storage); // 显式删除 A
  assert.equal(afterRemove.some((item) => item.docId === 'doc_a'), false); // 已删文档 A 被自动移除
  assert.equal(afterRemove.length, 1); // 仅剩未删除的 doc_b
}); // 用例 10 结束

/** 无参执行隔离库备份轮换测试，返回测试 Promise，断言失败向上抛出，结束时清理临时目录。 */
test('B04: 新快照失败保留上次有效版本，轮换不影响手动备份', async () => { // 验证真实文件写入、缺图失败和保留边界。
  const ctx = createTempDbPath('lark-b04-'); // 本用例独占数据库和图片目录。
  const root = path.join(ctx.dir, 'snapshots'); // 使用独立备份位置。
  try { // 失败也要释放数据库连接。
    await initDatabase(ctx.dbPath); // 初始化本地 SQLite。
    const manual = createConsistentBackup({ prefix: 'manual', customRoot: root }); // 手动快照必须独立保留。
    const first = createScheduledBackup(1, root); // 建立可恢复的保底副本。
    const doc = createDocument({ content: '<p><img src="/uploads/missing.png"></p>' }); // 制造真实缺图导致下一次快照校验失败。
    // 无参发起缺图备份，预期抛错，不返回有效清单。
    assert.throws(() => createScheduledBackup(1, root)); // 失败不得进入清理阶段。
    assert.ok(inspectBackup(first.backupId, root).valid); // 确认原快照仍可恢复。
    updateDocument(doc.id, { content: '<p>已修复</p>' }); // 去掉缺失引用后允许再次备份。
    const latest = createScheduledBackup(1, root); // 新清单落盘后轮换旧定时版本。
    assert.ok(inspectBackup(latest.backupId, root).valid); // 最新快照有效。
    assert.ok(!fs.existsSync(first.backupDir)); // 保留一份时旧定时版本已移除。
    assert.ok(inspectBackup(manual.backupId, root).valid); // 手动快照不参与轮换。
  } finally { // 无论结果如何都回收测试资源。
    ctx.cleanup(); // 关闭连接并移除本用例目录。
  }
});

test('Q04/M06: 同级手动排序（前后插入）、跨目录落点、循环拦截与重启持久化验证', async () => { // 用例 12：M06 回归
  const ctx = createTempDbPath('lark-m06-'); // 创建独立临时库
  try { // 执行测试
    await initDatabase(ctx.dbPath); // 初始化空库
    const folderA = createDocument({ title: '目录 A', isFolder: true, parentId: null }); // 根文件夹 A
    const subFolder = createDocument({ title: '子目录', isFolder: true, parentId: folderA.id }); // A 下子目录
    const doc1 = createDocument({ title: '文档 1', isFolder: false, parentId: folderA.id }); // 同级文档 1
    const doc2 = createDocument({ title: '文档 2', isFolder: false, parentId: folderA.id }); // 同级文档 2
    const doc3 = createDocument({ title: '文档 3', isFolder: false, parentId: folderA.id }); // 同级文档 3

    // 将文档 3 拖到文档 1 之前，再将文档 2 拖到文档 3 之后
    reorderDocument({ id: doc3.id, targetParentId: folderA.id, anchorId: doc1.id, position: 'before' }); // 3 插到 1 前
    reorderDocument({ id: doc2.id, targetParentId: folderA.id, anchorId: doc3.id, position: 'after' }); // 2 插到 3 后

    const orderedBeforeRestart = listDocumentMetas() // 读取 A 下当前有序子节点
      .filter((d) => d.parentId === folderA.id) // 筛选 A 下同级
      .map((d) => d.id); // 提取 ID 序列
    assert.deepEqual(orderedBeforeRestart, [subFolder.id, doc3.id, doc2.id, doc1.id]); // 核对手动顺序

    // 循环移动必须被拒绝
    assert.throws( // 不能将目录 A 移入自己的子目录
      () => reorderDocument({ id: folderA.id, targetParentId: subFolder.id, anchorId: null, position: 'inside' }),
      /不能将文件夹移动到自身或其子文件夹下/,
    ); // 循环校验结束

    // 关闭并重开数据库验证重启后顺序完全保留
    closeDatabase(); // 模拟重启前关闭
    await initDatabase(ctx.dbPath); // 重新打开 SQLite
    const orderedAfterRestart = listDocumentMetas() // 重开后读取 A 下子节点
      .filter((d) => d.parentId === folderA.id) // 筛选 A 下同级
      .map((d) => d.id); // 提取 ID 序列
    assert.deepEqual(orderedAfterRestart, [subFolder.id, doc3.id, doc2.id, doc1.id]); // 重启后手动顺序严格保持
  } finally { // 清理临时目录
    ctx.cleanup(); // 释放并删除
  } // finally 结束
}); // 用例 12 结束

test('Q04/M09: 内部文档与标题引用在重命名、移动后仍可解析，移入回收站与彻底删除准确区分', async () => { // 用例 13：M09 回归
  const ctx = createTempDbPath('lark-m09-'); // 创建隔离库
  try { // 执行测试
    await initDatabase(ctx.dbPath); // 初始化空库
    const folder = createDocument({ title: '归档目录', isFolder: true, parentId: null }); // 新建目录
    const target = createDocument({
      title: '设计评审', // 原标题
      isFolder: false, // 文档
      parentId: null, // 根目录
      content: '<h1>总体架构</h1><p>正文</p><h2><strong>核心</strong>流程</h2><h3>细节</h3>', // 含 H1~H3 标题
    }); // 创建目标文档

    const headings = extractHeadingsFromHtml(target.content); // 提取章节标题
    assert.deepEqual(headings, [ // 核对提取结果（剥离内联 strong 标签）
      { level: 1, text: '总体架构' },
      { level: 2, text: '核心流程' },
      { level: 3, text: '细节' },
    ]); // 断言结束

    const href = buildDocRefHref(target.id, '核心流程'); // 构造带章节的内部引用链接
    const parsed = parseDocRefHref(href); // 解析链接
    assert.deepEqual(parsed, { docId: target.id, headingText: '核心流程' }); // 核对往返一致

    // 重命名并移动到文件夹后，仍能通过稳定 ID 精确跳转
    updateDocument(target.id, { title: '设计评审 v2（已重命名）', parentId: folder.id }); // 重命名并移动
    const afterMove = resolveDocRefTarget(parsed!, listDocuments(), listTrashDocuments()); // 解析目标
    assert.equal(afterMove.status, 'ok'); // 仍可跳转
    if (afterMove.status === 'ok') { // 核对已更新后的标题与父目录
      assert.equal(afterMove.doc.title, '设计评审 v2（已重命名）'); // 标题已更新
      assert.equal(afterMove.doc.parentId, folder.id); // 父目录已更新
    } // 核对结束

    // 移入回收站后明确识别为 trashed
    deleteDocument(target.id); // 软删除
    const afterTrash = resolveDocRefTarget(parsed!, listDocuments(), listTrashDocuments()); // 解析目标
    assert.equal(afterTrash.status, 'trashed'); // 识别为已进回收站

    // 彻底删除后明确识别为 missing
    purgeFromTrash(target.id); // 永久移除
    const afterPurge = resolveDocRefTarget(parsed!, listDocuments(), listTrashDocuments()); // 解析目标
    assert.equal(afterPurge.status, 'missing'); // 识别为已彻底删除
  } finally { // 清理临时目录
    ctx.cleanup(); // 释放并删除
  } // finally 结束
}); // 用例 13 结束

/** 隔离库中模拟删除主表失败，确认快照随事务回滚，返回验证完成的 Promise。 */
test('F01: 软删除保留历史，永久删除与快照清理原子提交', async () => {
  const temporary = createTempDbPath('lark-purge-'); // 只在临时库安装故障触发器。
  try {
    await initDatabase(temporary.dbPath);
    const doc = createDocument(); // 新文档自动包含创建基线。
    const db = getDb(); // 检查物理行，避免接口过滤掩盖残留。
    const versions = db.prepare('SELECT id FROM document_versions WHERE doc_id = ?'); // 按原 ID 查询历史。
    deleteDocument(doc.id); // 软删除可恢复。
    assert.ok(versions.get(doc.id));
    db.exec("CREATE TEMP TRIGGER reject_purge BEFORE DELETE ON documents BEGIN SELECT RAISE(ABORT,'blocked'); END"); // 模拟第二步失败。
    assert.throws(() => purgeFromTrash(doc.id), /blocked/); // 确认异常向调用方传播。
    assert.ok(versions.get(doc.id)); // 历史行已回滚。
    db.exec('DROP TRIGGER reject_purge'); // 解除故障再重试。
    purgeFromTrash(doc.id);
    assert.equal(versions.get(doc.id), undefined); // 历史不再残留。
  } finally {
    temporary.cleanup(); // 释放隔离库。
  }
});

/** 在隔离库跨页比较，再启用保留策略，返回核对全部保护版本的异步任务。 */
test('F02: 摘要翻页无正文，跨页对比且只裁剪自动版本', async () => {
  const temporary = createTempDbPath('lark-history-'); // 仅修改隔离库。
  const previous = process.env.LARK_AUTO_VERSION_KEEP; // 保存原保留配置。
  try {
    process.env.LARK_AUTO_VERSION_KEEP = '0'; // 先关闭清理以构造两页。
    await initDatabase(temporary.dbPath);
    const doc = createDocument(); // 创建基线。
    const manual = createManualVersion(doc.id, '保留'); // 手动版本必须保留。
    for (let index = 0; index < 31; index += 1) {
      updateDocument(doc.id, { title: String(index) }); // 每次重命名生成独立版本。
    }
    const first = historyPage(doc.id); // 首屏最多 30 条。
    assert.equal(first.hasMore, true);
    assert.ok(!('content' in first.versions[0])); // 摘要不传正文。
    const last = first.versions[29]; // 首屏边界。
    const second = historyPage(doc.id, last.createdAt);
    assert.equal(historyDetail(doc.id, last.id, true)?.previous?.id, second.versions[0].id); // 跨页对比连续。
    process.env.LARK_AUTO_VERSION_KEEP = '2'; // 仅保留最近两条自动版本。
    updateDocument(doc.id, { title: '触发清理' }); // 新增时执行。
    assert.equal(listDocumentVersions(doc.id).length, 4); // 两条自动、创建及手动各一条。
    assert.ok(historyDetail(doc.id, manual.id, false)); // 手动版本仍可查看。
  } finally {
    if (previous === undefined) delete process.env.LARK_AUTO_VERSION_KEEP; // 恢复测试环境。
    else process.env.LARK_AUTO_VERSION_KEEP = previous;
    temporary.cleanup(); // 释放临时库。
  }
});

/** 无参异步用例验证标签重试、重启、回收站与级联清理，失败抛出断言，结束释放隔离库。 */
test('K03: 增删标签不改正文，回收站保留关联，彻底删除清除关联', async () => {
  const temporary = createTempDbPath('lark-tags-'); // 每次测试使用独立数据库。
  try { // 任一步失败仍关闭数据库。
    await initDatabase(temporary.dbPath); // 在临时路径运行正式迁移。
    const folder = createDocument({ isFolder: true }); // 目录不允许直接添加文档标签。
    const first = createDocument({ content: '<p>原文</p>', parentId: folder.id }); // 第一个文档用于验证多标签。
    const second = createDocument({ title: '第二篇' }); // 用另一个同标签文档验证隔离。
    assert.equal(setDocumentTag(folder.id, '共享', true), false); // 目录写入被拒绝。
    assert.ok(setDocumentTag(first.id, '共享', true)); // 添加第一条关联。
    assert.ok(setDocumentTag(first.id, '共享', true)); // 重试不重复创建。
    assert.ok(setDocumentTag(first.id, '待办', true)); // 同篇允许添加不同标签。
    assert.ok(setDocumentTag(second.id, '共享', true)); // 多篇可共用名称。
    closeDatabase(); // 释放连接，验证持久化与再次迁移。
    await initDatabase(temporary.dbPath); // 重开同一临时库。
    assert.equal(listDocumentTags().length, 3); // 无重复和丢失。
    assert.ok(setDocumentTag(first.id, '共享', false)); // 只解除第一篇的共享关联。
    assert.deepEqual(getDocumentById(first.id), first); // 正文、版本时间戳和其他属性均保持不变。
    deleteDocument(folder.id); // 将目录及第一篇文档移入回收站。
    assert.equal(setDocumentTag(first.id, '归档', true), false); // 已删除文档禁止修改。
    assert.equal(listDocumentTags()[0]?.documentId, second.id); // 列表只保留正常文档。
    restoreFromTrash(folder.id); // 恢复目录及其子文档。
    assert.equal(listDocumentTags().length, 2); // 第一篇的待办关联重新可见。
    deleteDocument(folder.id); // 再次软删除目录。
    purgeFromTrash(folder.id); // 彻底删除子树，触发外键清理。
    const row = getDb().prepare('SELECT COUNT(*) AS count FROM document_tags').get(); // 直接检查表，避免查询过滤掩盖孤儿关联。
    assert.equal(row?.count, 1); // 仅剩第二篇文档上的共享标签。
  } finally { // 清理测试资源。
    closeDatabase(); // 先释放 SQLite 文件锁。
    temporary.cleanup(); // 只清理本次隔离目录。
  }
});

/** 无参异步验证父子同选、防环、过期预览和中途失败回滚，异常通过断言报告并清理隔离库。 */
test('K04: 批量移动与回收保护目录层级及确认范围', async () => {
  const temporary = createTempDbPath('lark-batch-'); // 禁止操作真实资料库。
  try { // 每个场景只访问当前测试库。
    await initDatabase(temporary.dbPath); // 加载真实迁移和约束。
    const parent = createDocument({ isFolder: true }); // 被选中的父目录。
    const child = createDocument({ isFolder: true, parentId: parent.id }); // 同时被选中的子目录。
    const leaf = createDocument({ parentId: child.id, content: '<p>保留</p>' }); // 随目录移动的孙文档。
    const other = createDocument({ id: 'batch-other' }); // 独立根文档，固定编号便于精确注入失败。
    const target = createDocument({ isFolder: true }); // 移动的合法目标。
    const idList = [parent.id, child.id, leaf.id, leaf.id, other.id]; // 含重复编号与父子同选。
    /** 无参尝试移入子目录，应抛出范围冲突且不写库。 */
    assert.throws(() => {
      applyDocumentBatch(idList, 'move', child.id); // 尝试制造目录环。
    }, DocumentBatchError); // 防环检查生效。
    const db = getDb(); // 当前隔离库连接用于临时失败触发器。
    db.exec(` -- 只中断最后一个根文档，验证前面的更新也被撤销。
      CREATE TEMP TRIGGER fail_batch BEFORE UPDATE ON documents WHEN OLD.id = 'batch-other'
      BEGIN SELECT RAISE(ABORT, 'batch blocked'); END; -- 在当前连接注入写入错误。
    `); // 关闭连接后自动释放。
    for (const operation of ['move', 'trash'] as const) { // operation 分别验证移动和回收的原子性。
      /** 无参执行故障批次，数据库异常必须向外传播。 */
      assert.throws(() => {
        applyDocumentBatch(idList, operation, operation === 'move' ? target.id : null); // 最后一项触发回滚。
      }, /batch blocked/); // 确认命中预设故障。
      assert.deepEqual(getDocumentById(parent.id), parent); // 原目录位置和可见性均未改变。
      assert.deepEqual(getDocumentById(leaf.id), leaf); // 后代未被部分回收。
    }
    db.exec('DROP TRIGGER fail_batch'); // 恢复正常写入。
    const movedList = applyDocumentBatch(idList, 'move', target.id); // 一次移动两个独立节点。
    assert.deepEqual(movedList, [parent.id, other.id]); // 子目录和重复项不再单独处理。
    assert.equal(getDocumentById(child.id)?.parentId, parent.id); // 子目录保持原父节点。
    assert.deepEqual(getDocumentById(leaf.id), leaf); // 孙文档保留内容和层级。
    const late = createDocument({ parentId: child.id }); // 模拟确认期间新增文档。
    /** 无参提交旧范围，必须抛错且保留新文档。 */
    assert.throws(() => {
      applyDocumentBatch(idList, 'trash', null); // 缺少新增后代，禁止软删除。
    }, DocumentBatchError); // 命中预览范围校验。
    assert.equal(listTrashDocuments().length, 0); // 未误删其他文档。
    const deletedList = applyDocumentBatch([...idList, late.id], 'trash', null); // 补齐范围后再次提交。
    assert.equal(deletedList.length, 5); // 重复项只回收一次。
    assert.equal(listTrashDocuments().length, 5); // 实际回收数量与确认结果一致。
    assert.ok(getDocumentById(target.id)); // 外层目标目录仍正常存在。
  } finally { // 任意断言失败仍释放连接。
    closeDatabase(); // 释放 SQLite 文件锁。
    temporary.cleanup(); // 仅清理本次临时目录。
  }
});

/** 构造历史、回收站及预览后新引用，验证只有孤立文件可清理。 */
test('F03: 清理前复核图片引用并保存原图备份', async () => {
  const temporary = createTempDbPath('lark-images-'); // 与用户图库隔离。
  const oldRoot = process.env.LARK_BACKUP_DIR; // 测试结束还原备份根目录。
  try {
    process.env.LARK_BACKUP_DIR = path.join(temporary.dir, 'copies'); // 不写入用户备份目录。
    await initDatabase(temporary.dbPath);
    const directory = path.join(temporary.dir, 'uploads'); // 当前临时图库。
    const names = ['1','2','3','4'].map((digit) => '1700000000000_' + digit.repeat(12) + '.png'); // 模拟四张旧图片。
    for (const name of names) {
      const file = path.join(directory, name);
      fs.writeFileSync(file, 'image'); // 只测试引用，无需解码。
      fs.utimesSync(file, 1, 1); // 早于 24 小时保护期。
    }
    const doc = createDocument({ content: '/uploads/' + names[0] }); // 创建快照引用第一张。
    updateDocument(doc.id, { content: '/uploads/' + names[1] }); // 当前正文引用第二张。
    deleteDocument(doc.id); // 回收站与历史都必须保护。
    const recent = '1700000000000_555555555555.png'; // 第五张图片保留当前修改时间，模拟刚上传的未引用文件。
    fs.writeFileSync(path.join(directory, recent), 'new'); // 增加三字节受保护图片，验证统计与清理范围不同。
    fs.writeFileSync(path.join(directory, 'manual.png'), 'manual'); // 非应用命名的文件不计入受管图库。
    const preview = scanUnusedImages(); // 获取本次扫描的总占用及可清理文件。
    assert.equal(preview.totalCount, 5); // 已引用和保护期内的图片都计入总数。
    assert.equal(preview.totalBytes, 23); // 四份五字节旧图加一份三字节新图。
    assert.equal(preview.files.length, 2); // 仅第三、第四张旧图片可以进入候选名单。
    createDocument({ content: '/uploads/' + names[2] }); // 确认前新增引用。
    // 映射回调接收候选图片 file，返回其原文件名，不修改预览数据。
    const result = cleanupImages(preview.files.map((file) => file.name)); // 提交用户确认的文件名，复核后备份并删除。
    assert.deepEqual(scanUnusedImages(), { totalCount: 4, totalBytes: 18, files: [] }); // 清理后重新统计，剩余四张均受保护。
    const encodedName = '1700000000000_666666666666.png'; // 第六张图只通过 HTML 命名实体路径引用。
    const encodedPath = path.join(directory, encodedName); // 将测试文件限定在当前隔离图库。
    fs.writeFileSync(encodedPath, 'entity'); // 创建可在预览后被正文引用的样本。
    fs.utimesSync(encodedPath, 1, 1); // 排除近期上传保护对本次引用验证的影响。
    assert.equal(scanUnusedImages().files[0]?.name, encodedName); // 确认新增引用前文件确实可以清理。
    createDocument({ content: '<img src="/uploads/1700000000000&lowbar;666666666666&period;png">' }); // 浏览器将命名实体解析为下划线和点。
    cleanupImages([encodedName]); // 模拟用户提交尚未包含新增引用的旧预览。
    assert.ok(fs.existsSync(encodedPath)); // 即使原始 HTML 中找不到完整文件名也必须保留原图。
    assert.equal(result.count, 1);
    assert.equal(fs.existsSync(path.join(directory, names[3])), false); // 仅移除最后一张。
    assert.ok(fs.existsSync(path.join(temporary.dir, 'copies', result.backupId!, 'uploads', names[3]))); // 可恢复原件。
  } finally {
    if (oldRoot === undefined) delete process.env.LARK_BACKUP_DIR; // 清理覆盖设置。
    else process.env.LARK_BACKUP_DIR = oldRoot;
    temporary.cleanup(); // 清除隔离库和测试副本。
  }
});
