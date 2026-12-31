/** 局域网文件/文件夹直传任务状态机、断点续传、安全路径校验与批量接收服务（阶段 D）。 */
import crypto from 'node:crypto'; // 生成唯一传输任务编号。
import path from 'node:path'; // 拼接默认保存路径。
import type { DatabaseSync } from 'node:sqlite'; // 原生 SQLite 连接类型。
import { getDb, runInTransaction } from '../../db/connection'; // 唯一连接与同步事务。
import type {
  CreateLanTransferReqParams,
  LanFileTransfer,
  LanTransferDirection,
  LanTransferManifestEntry,
  LanTransferStatus,
} from '../../../src/types/lan'; // 引入共享传输类型。
import { getLanSettings, LanValidationError } from './lanStore'; // 读取默认保存目录与校验异常。
import { receivePeerMessage, sendConversationMessage } from './lanMessages'; // 同步在聊天中生成文件卡片消息（E2E-04）。
import { FILE_PROTOCOL } from './lanTransferRuntime'; // 当前唯一文件协议。
import type { AuthorizedSource } from './lanSources'; // 私有源快照只在服务端流转。

/** 允许的传输状态集合。 */
const VALID_STATUS_SET = new Set<LanTransferStatus>([
  'pending_accept',
  'transferring',
  'paused',
  'failed',
  'waiting_online',
  'cancelled',
  'rejected',
  'completed',
]);

/**
 * 在数据库迁移事务内创建文件传输任务表（向后兼容旧库）。
 * @param db 当前事务数据库连接。
 */
export function migrateLanTransferSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS lan_transfers (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      peer_device_id TEXT DEFAULT NULL,
      peer_name TEXT NOT NULL DEFAULT '',
      direction TEXT NOT NULL DEFAULT 'send',
      is_folder INTEGER NOT NULL DEFAULT 0,
      name TEXT NOT NULL,
      total_bytes INTEGER NOT NULL DEFAULT 0,
      transferred_bytes INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'transferring',
      save_path TEXT NOT NULL DEFAULT '',
      manifest_json TEXT NOT NULL DEFAULT '[]',
      error_message TEXT NOT NULL DEFAULT '',
      favorited INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_lan_transfers_status ON lan_transfers (status, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_lan_transfers_peer ON lan_transfers (peer_device_id, status);
  `); // 创建表与索引。
  const columnList = db.prepare('PRAGMA table_info(lan_transfers)').all(); // 现有表列，支持旧资料库。
  const additions: Record<string, string> = { // 内部列均向后兼容，原路径不对外序列化。
    file_proto: 'INTEGER NOT NULL DEFAULT 0', // 历史任务协议为零，新任务为当前协议。
    source_json: "TEXT NOT NULL DEFAULT ''", // 仅发送端保存的原路径和身份快照。
    remote_id: "TEXT NOT NULL DEFAULT ''", // 接收端关联的发送任务编号。
    attempt: 'INTEGER NOT NULL DEFAULT 1', // 取消重试时增加，避免旧数据混入。
    revision: 'INTEGER NOT NULL DEFAULT 0', // 发送端统一排序控制操作。
    accepted: 'INTEGER NOT NULL DEFAULT 0', // 接收方已同意才允许读取字节。
    part_path: "TEXT NOT NULL DEFAULT ''", // 受管同盘临时对象路径。
    commit_target: "TEXT NOT NULL DEFAULT ''", // 提交中断时保留确定目标。
    backup_path: "TEXT NOT NULL DEFAULT ''", // 文件夹覆盖的受管旧目标备份。
    pending_action: "TEXT NOT NULL DEFAULT ''", // 接收端尚待权威端确认的操作。
  };
  for (const [name, definition] of Object.entries(additions)) { // name 为固定列名，definition 为固定 SQL 类型。
    if (!columnList.some((column) => column.name === name)) { // column 为 SQLite 列信息。
      db.exec('ALTER TABLE lan_transfers ADD COLUMN ' + name + ' ' + definition); // 仅增加缺失列。
    }
  }
  db.prepare("UPDATE lan_transfers SET status='failed', error_message='旧版传输任务需要重新选择文件发送' WHERE file_proto=0 AND status NOT IN ('completed','rejected','cancelled','failed')").run(); // 旧任务不进入新引擎。
}

/**
 * 校验文件夹清单中的相对路径，严禁绝对路径、驱动器盘符、反斜杠越界与 .. 上级目录穿越（FILE-02 安全边界）。
 * @param rawPath 待校验的相对路径。
 * @returns 标准化后的安全相对路径。
 */
export function sanitizeTransferRelativePath(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, '/').trim(); // 统一斜杠方向。
  if (!normalized) { // 拦截空路径。
    throw new LanValidationError('文件夹清单包含空文件路径'); // 抛出 400。
  }
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) { // 拦截绝对路径与盘符路径。
    throw new LanValidationError(`禁止包含绝对路径：${rawPath}`); // 抛出安全拦截异常。
  }
  const segments = normalized.split('/'); // 拆分路径段。
  for (const seg of segments) { // 逐段检查越界。
    if (seg === '..' || seg === '.' || seg.length === 0) { // 拒绝上级目录穿越与非法空段。
      throw new LanValidationError(`禁止越界相对路径：${rawPath}`); // 抛出越界拦截异常。
    }
  }
  return segments.join('/'); // 返回安全相对路径。
}

/**
 * 将数据库行映射为标准 LanFileTransfer 对象。
 * @param row SQLite 行对象。
 * @returns 标准化文件传输任务实体。
 */
function mapTransferRow(row: Record<string, unknown>): LanFileTransfer {
  const rawStatus = String(row.status ?? 'failed') as LanTransferStatus; // 读取状态。
  const status: LanTransferStatus = VALID_STATUS_SET.has(rawStatus) ? rawStatus : 'failed'; // 归一化状态。
  const direction: LanTransferDirection = row.direction === 'receive' ? 'receive' : 'send'; // 归一化方向。
  let manifest: LanTransferManifestEntry[] = []; // 解析目录清单。
  try { // 容错反序列化。
    const parsed = JSON.parse(String(row.manifest_json ?? '[]')) as unknown; // 解析 JSON。
    if (Array.isArray(parsed)) { // 过滤合法条目。
      manifest = parsed.filter(
        (item): item is LanTransferManifestEntry =>
          Boolean(item) && typeof (item as LanTransferManifestEntry).relativePath === 'string',
      );
    }
  } catch { // 损坏数据兜底空数组。
    manifest = []; // 兜底。
  }
  return { // 返回完整任务对象。
    fileProto: Number(row.file_proto ?? 0), // 供界面禁止旧任务继续。
    id: String(row.id ?? ''), // 任务编号。
    conversationId: String(row.conversation_id ?? ''), // 会话编号。
    peerDeviceId: row.peer_device_id ? String(row.peer_device_id) : null, // 对端 ID。
    peerName: String(row.peer_name ?? ''), // 对端名称。
    direction, // 方向。
    isFolder: Number(row.is_folder ?? 0) === 1, // 是否文件夹。
    name: String(row.name ?? '未命名文件'), // 文件名。
    totalBytes: Number(row.total_bytes ?? 0), // 总字节。
    transferredBytes: Number(row.transferred_bytes ?? 0), // 已传字节。
    status, // 状态。
    savePath: String(row.save_path ?? ''), // 保存路径。
    manifest, // 目录清单。
    errorMessage: String(row.error_message ?? ''), // 失败原因。
    favorited: Number(row.favorited ?? 0) === 1, // 收藏状态。
    createdAt: Number(row.created_at ?? 0), // 创建时间。
    updatedAt: Number(row.updated_at ?? 0), // 更新时间。
  };
}

/**
 * 查询全部文件传输任务列表（按最近更新时间倒序 FILE-08）。
 * @returns 传输任务数组。
 */
export function listLanTransfers(): LanFileTransfer[] {
  const db = getDb(); // 获取连接。
  const rows = db.prepare('SELECT * FROM lan_transfers ORDER BY updated_at DESC, created_at DESC').all() as Array<Record<string, unknown>>; // 查询全部任务。
  return rows.map(mapTransferRow); // 映射返回。
}

/**
 * 按编号查询单条文件传输任务。
 * @param id 任务编号。
 * @returns 传输任务或 null。
 */
export function getLanTransferById(id: string): LanFileTransfer | null {
  const db = getDb(); // 获取连接。
  const row = db.prepare('SELECT * FROM lan_transfers WHERE id = ?').get(id) as Record<string, unknown> | undefined; // 按主键查询。
  return row ? mapTransferRow(row) : null; // 映射返回。
}

/** id 为本机任务编号；返回已完成任务的本机文件位置或空串，无写入；损坏的私有快照可能抛错，由宿主调用方处理。 */
export function getCompletedTransferLocation(id: string): string {
  const task = getLanTransferById(id); // 复用真实任务读取，禁止页面伪造完成状态。
  if (!task || task.status !== 'completed') { // 只允许定位已完成内容。
    return ''; // 临时文件或无效编号不提供路径。
  }
  if (task.direction === 'send') { // 发送端保存的是对方目标，必须优先读取自己的授权来源。
    const row = getDb().prepare('SELECT source_json FROM lan_transfers WHERE id = ?').get(id); // 仅在宿主内部读取私有源。
    const sourceJson = String(row?.source_json ?? ''); // 历史任务可能没有原文件快照。
    if (sourceJson) { // 新协议任务能定位实际原文件。
      const source = JSON.parse(sourceJson) as AuthorizedSource; // 本机写入的可信授权快照。
      return source.sourcePath; // 返回本机原文件或原目录，绝不使用对端保存路径。
    }
    return ''; // 历史发送记录无法确认来源，不定位可能属于远端的路径。
  }
  return task.savePath; // 接收端定位最终落盘位置，存在性由宿主再次核对。
}

/**
 * 创建一个文件或文件夹传输任务，并同步在对应会话中插入共享同一 transferId 的文件消息卡片（FILE-01 / FILE-02 / E2E-04）。
 * @param params 创建参数。
 * @param incomingId 由接收端从发送设备和任务编号生成的幂等编号，仅供内部接收流程使用。
 * @returns 新建的文件传输任务对象。
 */
export function createLanTransfer(params: CreateLanTransferReqParams, incomingId?: string, source?: AuthorizedSource): LanFileTransfer { // source 为可信本机授权快照，接收任务省略。
  const name = String(params.name ?? '').trim(); // 清洗名称。
  if (!name) { // 拦截空文件名。
    throw new LanValidationError('文件或文件夹名称不能为空'); // 抛出 400。
  }
  const totalBytes = Math.max(0, Math.floor(Number(params.totalBytes ?? 0))); // 非负字节数。
  const direction: LanTransferDirection = params.direction === 'receive' ? 'receive' : 'send'; // 方向。
  const isFolder = Boolean(params.isFolder); // 目录标记。
  const manifest: LanTransferManifestEntry[] = (params.manifest ?? []).map((entry) => ({ // 校验全部相对路径。
    relativePath: sanitizeTransferRelativePath(entry.relativePath), // 拦截越界路径。
    sizeBytes: Math.max(0, Math.floor(Number(entry.sizeBytes ?? 0))), // 规范大小。
    isDirectory: entry.isDirectory === true, // 保留显式空目录。
  }));

  const settings = getLanSettings(); // 读取默认保存目录。
  const defaultSavePath = path.join(settings.saveDir, name); // 拼接默认保存位置。
  const id = incomingId ?? `xfer_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 8)}`; // 生成唯一任务 ID。

  return runInTransaction((db) => { // db 为唯一外层事务，任务与卡片一起提交。
    let initialStatus: LanTransferStatus = direction === 'receive' ? 'pending_accept' : 'transferring'; // 接收端先待确认，发送端直接进入传输中。
    if (direction === 'send' && params.peerDeviceId) { // 检查对端是否离线。
      const peerRow = db.prepare('SELECT status FROM lan_devices WHERE device_id = ?').get(params.peerDeviceId) as { status?: string } | undefined;
      if (peerRow?.status === 'offline') { // 对方离线时进入等待上线。
        initialStatus = 'waiting_online'; // 离线等待。
      }
    }
    const now = Date.now(); // 当前时间。
    const transferredBytes = 0; // 含助手在内，必须实际保存字节后才能完成。
    db.prepare( // 写入任务记录。
      `INSERT INTO lan_transfers
       (id, conversation_id, peer_device_id, peer_name, direction, is_folder, name, total_bytes, transferred_bytes, status, save_path, manifest_json, error_message, favorited, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 0, ?, ?)`,
    ).run(
      id,
      params.conversationId,
      params.peerDeviceId ?? null,
      params.peerName ?? '文件传输助手',
      direction,
      isFolder ? 1 : 0,
      name,
      totalBytes,
      transferredBytes,
      initialStatus,
      defaultSavePath,
      JSON.stringify(manifest),
      now,
      now,
    );
    db.prepare('UPDATE lan_transfers SET file_proto=?, source_json=? WHERE id=?').run(FILE_PROTOCOL, source ? JSON.stringify(source) : '', id); // 私有路径不进入公共任务映射。
    const row = db.prepare('SELECT * FROM lan_transfers WHERE id = ?').get(id) as Record<string, unknown>; // 读取新建行。
    const created = mapTransferRow(row); // 当前事务内任务摘要。

    // 在对应会话中写入关联同一 transferId 的文件卡片消息（E2E-04）。
    if (direction === 'receive' && params.peerDeviceId) { // 收件卡必须由对方发出。
      receivePeerMessage({ // 写入私聊并更新未读数。
        id: 'card_' + id, // 卡片编号与任务一一对应。
        conversationId: params.conversationId, // 收件人本机私聊。
        senderDeviceId: params.peerDeviceId, // 从已发现设备获取身份。
        senderName: created.peerName, // 使用本机通讯录名称。
        kind: 'file', // 渲染文件卡片。
        content: name, // 摘要展示文件名。
        meta: { transferId: id }, // 关联本机接收队列。
      }, db); // 接收卡与任务使用同一事务。
      return created; // 避免重复写入本人消息。
    }
    sendConversationMessage(params.conversationId, {
      kind: 'file', // 文件卡片类型。
      content: name, // 卡片展示文件名。
      meta: { transferId: created.id }, // 双向绑定同一任务 ID。
    }, db); // 发送卡与任务使用同一事务。

    return created; // 返回任务对象。
  }); // 任一步骤失败时回滚任务与聊天卡。
}

/**
 * 执行传输任务状态机动作（接收/另存为/拒绝/暂停/继续/取消/重试/推进进度/失败 FILE-03 ~ FILE-07）。
 * @param id 任务编号。
 * @param action 目标动作名称。
 * @param options 附加参数（如另存为路径、进度增量字节、失败原因）。
 * @returns 更新后的任务对象。
 */
export function applyTransferAction(
  id: string, // 任务 ID。
  action: 'accept' | 'reject' | 'pause' | 'resume' | 'cancel' | 'retry' | 'progress' | 'complete' | 'fail' | 'toggle_favorite', // complete 仅服务内部可用。
  options?: { savePath?: string; transferredBytes?: number; errorMessage?: string }, // 可选动作参数。
): LanFileTransfer {
  return runInTransaction((db) => { // 原子状态跃迁。
    const row = db.prepare('SELECT * FROM lan_transfers WHERE id = ?').get(id) as Record<string, unknown> | undefined; // 读取原任务。
    if (!row) { // 任务不存在。
      throw new LanValidationError('文件传输任务不存在'); // 抛出 400。
    }
    const task = mapTransferRow(row); // 映射实体。
    const now = Date.now(); // 当前时间。

    if (action === 'toggle_favorite') { // 收藏/取消收藏（FILE-08）。
      const nextFav = !task.favorited; // 翻转状态。
      db.prepare('UPDATE lan_transfers SET favorited = ?, updated_at = ? WHERE id = ?').run(nextFav ? 1 : 0, now, id); // 落库。
      return { ...task, favorited: nextFav, updatedAt: now }; // 返回更新结果。
    }
    if (task.fileProto !== FILE_PROTOCOL) { // 历史记录只允许收藏和查看。
      throw new LanValidationError('旧版传输任务需要重新选择文件发送'); // 不恢复旧断点。
    }
    if (['completed', 'rejected', 'cancelled'].includes(task.status) && (action === 'progress' || action === 'fail' || action === 'complete')) { // 旧回调不能反转终态。
      return task; // 保持完成/取消结果。
    }

    let nextStatus: LanTransferStatus = task.status; // 目标状态。
    let nextBytes = task.transferredBytes; // 目标已传字节。
    let nextSavePath = task.savePath; // 目标保存路径。
    let nextError = task.errorMessage; // 目标错误说明。

    if (action === 'accept') { // 接收或另存为（FILE-03）。
      if (task.status !== 'pending_accept' && !(task.status === 'failed' && options?.savePath)) { // 允许冲突后重新选择目标。
        throw new LanValidationError('当前任务不处于待接收状态'); // 拦截非法跃迁。
      }
      if (options?.savePath?.trim()) { // 另存为路径优先于默认保存目录（SET-03 / FILE-03）。
        nextSavePath = options.savePath.trim(); // 采用自定义路径。
      } else { // 使用最新设置中的默认保存目录。
        const settings = getLanSettings(); // 读取最新默认保存目录。
        nextSavePath = path.join(settings.saveDir, task.name); // 拼接保存路径。
      }
      const peerOffline = task.peerDeviceId
        ? (db.prepare('SELECT status FROM lan_devices WHERE device_id = ?').get(task.peerDeviceId) as { status?: string } | undefined)?.status === 'offline'
        : false;
      nextStatus = peerOffline ? 'waiting_online' : 'transferring'; // 在线即传输中，离线等待上线。
      nextError = ''; // 清空旧错误。
    } else if (action === 'reject') { // 拒绝接收（FILE-04）。
      if (task.status !== 'pending_accept') { // 仅待接收状态可拒绝。
        throw new LanValidationError('仅待接收任务可执行拒绝操作'); // 拦截。
      }
      nextStatus = 'rejected'; // 进入终态已拒绝，不写入磁盘。
      nextError = ''; // 清空错误。
    } else if (action === 'pause') { // 暂停传输（FILE-05）。
      if (task.status !== 'transferring') { // 仅传输中可暂停。
        throw new LanValidationError('仅传输中任务可暂停'); // 拦截。
      }
      nextStatus = 'paused'; // 冻结进度并标记手动暂停。
    } else if (action === 'resume') { // 继续传输（FILE-05）。
      if (task.status !== 'paused') { // 仅已暂停可继续。
        throw new LanValidationError('仅已暂停任务可继续'); // 拦截。
      }
      const peerOffline = task.peerDeviceId
        ? (db.prepare('SELECT status FROM lan_devices WHERE device_id = ?').get(task.peerDeviceId) as { status?: string } | undefined)?.status === 'offline'
        : false;
      nextStatus = peerOffline ? 'waiting_online' : 'transferring'; // 保留原进度继续推进或等待上线。
    } else if (action === 'cancel') { // 主动取消（FILE-05）。
      if (task.status === 'completed' || task.status === 'rejected') { // 终态不可取消。
        throw new LanValidationError('已完成或已拒绝的任务无法取消'); // 拦截。
      }
      nextStatus = 'cancelled'; // 标记已取消（上线不再自动恢复）。
    } else if (action === 'retry') { // 重试（FILE-05 取消后从零开始；FILE-06 失败后保留断点续传）。
      if (task.status !== 'failed' && task.status !== 'cancelled') { // 仅失败或已取消可重试。
        throw new LanValidationError('仅失败或已取消的任务支持重试'); // 拦截。
      }
      if (task.status === 'cancelled') { // 主动取消后重试从零重新计数（FILE-05）。
        nextBytes = 0; // 重置已传字节。
      }
      // 失败重试保留 task.transferredBytes 原有断点进度（FILE-06）。
      const peerOffline = task.peerDeviceId
        ? (db.prepare('SELECT status FROM lan_devices WHERE device_id = ?').get(task.peerDeviceId) as { status?: string } | undefined)?.status === 'offline'
        : false;
      nextStatus = peerOffline ? 'waiting_online' : 'transferring'; // 恢复传输或等待上线。
      nextError = ''; // 清除失败原因。
    } else if (action === 'progress') { // 只推进进度，正式落盘前不自动完成。
      if (task.status !== 'transferring') { // 仅传输中允许推进进度。
        return task; // 暂停/离线期间冻结进度不变。
      }
      const targetBytes = Math.min(task.totalBytes, Math.max(task.transferredBytes, Math.floor(Number(options?.transferredBytes ?? task.transferredBytes)))); // 单调不减且不超总大小。
      nextBytes = targetBytes; // 更新已传字节。
    } else if (action === 'complete') { // 仅提交正式文件或有效完成回执后调用。
      if (task.status !== 'transferring') { // 暂停/终态不被异步完成覆盖。
        return task; // 等待用户继续后重新核对。
      }
      nextBytes = task.totalBytes; // 确认已完整写入。
      nextStatus = 'completed'; // 显式完成。
    } else if (action === 'fail') { // 记录传输故障（保留已传字节断点供重试 FILE-06）。
      nextStatus = 'failed'; // 标记失败。
      nextError = options?.errorMessage?.trim() || '网络连接中断，可点击重试从断点续传'; // 保存可读原因。
    }

    db.prepare( // 持久化状态变更。
      'UPDATE lan_transfers SET status = ?, transferred_bytes = ?, save_path = ?, error_message = ?, updated_at = ? WHERE id = ?',
    ).run(nextStatus, nextBytes, nextSavePath, nextError, now, id);
    if (action === 'accept') { // 接收意图独立于传输状态保存。
      db.prepare('UPDATE lan_transfers SET accepted=1 WHERE id=?').run(id); // 重启后无需再次接受。
    }
    if (action === 'retry' && task.status === 'cancelled') { // 取消后使用新尝试，不复用旧进度。
      db.prepare('UPDATE lan_transfers SET attempt=attempt+1, accepted=0 WHERE id=?').run(id); // 再次发送须接收方重新确认。
    }
    if (!['progress', 'fail', 'complete'].includes(action)) { // 本机控制动作递增修订。
      db.prepare('UPDATE lan_transfers SET revision=revision+1 WHERE id=?').run(id); // 防止旧控制覆盖最新操作。
    }

    return { // 返回更新后的完整任务。
      ...task,
      status: nextStatus,
      transferredBytes: nextBytes,
      savePath: nextSavePath,
      errorMessage: nextError,
      updatedAt: now,
    };
  });
}

/**
 * 批量接收全部处于 pending_accept 状态的待接收任务（已完成与失败任务不受影响 FILE-04）。
 * @returns 本次批量接收后的任务列表与受影响数量。
 */
export function acceptAllPendingTransfers(): { acceptedCount: number; transfers: LanFileTransfer[] } {
  return runInTransaction((db) => { // 原子批量更新。
    const settings = getLanSettings(); // 读取默认保存目录。
    const pendingRows = db.prepare("SELECT * FROM lan_transfers WHERE status = 'pending_accept'").all() as Array<Record<string, unknown>>; // 仅筛选待接收项。
    const now = Date.now(); // 当前时间。
    let acceptedCount = 0; // 统计实际接收数。
    for (const row of pendingRows) { // 逐项转为传输中或等待上线。
      const task = mapTransferRow(row); // 映射任务。
      const peerOffline = task.peerDeviceId
        ? (db.prepare('SELECT status FROM lan_devices WHERE device_id = ?').get(task.peerDeviceId) as { status?: string } | undefined)?.status === 'offline'
        : false;
      const nextStatus: LanTransferStatus = peerOffline ? 'waiting_online' : 'transferring'; // 判断对端在线状态。
      const savePath = path.join(settings.saveDir, task.name); // 应用默认保存目录。
      db.prepare("UPDATE lan_transfers SET status = ?, save_path = ?, error_message = '', updated_at = ? WHERE id = ?").run(
        nextStatus,
        savePath,
        now,
        task.id,
      );
      acceptedCount += 1; // 递增计数。
      db.prepare('UPDATE lan_transfers SET accepted=1 WHERE id=?').run(task.id); // 批量接收也保存接受意图。
    }
    return { acceptedCount, transfers: listLanTransfers() }; // 返回最新全量列表。
  });
}

/**
 * 当对端设备离线时，将其所有 transferring 任务冻结为 waiting_online；手动 paused/cancelled 不受影响（FILE-07）。
 * @param peerDeviceId 离线设备编号。
 * @returns 冻结的任务数量。
 */
export function freezeTransfersForOfflinePeer(peerDeviceId: string): number {
  const db = getDb(); // 获取连接。
  const res = db.prepare( // 仅冻结正在传输中的任务。
    "UPDATE lan_transfers SET status = 'waiting_online', updated_at = ? WHERE peer_device_id = ? AND status = 'transferring'",
  ).run(Date.now(), peerDeviceId);
  return Number(res.changes ?? 0); // 返回受影响任务数。
}

/**
 * 当对端设备重新上线时，自动将其 waiting_online 任务恢复为 transferring 续传；手动 paused 与 cancelled 绝不自动启动（FILE-07）。
 * @param peerDeviceId 上线设备编号。
 * @returns 恢复续传的任务数量。
 */
export function resumeTransfersForOnlinePeer(peerDeviceId: string): number {
  const db = getDb(); // 获取连接。
  const res = db.prepare( // 仅恢复等待上线状态的任务，不触碰 paused/cancelled。
    "UPDATE lan_transfers SET status = 'transferring', updated_at = ? WHERE peer_device_id = ? AND status = 'waiting_online'",
  ).run(Date.now(), peerDeviceId);
  return Number(res.changes ?? 0); // 返回恢复任务数。
}
