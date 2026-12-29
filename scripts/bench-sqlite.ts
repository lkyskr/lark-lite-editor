import fs from 'node:fs'; // 引入文件系统模块用于统计数据库与日志文件体积
import os from 'node:os'; // 引入系统模块创建隔离临时目录
import path from 'node:path'; // 引入路径处理模块
import { performance } from 'node:perf_hooks'; // 引入高精度计时器

/**
 * 统计指定数据目录下数据库主文件及 WAL/SHM 文件总字节数
 */
function measureDbDiskBytes(dir: string): number { // 定义磁盘占用测量函数
  let total = 0; // 字节总计
  for (const name of ['lark_lite.db', 'lark_lite.db-wal', 'lark_lite.db-shm']) { // 检查主库及 WAL 伴生文件
    const target = path.join(dir, name); // 拼接路径
    if (fs.existsSync(target)) { // 存在时累加大小
      total += fs.statSync(target).size; // 累加字节数
    } // 存在判断结束
  } // 循环结束
  return total; // 返回总字节数
} // 测量函数结束

/**
 * 在隔离临时目录内构造指定规模的脱敏文档样本并测量启动、保存、内存与磁盘占用（D07）
 */
async function runScenario(label: string, docCount: number, contentChars: number): Promise<void> { // 定义基准测试场景函数
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), `lark-bench-${label}-`)); // 创建隔离临时目录
  process.env.LARK_DATA_DIR = tempDir; // 注入隔离路径

  const dbMod = await import(`../server/db.ts?t=${Date.now()}_${label}`); // 动态导入当前驱动层（带查询参数防缓存）

  const tInitStart = performance.now(); // 记录首次初始化起点
  await dbMod.initDatabase(); // 初始化空库
  const initMs = performance.now() - tInitStart; // 首次启动耗时

  const bodyChunk = `<p>${'这是一段用于性能基准对照的脱敏中文测试正文内容。'.repeat(Math.ceil(contentChars / 24)).slice(0, contentChars)}</p>`; // 生成固定长度脱敏正文
  const sampleDocs = Array.from({ length: docCount }, (_, idx) => ({ // 构造批量脱敏样本
    id: `bench_doc_${idx}`, // 文档 ID
    title: `性能基准文档 ${idx + 1}`, // 标题
    icon: '📄', // 图标
    content: bodyChunk, // 脱敏正文
    pinned: idx === 0, // 首篇置顶
    isFolder: false, // 文档类型
    parentId: null, // 根目录
    createdAt: 1700000000000 + idx, // 创建时间
    updatedAt: 1700000000000 + idx, // 更新时间
  })); // 样本数组结束

  dbMod.importDocumentsBatch(sampleDocs); // 批量写入样本构建目标规模库
  if (typeof dbMod.closeDatabase === 'function') dbMod.closeDatabase(); // 若存在关闭方法则先关闭

  const tReopenStart = performance.now(); // 测量重开已有库启动时间
  await dbMod.initDatabase(); // 重新打开目标规模库
  const reopenMs = performance.now() - tReopenStart; // 计算重开启动耗时

  const updateIterations = 10; // 连续执行 10 次单篇保存取平均值
  const targetId = sampleDocs[0].id; // 目标更新文档 ID
  const tSaveStart = performance.now(); // 保存计时起点
  for (let i = 0; i < updateIterations; i += 1) { // 连续保存循环
    dbMod.updateDocument(targetId, { content: `${bodyChunk}<p>第 ${i + 1} 次编辑保存</p>` }); // 提交单次保存
  } // 保存循环结束
  const avgSaveMs = (performance.now() - tSaveStart) / updateIterations; // 计算平均单次保存耗时
  const rssMb = process.memoryUsage().rss / (1024 * 1024); // 读取当前进程 RSS 内存（MB）
  const diskKb = measureDbDiskBytes(tempDir) / 1024; // 读取当前磁盘占用（KB）

  if (typeof dbMod.closeDatabase === 'function') dbMod.closeDatabase(); // 释放数据库连接
  fs.rmSync(tempDir, { recursive: true, force: true }); // 清理临时目录

  console.log(JSON.stringify({ // 输出结构化基准结果
    scenario: label, // 场景名称
    docCount, // 文档篇数
    contentChars, // 单篇正文字符数
    initEmptyMs: Number(initMs.toFixed(2)), // 空库启动耗时
    reopenMs: Number(reopenMs.toFixed(2)), // 重开启动耗时
    avgSaveMs: Number(avgSaveMs.toFixed(2)), // 平均单次保存耗时
    rssMb: Number(rssMb.toFixed(2)), // 内存占用 MB
    diskKb: Number(diskKb.toFixed(2)), // 数据库磁盘大小 KB
  })); // 输出结束
} // 场景函数结束

async function main(): Promise<void> { // 定义主入口
  await runScenario('small', 20, 1200); // 小库：20 篇，每篇约 1200 字
  await runScenario('large', 300, 6000); // 大库：300 篇，每篇约 6000 字
} // 主入口结束

main().catch((err) => { // 捕获异常
  console.error('性能基准测试失败:', err); // 打印日志
  process.exit(1); // 非零退出
}); // 调用结束
