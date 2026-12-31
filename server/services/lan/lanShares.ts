/** 局域网按需文件共享的发布、权限/有效期判定、撤销与下载转接收任务服务（阶段 E：FILE-09 / FILE-10 / E2E-05）。 */
import crypto from 'node:crypto'; // 生成共享唯一编号。
import type { DatabaseSync } from 'node:sqlite'; // 原生 SQLite 连接类型。
import { getDb, runInTransaction } from '../../db/connection'; // 唯一数据库连接与同步事务。
import type {
  CreateLanShareReqParams,
  LanFileShare,
  LanFileTransfer,
  LanShareScope,
} from '../../../src/types/lan'; // 引入共享类型。
import { getLanSettings, LanValidationError } from './lanStore'; // 读取本机身份与校验异常。
import { ASSISTANT_CONVERSATION_ID, ensureDmConversation } from './lanMessages'; // 关联私聊会话。
import { createLanTransfer } from './lanTransfers'; // 下载共享时生成接收任务。
import { getAuthorizedSource } from './lanSources'; // 复用桌面原文件授权，HTTP 不接收任意路径。

/**
 * 在数据库迁移事务内创建局域网文件共享表（向后兼容旧库）。
 * @param db 当前事务数据库连接。
 */
export function migrateLanShareSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS lan_shares (
      id TEXT PRIMARY KEY,
      owner_device_id TEXT NOT NULL,
      owner_name TEXT NOT NULL,
      name TEXT NOT NULL,
      total_bytes INTEGER NOT NULL DEFAULT 0,
      scope TEXT NOT NULL DEFAULT 'all',
      expires_at INTEGER DEFAULT NULL,
      revoked INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_lan_shares_owner ON lan_shares (owner_device_id, revoked, created_at DESC);
  `); // 创建表与索引。
  const columnList = db.prepare('PRAGMA table_info(lan_shares)').all(); // 读取旧库列，迁移可重复运行。
  /** column 为现有列；返回是否已有原文件私有快照列，不修改数据库。 */
  if (!columnList.some((column) => column.name === 'source_json')) { // 仅为缺少授权字段的旧库增列。
    db.exec("ALTER TABLE lan_shares ADD COLUMN source_json TEXT NOT NULL DEFAULT ''"); // 私有路径不进入公开共享对象。
  }
  /** column 为现有列；返回是否已有目录类型列，不修改数据库。 */
  if (!columnList.some((column) => column.name === 'is_folder')) { // 兼容历史名称记录。
    db.exec('ALTER TABLE lan_shares ADD COLUMN is_folder INTEGER NOT NULL DEFAULT 0'); // 历史共享默认普通文件。
  }
}

/**
 * 将数据库行映射为标准 LanFileShare 对象。
 * @param row 数据库行。
 * @returns 标准化共享实体。
 */
function mapShareRow(row: Record<string, unknown>): LanFileShare {
  const rawScope = String(row.scope ?? 'all'); // 读取可见范围。
  const scope: LanShareScope = rawScope === 'starred' || rawScope === 'selected' ? rawScope : 'all'; // 归一化范围。
  return { // 返回完整共享对象。
    isFolder: Number(row.is_folder ?? 0) === 1, // 只公开类型，不公开原路径或身份快照。
    id: String(row.id ?? ''), // 共享编号。
    ownerDeviceId: String(row.owner_device_id ?? ''), // 所有者 ID。
    ownerName: String(row.owner_name ?? ''), // 所有者姓名。
    name: String(row.name ?? ''), // 名称。
    totalBytes: Number(row.total_bytes ?? 0), // 大小。
    scope, // 可见范围。
    expiresAt: row.expires_at !== null && row.expires_at !== undefined ? Number(row.expires_at) : null, // 到期时间。
    revoked: Number(row.revoked ?? 0) === 1, // 撤销标记。
    createdAt: Number(row.created_at ?? 0), // 发布时间。
  };
}

/**
 * 查询当前有效（未撤销且未过期）的局域网共享列表，支持按发布者过滤（FILE-10）。
 * @param ownerDeviceId 可选限定发布方设备编号。
 * @param nowMs 可选基准时间戳。
 * @returns 有效共享数组。
 */
export function listLanShares(ownerDeviceId?: string, nowMs = Date.now()): LanFileShare[] {
  const db = getDb(); // 获取连接。
  const rows = ownerDeviceId
    ? (db.prepare(
        'SELECT * FROM lan_shares WHERE revoked = 0 AND owner_device_id = ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at DESC',
      ).all(ownerDeviceId, nowMs) as Array<Record<string, unknown>>)
    : (db.prepare(
        'SELECT * FROM lan_shares WHERE revoked = 0 AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at DESC',
      ).all(nowMs) as Array<Record<string, unknown>>);
  return rows.map(mapShareRow); // 映射返回。
}

/**
 * 发布一条局域网共享文件或目录（FILE-09）。
 * @param params 发布参数。
 * @param overrideOwner 可选自定义所有者（供测试或接收远端共享元数据使用）。
 * @returns 新建的共享对象。
 */
export function createLanShare(
  params: CreateLanShareReqParams, // 发布参数。
  overrideOwner?: { deviceId: string; name: string }, // 可选所有者覆盖。
): LanFileShare {
  if (!overrideOwner && !params.sourceToken) { // 本机发布必须来自可信系统选择器。
    throw new LanValidationError('请选择共享文件或目录，不能手输名称'); // 不再创建虚构资源。
  }
  const source = params.sourceToken ? getAuthorizedSource(params.sourceToken).source : undefined; // 校验当前库、有效期及随机授权。
  const name = source?.name ?? String(params.name ?? '').trim(); // 本机名称只信任宿主扫描结果。
  if (!name) { // 拦截未填名称且未选文件（FILE-09）。
    throw new LanValidationError('请输入共享文件或目录名称'); // 抛出 400。
  }
  const totalBytes = source?.totalBytes ?? Math.max(0, Math.floor(Number(params.totalBytes ?? 0))); // 使用真实字节数，取消默认 1 MB。
  const scope: LanShareScope = params.scope === 'starred' || params.scope === 'selected' ? params.scope : 'all'; // 规范范围。
  const expireHours = Number(params.expireHours ?? 0); // 有效期小时数。
  if (!Number.isFinite(expireHours) || expireHours < 0) { // 拦截负有效期。
    throw new LanValidationError('共享有效期不能为负数'); // 抛出 400。
  }
  const self = getLanSettings(); // 读取本机身份。
  const ownerDeviceId = overrideOwner?.deviceId ?? self.deviceId; // 确定所有者 ID。
  const ownerName = overrideOwner?.name ?? self.displayName; // 确定所有者名称。
  const now = Date.now(); // 当前时间。
  const expiresAt = expireHours > 0 ? now + Math.round(expireHours * 3600_000) : null; // 计算到期时间。
  const id = `share_${now.toString(36)}_${crypto.randomUUID().slice(0, 8)}`; // 生成唯一共享 ID。

  return runInTransaction((db) => { // 落库共享记录。
    db.prepare(
      `INSERT INTO lan_shares (id, owner_device_id, owner_name, name, total_bytes, scope, expires_at, revoked, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    ).run(id, ownerDeviceId, ownerName, name, totalBytes, scope, expiresAt, now);
    db.prepare('UPDATE lan_shares SET source_json = ?, is_folder = ? WHERE id = ?') // 与共享行在同一事务内绑定来源。
      .run(source ? JSON.stringify(source) : '', source?.isFolder ? 1 : 0, id); // 快照持久化后不依赖十分钟授权寿命。
    const row = db.prepare('SELECT * FROM lan_shares WHERE id = ?').get(id) as Record<string, unknown>; // 读取新行。
    return mapShareRow(row); // 返回对象。
  });
}

/**
 * 撤销指定共享，撤销后拒绝一切新下载请求（FILE-09）。
 * @param shareId 共享编号。
 */
export function revokeLanShare(shareId: string): void {
  const db = getDb(); // 获取连接。
  db.prepare('UPDATE lan_shares SET revoked = 1 WHERE id = ?').run(shareId); // 标记撤销。
}

/**
 * 从他人或本机共享发起下载：实时复核未撤销且未过期，生成来源正确的接收任务并同步私聊文件卡（FILE-10 / E2E-05）。
 * @param shareId 共享编号。
 * @param nowMs 可选基准时间戳。
 * @returns 生成的文件传输任务对象。
 */
export function downloadLanShare(shareId: string, nowMs = Date.now()): LanFileTransfer {
  const db = getDb(); // 获取连接。
  const row = db.prepare('SELECT * FROM lan_shares WHERE id = ?').get(shareId) as Record<string, unknown> | undefined; // 查询共享。
  if (!row) { // 不存在。
    throw new LanValidationError('共享资源不存在'); // 抛出 400。
  }
  const share = mapShareRow(row); // 映射实体。
  if (share.revoked) { // 已撤销共享不可发起下载（阶段 E 验收条件）。
    throw new LanValidationError('该共享已被发布者撤销，无法下载'); // 拦截已撤销共享。
  }
  if (share.expiresAt !== null && share.expiresAt <= nowMs) { // 已过期共享不可下载。
    throw new LanValidationError('该共享已过期失效，无法下载'); // 拦截已过期共享。
  }

  const self = getLanSettings(); // 读取本机身份。
  let conversationId = ASSISTANT_CONVERSATION_ID; // 本机共享下载归入助手。
  let peerDeviceId: string | null = null; // 对端 ID。
  if (share.ownerDeviceId !== self.deviceId) { // 他人共享：定位或建立与发布者的私聊会话（E2E-05）。
    try { // 尝试打开对应私聊。
      const dm = ensureDmConversation(share.ownerDeviceId); // 打开私聊。
      conversationId = dm.id; // 绑定该私聊。
      peerDeviceId = share.ownerDeviceId; // 绑定对端设备 ID。
    } catch { // 若发布者不在本地通讯录则回退助手会话。
      conversationId = ASSISTANT_CONVERSATION_ID; // 兜底助手。
    }
  }

  return createLanTransfer({ // 在文件中心生成来源正确的接收任务并同步私聊文件卡。
    conversationId,
    peerDeviceId,
    peerName: share.ownerName,
    direction: 'receive',
    isFolder: share.isFolder, // 保留真实目录类型，避免将目录展示为普通文件。
    name: share.name,
    totalBytes: share.totalBytes,
  });
}
