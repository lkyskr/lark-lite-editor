/** 局域网工作台设置与设备通讯录的 SQLite 持久化、去重与校验服务（SET-01~06 / LAN-01~05）。 */
import crypto from 'node:crypto'; // 生成稳定本机设备编号。
import fs from 'node:fs'; // 源码运行期读取根 package.json 版本号。
import os from 'node:os'; // 读取默认主机名与用户目录。
import path from 'node:path'; // 构造默认文件接收目录路径。
import type { DatabaseSync } from 'node:sqlite'; // 引入原生 SQLite 连接类型。
import { getDb, runInTransaction } from '../../db/connection'; // 复用唯一数据库连接与同步事务。
import type {
  AddManualDeviceReqParams,
  LanDevice,
  LanOnlineStatus,
  LanSameNamePolicy,
  LanSelfStatus,
  LanSettings,
  UpdateLanDeviceMetaReqParams,
  UpdateLanSettingsReqParams,
} from '../../../src/types/lan'; // 引入共享局域网类型定义。

/** 局域网设置键名常量。 */
const SETTINGS_KEY = 'lan_settings_v1'; // 持久化整份局域网配置的键名。

/** 本机局域网对端收件服务的默认 TCP 端口（与 lanPeer 保持一致）。 */
export const DEFAULT_LAN_PEER_PORT = Number(process.env.LARK_LAN_TCP_PORT || 41235); // 避免手动跨网段设备默认填错为管理端口 3001。

/** 解析当前应用版本号：优先使用构建期注入值，其次向上查找 package.json 中的 version 字段。 */
function resolveAppVersion(): string {
  const injected = process.env.LARK_APP_VERSION || process.env.npm_package_version; // 优先读取构建注入或 npm 运行环境版本号。
  if (injected && injected.trim()) { // 存在非空环境变量时直接返回。
    return injected.trim(); // 保持与发布清单完全一致。
  }
  let dir = process.cwd(); // 源码运行期从项目根目录起逐级查找 package.json。
  for (let depth = 0; depth < 5; depth += 1) { // 最多向上查找五层目录。
    const pkgPath = path.join(dir, 'package.json'); // 拼接候选清单路径。
    if (fs.existsSync(pkgPath)) { // 命中清单文件时解析版本号。
      try { // 容错解析 JSON，避免异常阻断启动。
        const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: unknown }; // 读取 version 字段。
        if (typeof parsed.version === 'string' && parsed.version.trim()) { // 校验非空字符串。
          return parsed.version.trim(); // 返回项目真实版本号。
        }
      } catch { // 忽略格式异常继续向上查找。
        // 静默跳过损坏文件。
      }
    }
    const parent = path.dirname(dir); // 移动到上级目录。
    if (parent === dir) { // 已达磁盘根目录时终止。
      break; // 结束查找。
    }
    dir = parent; // 更新当前查找目录。
  }
  return '0.0.0'; // 极端兜底版本号。
}

/** 当前应用统一版本号（随根目录 package.json 自动同步）。 */
export const APP_VERSION = resolveAppVersion(); // 供局域网发现广播与默认字段共用。

/** 允许的本机在线状态集合。 */
const VALID_SELF_STATUS_SET = new Set<LanSelfStatus>(['online', 'busy', 'invisible']); // 合法本机状态。

/** 允许的同名冲突处理策略集合。 */
const VALID_SAME_NAME_POLICY_SET = new Set<LanSameNamePolicy>(['rename', 'overwrite', 'ask']); // 合法同名策略。

/** 局域网参数校验失败异常（映射为 HTTP 400）。 */
export class LanValidationError extends Error {
  /** 构造局域网输入校验异常。 */
  constructor(message: string) {
    super(message); // 传递可读中文原因。
    this.name = 'LanValidationError'; // 固定错误类名便于路由识别。
  }
}

/**
 * 在数据库迁移事务内创建局域网设置与设备表（向后兼容旧资料库）。
 * @param db 当前事务数据库连接。
 */
export function migrateLanSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS lan_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS lan_devices (
      device_id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      remark TEXT NOT NULL DEFAULT '',
      department TEXT NOT NULL DEFAULT '默认部门',
      local_group TEXT NOT NULL DEFAULT '',
      hostname TEXT NOT NULL DEFAULT '',
      app_version TEXT NOT NULL DEFAULT '',
      ip TEXT NOT NULL,
      port INTEGER NOT NULL DEFAULT 3001,
      status TEXT NOT NULL DEFAULT 'online',
      starred INTEGER NOT NULL DEFAULT 0,
      blocked INTEGER NOT NULL DEFAULT 0,
      is_manual INTEGER NOT NULL DEFAULT 0,
      last_seen_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_lan_devices_ip ON lan_devices (ip);
    CREATE INDEX IF NOT EXISTS idx_lan_devices_status ON lan_devices (status, last_seen_at DESC);
  `); // 创建表与索引，已存在时幂等跳过。
  const columns = db.prepare('PRAGMA table_info(lan_devices)').all(); // 旧库增量迁移设备能力。
  if (!columns.some((column) => column.name === 'file_proto')) { // column 为已有列定义，重复启动不迁移。
    db.exec('ALTER TABLE lan_devices ADD COLUMN file_proto INTEGER NOT NULL DEFAULT 0'); // 旧设备默认为未知。
  }
}

/**
 * 生成首次启动的默认局域网配置对象。
 * @returns 带稳定设备编号的默认配置。
 */
function createDefaultLanSettings(): LanSettings {
  const userName = os.userInfo().username || os.hostname() || '本机用户'; // 使用系统用户名或主机名作为初始显示名。
  const defaultSaveDir = path.join(os.homedir(), 'Downloads', 'FlyNote'); // 默认文件接收目录。
  return { // 返回完整默认配置。
    deviceId: `dev_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`, // 生成 16 位稳定设备编号。
    displayName: userName, // 初始姓名。
    department: '研发部', // 默认部门。
    status: 'online', // 默认在线。
    autoReplyText: '', // 默认不开启自动回复文案。
    selectedInterface: '', // 空字符串表示自动选择首个可用 IPv4 网卡。
    autoDiscover: true, // 默认开启局域网自动发现。
    scanIntervalSec: 15, // 默认 15 秒扫描一次。
    customSubnets: '', // 默认无额外跨网段配置。
    saveDir: defaultSaveDir, // 默认接收目录。
    sameNamePolicy: 'rename', // 默认同名自动重命名。
    speedLimitMbps: 0, // 默认 0 不限速。
    autoAcceptStarred: false, // 默认不自动接收文件。
    enableDesktopNotification: true, // 默认开启系统通知。
    enableSound: true, // 默认开启提示音。
    closeToTray: true, // 默认关闭到托盘。
    launchAtLogin: false, // 默认不开机自启。
    notifyOnlineChange: false, // 默认不弹上下线通知。
    doNotDisturb: false, // 默认不开启免打扰。
    screenshotShortcut: 'Ctrl+Shift+A', // 默认截图快捷键展示。
    hideNotificationPreview: false, // 默认显示通知正文。
    allowWindowNudge: true, // 默认允许窗口震动。
    starredOnlyTransfer: false, // 默认不限制仅星标传输。
    historyRetentionDays: 0, // 默认 0 永久保留历史。
    updatedAt: Date.now(), // 初始化时间戳。
  };
}

/**
 * 读取当前局域网工作台配置；若首次访问则自动初始化并落库。
 * @returns 完整且字段齐全的局域网配置对象。
 */
export function getLanSettings(): LanSettings {
  const db = getDb(); // 获取复用 SQLite 连接。
  const row = db.prepare('SELECT value FROM lan_settings WHERE key = ?').get(SETTINGS_KEY) as { value?: string } | undefined; // 查询已存配置。
  if (row?.value) { // 命中已存配置时与默认值合并以兼容新增字段。
    try { // 容错反序列化 JSON。
      const parsed = JSON.parse(row.value) as Partial<LanSettings>; // 解析存储内容。
      const defaults = createDefaultLanSettings(); // 读取字段兜底值。
      return { // 合并旧配置与新增字段默认值。
        ...defaults, // 兜底新增字段。
        ...parsed, // 保留已保存配置。
        deviceId: parsed.deviceId || defaults.deviceId, // 确保设备编号稳定非空。
      };
    } catch { // JSON 损坏时重建默认配置。
      // 落入下方重新初始化流程。
    }
  }
  const initial = createDefaultLanSettings(); // 生成全新默认配置。
  db.prepare( // 写入持久化记录。
    'INSERT OR REPLACE INTO lan_settings (key, value, updated_at) VALUES (?, ?, ?)',
  ).run(SETTINGS_KEY, JSON.stringify(initial), initial.updatedAt); // 持久化落盘。
  return initial; // 返回初始配置。
}

/**
 * 校验并原子更新局域网配置；任一字段不合法时整体拒绝并保留上次已保存值（SET-01 / SET-06）。
 * @param patch 待更新的局部配置补丁。
 * @returns 保存后的最新完整配置。
 */
export function updateLanSettings(patch: UpdateLanSettingsReqParams): LanSettings {
  const current = getLanSettings(); // 读取当前已保存配置。
  const next: LanSettings = { ...current }; // 克隆待校验副本，校验全通过后才落库。

  if (patch.displayName !== undefined) { // 校验个人显示姓名（SET-01）。
    const trimmed = String(patch.displayName).trim(); // 去除首尾空白。
    if (!trimmed) { // 空姓名不可保存。
      throw new LanValidationError('姓名不能为空'); // 拦截空姓名。
    }
    if (trimmed.length > 32) { // 限制合理长度。
      throw new LanValidationError('姓名长度不能超过 32 个字符'); // 拦截超长姓名。
    }
    next.displayName = trimmed; // 写入规整后的姓名。
  }

  if (patch.department !== undefined) { // 更新部门名称。
    next.department = String(patch.department).trim().slice(0, 40) || '默认部门'; // 规整部门名。
  }

  if (patch.status !== undefined) { // 校验本机在线状态。
    if (!VALID_SELF_STATUS_SET.has(patch.status)) { // 拒绝非法状态枚举。
      throw new LanValidationError('无效的在线状态'); // 抛出校验异常。
    }
    next.status = patch.status; // 应用新状态。
  }

  if (patch.autoReplyText !== undefined) { // 更新离开自动回复文案。
    next.autoReplyText = String(patch.autoReplyText).slice(0, 200); // 限制最大长度。
  }

  if (patch.selectedInterface !== undefined) { // 更新选中网卡名。
    next.selectedInterface = String(patch.selectedInterface).trim(); // 规整网卡名。
  }

  if (patch.autoDiscover !== undefined) { // 更新自动发现开关。
    next.autoDiscover = Boolean(patch.autoDiscover); // 转为布尔值。
  }

  if (patch.scanIntervalSec !== undefined) { // 校验刷新间隔数值边界（SET-06）。
    const val = Number(patch.scanIntervalSec); // 转为数值。
    if (!Number.isFinite(val) || val < 5 || val > 3600) { // 拦截负数、零及超界值。
      throw new LanValidationError('扫描刷新间隔需为 5 到 3600 之间的非负数值（单位：秒）'); // 抛出边界异常。
    }
    next.scanIntervalSec = Math.round(val); // 取整保存。
  }

  if (patch.customSubnets !== undefined) { // 更新自定义网段配置。
    next.customSubnets = String(patch.customSubnets).trim().slice(0, 300); // 规整文本。
  }

  if (patch.saveDir !== undefined) { // 更新文件默认保存目录（SET-03）。
    const trimmedDir = String(patch.saveDir).trim(); // 去除空白。
    if (!trimmedDir) { // 保存目录不能为空。
      throw new LanValidationError('文件默认保存目录不能为空'); // 拦截空路径。
    }
    next.saveDir = trimmedDir; // 更新目录。
  }

  if (patch.sameNamePolicy !== undefined) { // 校验同名文件策略。
    if (!VALID_SAME_NAME_POLICY_SET.has(patch.sameNamePolicy)) { // 拒绝非法枚举。
      throw new LanValidationError('无效的同名文件处理策略'); // 抛出校验异常。
    }
    next.sameNamePolicy = patch.sameNamePolicy; // 更新策略。
  }

  if (patch.speedLimitMbps !== undefined) { // 校验传输限速数值边界（SET-06）。
    const val = Number(patch.speedLimitMbps); // 转为数值。
    if (!Number.isFinite(val) || val < 0 || val > 10000) { // 拦截负数与异常大值。
      throw new LanValidationError('传输限速不能为负数（0 表示不限速）'); // 抛出边界异常。
    }
    next.speedLimitMbps = Math.round(val * 10) / 10; // 保留一位小数。
  }

  if (patch.autoAcceptStarred !== undefined) { // 星标自动接收开关。
    next.autoAcceptStarred = Boolean(patch.autoAcceptStarred); // 转为布尔值。
  }
  if (patch.enableDesktopNotification !== undefined) { // 桌面通知开关。
    next.enableDesktopNotification = Boolean(patch.enableDesktopNotification); // 转为布尔值。
  }
  if (patch.enableSound !== undefined) { // 提示音开关。
    next.enableSound = Boolean(patch.enableSound); // 转为布尔值。
  }
  if (patch.closeToTray !== undefined) { // 关闭到托盘开关。
    next.closeToTray = Boolean(patch.closeToTray); // 转为布尔值。
  }
  if (patch.launchAtLogin !== undefined) { // 开机自启配置。
    next.launchAtLogin = Boolean(patch.launchAtLogin); // 转为布尔值。
  }
  if (patch.notifyOnlineChange !== undefined) { // 上下线提醒开关。
    next.notifyOnlineChange = Boolean(patch.notifyOnlineChange); // 转为布尔值。
  }
  if (patch.doNotDisturb !== undefined) { // 免打扰开关。
    next.doNotDisturb = Boolean(patch.doNotDisturb); // 转为布尔值。
  }
  if (patch.screenshotShortcut !== undefined) { // 截图快捷键配置。
    next.screenshotShortcut = String(patch.screenshotShortcut).trim().slice(0, 40) || 'Ctrl+Shift+A'; // 规整快捷键文本。
  }
  if (patch.hideNotificationPreview !== undefined) { // 隐藏通知正文开关。
    next.hideNotificationPreview = Boolean(patch.hideNotificationPreview); // 转为布尔值。
  }
  if (patch.allowWindowNudge !== undefined) { // 允许窗口震动开关。
    next.allowWindowNudge = Boolean(patch.allowWindowNudge); // 转为布尔值。
  }
  if (patch.starredOnlyTransfer !== undefined) { // 仅星标可发起传输开关。
    next.starredOnlyTransfer = Boolean(patch.starredOnlyTransfer); // 转为布尔值。
  }
  if (patch.historyRetentionDays !== undefined) { // 校验历史保留天数数值边界（SET-06）。
    const val = Number(patch.historyRetentionDays); // 转为数值。
    if (!Number.isFinite(val) || val < 0 || val > 3650) { // 拦截负数或超界天数。
      throw new LanValidationError('历史保留天数不能为负数（0 表示永久保留）'); // 抛出边界异常。
    }
    next.historyRetentionDays = Math.round(val); // 取整保存。
  }

  next.updatedAt = Date.now(); // 更新修改时间戳。
  const db = getDb(); // 获取连接。
  db.prepare('INSERT OR REPLACE INTO lan_settings (key, value, updated_at) VALUES (?, ?, ?)').run(
    SETTINGS_KEY, // 固定配置键。
    JSON.stringify(next), // 序列化完整配置。
    next.updatedAt, // 更新时间。
  );
  return next; // 返回最新已落盘配置。
}

/**
 * 严格校验标准 IPv4 地址格式（每段 0~255，拒绝 999.0.0.1 等非法地址 LAN-04）。
 * @param ip 待校验的 IPv4 字符串。
 * @returns 是否为合法 IPv4 地址。
 */
export function isValidIpv4(ip: string): boolean {
  const parts = ip.trim().split('.'); // 按点号拆分为四段。
  if (parts.length !== 4) { // 必须严格为 4 段。
    return false; // 段数不符。
  }
  for (const part of parts) { // 逐段校验数字范围。
    if (!/^\d{1,3}$/.test(part)) { // 仅允许 1~3 位十进制数字。
      return false; // 非纯数字。
    }
    const num = Number(part); // 转为整数。
    if (num < 0 || num > 255) { // 每段必须在 0~255 之间。
      return false; // 超出字节范围。
    }
  }
  return true; // 四段均合法。
}

/**
 * 将数据库行映射为标准 LanDevice 对象。
 * @param row SQLite 查询行对象。
 * @returns 标准化设备记录。
 */
function mapLanDeviceRow(row: Record<string, unknown>): LanDevice {
  const rawStatus = String(row.status ?? 'offline'); // 读取状态字段。
  const status: LanOnlineStatus = rawStatus === 'online' || rawStatus === 'busy' || rawStatus === 'invisible'
    ? rawStatus // 有效在线状态。
    : 'offline'; // 兜底离线。
  return { // 返回标准化设备实体。
    deviceId: String(row.device_id ?? ''), // 设备唯一编号。
    displayName: String(row.display_name ?? '未知设备'), // 远端显示名。
    remark: String(row.remark ?? ''), // 本机备注。
    department: String(row.department ?? '默认部门'), // 远端部门。
    localGroup: String(row.local_group ?? ''), // 本机自定义分组。
    hostname: String(row.hostname ?? ''), // 主机名。
    appVersion: String(row.app_version ?? ''), // 应用版本。
    fileProto: Number(row.file_proto ?? 0), // 最近发现的协议，缺失不推断为支持。
    ip: String(row.ip ?? ''), // IPv4 地址。
    port: Number(row.port ?? 3001), // 端口号。
    status, // 在线状态。
    starred: Number(row.starred ?? 0) === 1, // 是否星标。
    blocked: Number(row.blocked ?? 0) === 1, // 是否屏蔽。
    isManual: Number(row.is_manual ?? 0) === 1, // 是否手动跨网段添加。
    lastSeenAt: Number(row.last_seen_at ?? Date.now()), // 最后活跃时间。
    createdAt: Number(row.created_at ?? Date.now()), // 首次入库时间。
    updatedAt: Number(row.updated_at ?? Date.now()), // 最近更新时间。
  };
}

/**
 * 查询全部已发现或手动添加的局域网设备列表（星标与在线优先排序）。
 * @returns 设备对象数组。
 */
export function listLanDevices(): LanDevice[] {
  const db = getDb(); // 获取复用连接。
  const rows = db.prepare( // 查询全部设备并按星标、在线、活跃时间排序。
    `SELECT device_id, display_name, remark, department, local_group, hostname, app_version, file_proto, ip, port, status, starred, blocked, is_manual, last_seen_at, created_at, updated_at
     FROM lan_devices
     ORDER BY starred DESC, CASE WHEN status = 'offline' THEN 1 ELSE 0 END ASC, last_seen_at DESC`,
  ).all() as Array<Record<string, unknown>>; // 执行查询。
  return rows.map(mapLanDeviceRow); // 映射为标准对象数组。
}

/**
 * 按稳定 deviceId 合并写入远端发现的设备名片（不重复建人，且绝不覆盖本机备注、分组、星标和屏蔽 LAN-03 / LAN-05）。
 * @param input 远端上报的设备身份与地址信息。
 * @returns 合并后的最新设备记录。
 */
export function upsertDiscoveredDevice(input: {
  deviceId: string; // 对端稳定设备编号。
  displayName: string; // 对端显示姓名。
  department?: string; // 对端部门。
  hostname?: string; // 对端主机名。
  appVersion?: string; // 对端版本。
  fileProto?: number; // 本次发现的文件协议；缺失时必须清除原支持记录。
  ip: string; // 对端最新 IPv4 地址。
  port?: number; // 对端服务端口。
  status?: LanOnlineStatus; // 对端状态。
}): LanDevice {
  return runInTransaction((db) => { // 原子合并防止并发重复插入。
    const now = Date.now(); // 当前时间戳。
    const existingRow = db.prepare( // 先按稳定 deviceId 查询已有记录。
      'SELECT device_id, display_name, remark, department, local_group, hostname, app_version, file_proto, ip, port, status, starred, blocked, is_manual, last_seen_at, created_at, updated_at FROM lan_devices WHERE device_id = ?',
    ).get(input.deviceId) as Record<string, unknown> | undefined;

    if (existingRow) { // 已存在同一设备：仅更新远端名片和最新地址，保留本地备注/分组/星标/屏蔽。
      const existing = mapLanDeviceRow(existingRow); // 映射原记录。
      const nextStatus: LanOnlineStatus = input.status ?? 'online'; // 默认刷新为在线。
      const nextName = input.displayName.trim() || existing.displayName; // 更新远端姓名。
      const nextDept = input.department?.trim() || existing.department; // 更新远端部门。
      const nextHost = input.hostname?.trim() || existing.hostname; // 更新主机名。
      const nextVer = input.appVersion?.trim() || existing.appVersion; // 更新版本。
      const nextPort = input.port ?? existing.port; // 更新端口。
      const fileProto = Number.isSafeInteger(input.fileProto) && Number(input.fileProto) > 0 ? Number(input.fileProto) : 0; // 缺失或非法归零。
      db.prepare('UPDATE lan_devices SET file_proto=? WHERE device_id=?').run(fileProto, input.deviceId); // 同一事务内刷新能力。
      db.prepare( // 执行远端字段更新（不动 remark/local_group/starred/blocked）。
        `UPDATE lan_devices
         SET display_name = ?, department = ?, hostname = ?, app_version = ?, ip = ?, port = ?, status = ?, last_seen_at = ?, updated_at = ?
         WHERE device_id = ?`,
      ).run(nextName, nextDept, nextHost, nextVer, input.ip, nextPort, nextStatus, now, now, input.deviceId);
      return { // 返回合并后的完整记录。
        ...existing, // 保留本机备注、分组、星标和屏蔽。
        displayName: nextName, // 新姓名。
        department: nextDept, // 新部门。
        hostname: nextHost, // 新主机名。
        appVersion: nextVer, // 新版本。
        fileProto, // 新报文的协议能力。
        ip: input.ip, // 最新可用 IP。
        port: nextPort, // 最新端口。
        status: nextStatus, // 最新状态。
        lastSeenAt: now, // 刷新活跃时间。
        updatedAt: now, // 刷新更新时间。
      };
    }

    const manualRow = db.prepare( // 若此前通过 IP 手动添加过占位设备，首次收到真实身份报文时合并其本地维护信息。
      "SELECT device_id, display_name, remark, department, local_group, hostname, app_version, file_proto, ip, port, status, starred, blocked, is_manual, last_seen_at, created_at, updated_at FROM lan_devices WHERE ip = ? AND is_manual = 1 AND device_id LIKE 'manual_%' LIMIT 1",
    ).get(input.ip) as Record<string, unknown> | undefined;
    const inherited = manualRow ? mapLanDeviceRow(manualRow) : null; // 映射旧手动占位记录以继承备注与分组。
    if (inherited) { // 清除旧占位行，避免同一跨网段 IP 在通讯录中重复出现。
      db.prepare('DELETE FROM lan_devices WHERE device_id = ?').run(inherited.deviceId); // 仅移除未绑定真实编号的占位项。
    }

    const created: LanDevice = { // 新发现设备：初始化完整记录。
      deviceId: input.deviceId, // 稳定设备编号。
      displayName: input.displayName.trim() || input.ip, // 显示名。
      remark: inherited?.remark ?? '', // 继承手动占位备注或初始化为空。
      department: input.department?.trim() || inherited?.department || '默认部门', // 部门。
      localGroup: inherited?.localGroup ?? '', // 继承本地分组。
      hostname: input.hostname?.trim() || '', // 主机名。
      appVersion: input.appVersion?.trim() || '未知', // 对端未上报版本时标为未知而非写死旧版本号。
      ip: input.ip, // IP 地址。
      port: input.port ?? DEFAULT_LAN_PEER_PORT, // 端口默认对齐对端收件服务端口。
      status: input.status ?? 'online', // 状态。
      starred: inherited?.starred ?? false, // 继承星标状态。
      blocked: inherited?.blocked ?? false, // 继承屏蔽状态。
      isManual: inherited !== null, // 保留跨网段手动标记以便后续持续单播探测。
      lastSeenAt: now, // 活跃时间。
      createdAt: inherited?.createdAt ?? now, // 保留原添加时间。
      updatedAt: now, // 更新时间。
    };
    db.prepare( // 写入新设备行。
      `INSERT INTO lan_devices
       (device_id, display_name, remark, department, local_group, hostname, app_version, ip, port, status, starred, blocked, is_manual, last_seen_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      created.deviceId,
      created.displayName,
      created.remark,
      created.department,
      created.localGroup,
      created.hostname,
      created.appVersion,
      created.ip,
      created.port,
      created.status,
      created.starred ? 1 : 0,
      created.blocked ? 1 : 0,
      created.isManual ? 1 : 0,
      created.lastSeenAt,
      created.createdAt,
      created.updatedAt,
    );
    created.fileProto = Number.isSafeInteger(input.fileProto) && Number(input.fileProto) > 0 ? Number(input.fileProto) : 0; // 首次发现也登记版本。
    db.prepare('UPDATE lan_devices SET file_proto=? WHERE device_id=?').run(created.fileProto, input.deviceId); // 保持数据库与返回值一致。
    return created; // 返回新建设备。
  });
}

/**
 * 手动添加跨网段设备（LAN-04）：校验 IPv4、本机地址冲突与重复地址，合法地址归入「跨网段」。
 * @param input 手动添加参数。
 * @param localIps 本机当前全部 IPv4 地址集合，用于拦截添加本机。
 * @returns 新建的设备对象。
 */
export function addManualDevice(input: AddManualDeviceReqParams, localIps: ReadonlySet<string>): LanDevice {
  const ip = String(input.ip ?? '').trim(); // 清洗输入地址。
  if (!isValidIpv4(ip)) { // 拦截非法 IPv4 地址（如 999.0.0.1）。
    throw new LanValidationError('请输入合法的 IPv4 地址（例如 10.0.0.21）'); // 抛出地址格式异常。
  }
  if (ip === '127.0.0.1' || ip === '0.0.0.0' || localIps.has(ip)) { // 拦截本机地址与无效地址。
    throw new LanValidationError('不能添加本机地址或无效保留地址'); // 抛出本机冲突异常。
  }
  const port = input.port !== undefined ? Number(input.port) : DEFAULT_LAN_PEER_PORT; // 未显式指定端口时默认使用对端收件端口。
  if (!Number.isInteger(port) || port < 1 || port > 65535) { // 校验端口合法范围。
    throw new LanValidationError('端口号需为 1 到 65535 之间的整数'); // 抛出端口异常。
  }

  return runInTransaction((db) => { // 事务内判重并插入。
    const duplicateRow = db.prepare('SELECT device_id FROM lan_devices WHERE ip = ? LIMIT 1').get(ip) as { device_id?: string } | undefined; // 按 IP 查重。
    if (duplicateRow) { // 已有相同地址设备时拦截。
      throw new LanValidationError(`地址 ${ip} 已存在于通讯录中，请勿重复添加`); // 抛出重复地址异常。
    }
    const now = Date.now(); // 当前时间。
    const deviceId = `manual_${ip.replace(/\./g, '_')}_${crypto.randomUUID().slice(0, 6)}`; // 生成稳定编号。
    const displayName = input.displayName?.trim() || `跨网段设备 (${ip})`; // 默认显示名称。
    const created: LanDevice = { // 组装新设备记录。
      deviceId, // 设备编号。
      displayName, // 显示名。
      remark: '', // 初始无备注。
      department: '跨网段', // 手动添加设备归入「跨网段」（LAN-04）。
      localGroup: '', // 初始无自定义分组。
      hostname: ip, // 初始主机名回退 IP。
      appVersion: '未知', // 尚未探测到远端版本。
      ip, // IPv4 地址。
      port, // 服务端口。
      status: 'offline', // 未连通前初始为离线，避免离线时误标已直连（LAN-02）。
      starred: false, // 默认未星标。
      blocked: false, // 默认未屏蔽。
      isManual: true, // 标记为手动添加。
      lastSeenAt: now, // 记录添加时间。
      createdAt: now, // 创建时间。
      updatedAt: now, // 更新时间。
    };
    db.prepare( // 写入新记录。
      `INSERT INTO lan_devices
       (device_id, display_name, remark, department, local_group, hostname, app_version, ip, port, status, starred, blocked, is_manual, last_seen_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 1, ?, ?, ?)`,
    ).run(
      created.deviceId,
      created.displayName,
      created.remark,
      created.department,
      created.localGroup,
      created.hostname,
      created.appVersion,
      created.ip,
      created.port,
      created.status,
      created.lastSeenAt,
      created.createdAt,
      created.updatedAt,
    );
    return created; // 返回新添加的设备。
  });
}

/**
 * 更新本地联系人的备注、自定义分组、星标和屏蔽开关（LAN-03）。
 * @param deviceId 目标设备编号。
 * @param patch 待修改的本地维护字段。
 * @returns 更新后的完整设备记录，目标不存在时返回 null。
 */
export function updateLocalDeviceMeta(deviceId: string, patch: UpdateLanDeviceMetaReqParams): LanDevice | null {
  const db = getDb(); // 获取连接。
  const row = db.prepare( // 查询原记录。
    'SELECT device_id, display_name, remark, department, local_group, hostname, app_version, file_proto, ip, port, status, starred, blocked, is_manual, last_seen_at, created_at, updated_at FROM lan_devices WHERE device_id = ?',
  ).get(deviceId) as Record<string, unknown> | undefined;
  if (!row) { // 未找到设备。
    return null; // 返回空。
  }
  const existing = mapLanDeviceRow(row); // 映射原对象。
  const nextRemark = patch.remark !== undefined ? String(patch.remark).trim().slice(0, 40) : existing.remark; // 清空备注后自动恢复原名展示。
  const nextLocalGroup = patch.localGroup !== undefined ? String(patch.localGroup).trim().slice(0, 40) : existing.localGroup; // 自定义分组。
  const nextStarred = patch.starred !== undefined ? Boolean(patch.starred) : existing.starred; // 星标开关。
  const nextBlocked = patch.blocked !== undefined ? Boolean(patch.blocked) : existing.blocked; // 屏蔽开关。
  const updatedAt = Date.now(); // 更新时间戳。
  db.prepare( // 提交本地维护字段。
    'UPDATE lan_devices SET remark = ?, local_group = ?, starred = ?, blocked = ?, updated_at = ? WHERE device_id = ?',
  ).run(nextRemark, nextLocalGroup, nextStarred ? 1 : 0, nextBlocked ? 1 : 0, updatedAt, deviceId);
  return { // 返回更新后的设备。
    ...existing, // 保留远端信息。
    remark: nextRemark, // 最新备注。
    localGroup: nextLocalGroup, // 最新分组。
    starred: nextStarred, // 最新星标状态。
    blocked: nextBlocked, // 最新屏蔽状态。
    updatedAt, // 更新时间。
  };
}

/**
 * 将超时未响应心跳的在线设备标记为离线，保留本地备注与历史记录（LAN-05）。
 * @param timeoutMs 超时阈值，单位：毫秒。
 * @param nowMs 可选当前基准时刻（毫秒）。
 * @returns 本次转为离线的设备数量。
 */
export function markStaleDevicesOffline(timeoutMs: number, nowMs = Date.now()): number {
  const db = getDb(); // 获取连接。
  const cutoff = nowMs - timeoutMs; // 计算超时截止时刻。
  const result = db.prepare( // 仅更新超过阈值且当前非离线的设备。
    "UPDATE lan_devices SET status = 'offline', updated_at = ? WHERE status != 'offline' AND last_seen_at < ?",
  ).run(nowMs, cutoff);
  return Number(result.changes ?? 0); // 返回变更行数。
}
