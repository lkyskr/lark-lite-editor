/** 统一初始化文档与任务表，保留原异步启动接口供服务和恢复流程调用。 */
import { migrateTaskSchema, seedDefaultTaskListsIfEmpty } from '../services/tasks/tasks'; // 复用任务模块的表结构和默认项。
import { migrateLanSchema } from '../services/lan/lanStore'; // 复用局域网设置与设备表的增量迁移。
import { migrateLanMessageSchema } from '../services/lan/lanMessages'; // 复用局域网会话与消息表的增量迁移。
import { migrateLanTransferSchema } from '../services/lan/lanTransfers'; // 复用局域网文件传输表的增量迁移。
import { migrateLanShareSchema } from '../services/lan/lanShares'; // 复用局域网按需共享表的增量迁移。
import { getDb, openDatabase, runInTransaction } from './connection'; // 迁移复用唯一连接与事务入口。
import { generateId } from './documents'; // 欢迎文档与普通文档使用相同标识规则。

/**
 * 在单个原子事务内自动检测并补全旧版数据库表缺失的多层级目录字段（D03 / D05）
 */
function migrateSchemaIfNeeded(): void { // 定义向后兼容表结构迁移函数
  runInTransaction((db) => { // 整个结构升级纳入原子事务
    db.exec(`
      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '无标题文档',
        icon TEXT NOT NULL DEFAULT '📄',
        content TEXT NOT NULL DEFAULT '<p></p>',
        pinned INTEGER NOT NULL DEFAULT 0,
        is_folder INTEGER NOT NULL DEFAULT 0,
        parent_id TEXT DEFAULT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER DEFAULT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_documents_sort ON documents (pinned DESC, updated_at DESC);
    `); // 初始化主表与排序索引
    db.exec(` -- 与文档表在同一迁移事务内建立标签关联，旧文档默认无标签。
      CREATE TABLE IF NOT EXISTS document_tags ( -- 每个标签在同一文档上只保存一次。
        document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE, -- 彻底删除时清理关联，软删除保留。
        name TEXT NOT NULL, -- 保存去掉首尾空白后的标签原文。
        PRIMARY KEY (document_id, name) -- 重复添加同名标签时保持幂等。
      ); -- 不改动文档正文、历史或保存版本号。
    `); // 重复启动时保留已有标签。
    const cols = db.prepare('PRAGMA table_info(documents)').all() as Array<Record<string, unknown>>; // 查询现有表字段信息
    const existingCols = new Set<string>(cols.map((c) => String(c.name ?? ''))); // 收集已有列名集合

    if (!existingCols.has('is_folder')) { // 缺失文件夹标识列时自动增量添加
      db.exec('ALTER TABLE documents ADD COLUMN is_folder INTEGER NOT NULL DEFAULT 0'); // 添加 is_folder 列
    } // is_folder 检查结束
    if (!existingCols.has('parent_id')) { // 缺失父节点列时自动增量添加
      db.exec('ALTER TABLE documents ADD COLUMN parent_id TEXT DEFAULT NULL'); // 添加 parent_id 列
    } // parent_id 检查结束
    if (!existingCols.has('deleted_at')) { // 缺失回收站软删除列时自动增量添加（M01）
      db.exec('ALTER TABLE documents ADD COLUMN deleted_at INTEGER DEFAULT NULL'); // 添加 deleted_at 列
    } // deleted_at 检查结束
    if (!existingCols.has('sort_order')) { // 缺失同级手动排序列时自动增量添加（M06）
      db.exec('ALTER TABLE documents ADD COLUMN sort_order REAL DEFAULT NULL'); // 添加 sort_order 列
    } // sort_order 检查结束
    db.exec('CREATE INDEX IF NOT EXISTS idx_documents_parent ON documents (parent_id)'); // 为父节点外键建立索引加速树构建
    db.exec('CREATE INDEX IF NOT EXISTS idx_documents_deleted ON documents (deleted_at)'); // 为回收站过滤建立索引（M01）
    db.exec(`
      CREATE TABLE IF NOT EXISTS document_versions (
        id TEXT PRIMARY KEY,
        doc_id TEXT NOT NULL,
        title TEXT NOT NULL,
        icon TEXT NOT NULL DEFAULT '📄',
        content TEXT NOT NULL DEFAULT '<p></p>',
        version_name TEXT DEFAULT NULL,
        summary TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL DEFAULT 'auto',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_doc_versions_doc ON document_versions (doc_id, created_at DESC);
    `); // 确保历史版本表与索引存在（M03）
    migrateTaskSchema(db); // 在同一原子迁移事务内补齐任务清单、任务与提醒计划表
    migrateLanSchema(db); // 在同一原子迁移事务内补齐局域网设置与设备通讯录表
    migrateLanMessageSchema(db); // 在同一原子迁移事务内补齐局域网会话与消息表
    migrateLanTransferSchema(db); // 在同一原子迁移事务内补齐局域网文件直传任务表
    migrateLanShareSchema(db); // 在同一原子迁移事务内补齐局域网文件共享表
  }); // 事务结束
} // 表结构迁移函数结束

/**
 * 当数据库首次为空时，自动写入一篇 SQLite 版欢迎引导文档
 */
function seedWelcomeDocumentIfEmpty(): void { // 定义默认种子文档初始化函数
  const db = getDb(); // 获取数据库连接
  const row = db.prepare('SELECT COUNT(*) AS total FROM documents').get() as Record<string, unknown> | undefined; // 统计节点总数
  const total = Number(row?.total ?? 0); // 提取数量
  if (total > 0) return; // 已有数据时跳过，避免重复插入（D03）

  const now = Date.now(); // 获取当前时间戳
  const welcomeHtml = [ // 组装默认欢迎引导 HTML
    '<p>欢迎使用 <strong>LarkLite</strong>！当前已接入 <strong>原生 SQLite 本地数据库</strong>，并支持左侧<strong>多层级文件夹 / 文档目录树</strong>。</p>', // 说明段落
    '<div data-callout="true" data-theme="blue" data-emoji="📁"><p><strong>多层级目录使用技巧：</strong>点击左侧顶部的文件夹图标可创建目录；鼠标悬停在文件夹上可直接新建子文档、子文件夹或重命名；还可以直接拖拽文档到任意文件夹中归类！</p></div>', // 蓝色高亮块
    '<h2>✨ 已支持的类飞书能力</h2>', // 二级标题
    '<ul data-type="taskList">', // 待办列表开始
    '<li data-type="taskItem" data-checked="true"><p><strong>无限多层级目录树</strong>：文件夹嵌套、拖拽移动、面包屑路径导航</p></li>', // 已完成项 1
    '<li data-type="taskItem" data-checked="true"><p><strong>左侧常驻 + 插入面板 &amp; 斜杠菜单（/）</strong>：快速插入标题、高亮块、待办、图片、表格与模板</p></li>', // 已完成项 2
    '<li data-type="taskItem" data-checked="true"><p><strong>多语言高亮代码块</strong>：支持搜索切换语言、自动换行、一键复制与左侧行号</p></li>', // 已完成项 3
    '</ul>', // 待办列表结束
  ].join(''); // 拼接 HTML

  db.prepare( // 写入欢迎文档
    'INSERT INTO documents (id, title, icon, content, pinned, is_folder, parent_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(generateId(false), '欢迎使用 LarkLite（SQLite 版）', '📘', welcomeHtml, 1, 0, null, now, now); // 执行参数化插入
} // 种子初始化函数结束

/** customDbPath 可指定隔离库，省略时打开默认库。返回初始化结果，失败由调用方处理。 */
export async function initDatabase(customDbPath?: string): Promise<void> { // 导出异步初始化入口（保持向后兼容签名）
  openDatabase(customDbPath, () => { // 新连接仅初始化一次，同步完成后才向调用方返回。
    migrateSchemaIfNeeded(); // 原子事务兼容旧库升级目录字段（D03/D05）
    seedWelcomeDocumentIfEmpty(); // 仅空库时写入默认欢迎文档（D03）
    seedDefaultTaskListsIfEmpty(); // 仅任务清单为空时初始化默认清单
  });
}
