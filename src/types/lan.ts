/** 局域网工作台共享类型定义（设置、网卡、设备/联系人、会话、消息、文件直传与共享）。 */

/** 本机或对端设备在线状态枚举。 */
export type LanOnlineStatus = 'online' | 'busy' | 'invisible' | 'offline'; // 在线 / 忙碌 / 隐身 / 离线。

/** 本机可选的自身在线状态（不包含 offline）。 */
export type LanSelfStatus = 'online' | 'busy' | 'invisible'; // 本机状态选项。

/** 同名接收文件冲突处理策略（SET-03）。 */
export type LanSameNamePolicy = 'rename' | 'overwrite' | 'ask'; // 自动重命名 / 覆盖 / 每次询问。

/** 局域网工作台统一配置模型（覆盖 SET-01 ~ SET-06）。 */
export interface LanSettings {
  /** 本机稳定设备唯一标识（首次初始化生成并持久保存，不随网卡切换改变）。 */
  deviceId: string; // 稳定设备编号。
  /** 个人显示姓名（SET-01，必填）。 */
  displayName: string; // 对外展示名称。
  /** 所属部门名称（SET-01）。 */
  department: string; // 部门名称。
  /** 本机在线状态（SET-01）。 */
  status: LanSelfStatus; // 在线 / 忙碌 / 隐身。
  /** 离开或忙碌时的自动回复配置文案（SET-01）。 */
  autoReplyText: string; // 自动回复文本。
  /** 当前选中的 IPv4 网卡名称（SET-02）。 */
  selectedInterface: string; // 网卡标识名。
  /** 是否开启局域网自动设备发现（SET-02）。 */
  autoDiscover: boolean; // 自动发现开关。
  /** 自动扫描刷新间隔，单位：秒（SET-02 / SET-06，必须 >= 5）。 */
  scanIntervalSec: number; // 刷新间隔秒数。
  /** 自定义跨网段探测网段列表（逗号分隔，如 10.0.0.0/24，SET-02）。 */
  customSubnets: string; // 自定义网段文本。
  /** 默认文件接收保存目录路径（SET-03）。 */
  saveDir: string; // 接收根目录。
  /** 同名文件冲突策略（SET-03）。 */
  sameNamePolicy: LanSameNamePolicy; // 同名处理策略。
  /** 传输限速上限，单位：MB/s，0 表示不限速（SET-03 / SET-06，必须 >= 0）。 */
  speedLimitMbps: number; // 限速值。
  /** 是否自动接收星标联系人发来的文件（SET-03）。 */
  autoAcceptStarred: boolean; // 星标自动接收开关。
  /** 是否开启桌面系统通知（SET-04）。 */
  enableDesktopNotification: boolean; // 桌面通知开关。
  /** 是否开启消息提示音（SET-04）。 */
  enableSound: boolean; // 提示音开关。
  /** 关闭主窗口时是否最小化到托盘（SET-04）。 */
  closeToTray: boolean; // 托盘常驻开关。
  /** 开机自启配置项（SET-04）。 */
  launchAtLogin: boolean; // 自启开关。
  /** 是否开启设备上下线提醒（SET-04）。 */
  notifyOnlineChange: boolean; // 上下线提醒开关。
  /** 全局免打扰开关（SET-04）。 */
  doNotDisturb: boolean; // 全局免打扰。
  /** 截图快捷键配置文本（SET-04）。 */
  screenshotShortcut: string; // 快捷键展示文本。
  /** 系统通知中隐藏消息正文（SET-05）。 */
  hideNotificationPreview: boolean; // 隐私防窥开关。
  /** 是否允许接收窗口震动提醒（SET-05）。 */
  allowWindowNudge: boolean; // 震动权限开关。
  /** 是否仅允许星标联系人发起文件传输（SET-05）。 */
  starredOnlyTransfer: boolean; // 传输准入控制。
  /** 本地消息历史保留天数，0 表示永久保留（SET-05 / SET-06，必须 >= 0）。 */
  historyRetentionDays: number; // 历史保留天数。
  /** 最近一次更新时间（UTC 毫秒）。 */
  updatedAt: number; // 更新时间戳。
}

/** 局域网设置更新入参类型（局部补丁）。 */
export type UpdateLanSettingsReqParams = Partial<Omit<LanSettings, 'deviceId' | 'updatedAt'>>; // 允许按分区局部更新。

/** 本机 IPv4 网卡信息模型（SET-02）。 */
export interface LanNetworkInterface {
  /** 操作系统网卡名称（如以太网 / WLAN）。 */
  name: string; // 网卡名。
  /** IPv4 地址。 */
  address: string; // IPv4 地址。
  /** 子网掩码。 */
  netmask: string; // 子网掩码。
  /** 计算得到的定向广播地址。 */
  broadcast: string; // UDP 广播目标地址。
  /** 是否为内部回环网卡。 */
  internal: boolean; // 回环标记。
}

/** 网络与设备诊断响应模型（SET-02）。 */
export interface LanDiagnosticsResInfo {
  /** 本机稳定设备编号。 */
  deviceId: string; // 设备编号。
  /** 当前绑定网卡名称。 */
  selectedInterface: string; // 选中网卡。
  /** 当前生效的本机 IPv4 地址。 */
  localIp: string; // 本机 IP。
  /** 本机局域网服务端口。 */
  servicePort: number; // 服务端口。
  /** UDP 发现服务是否已绑定监听。 */
  udpBound: boolean; // 绑定状态。
  /** UDP 发现监听端口。 */
  udpPort: number; // 发现端口。
  /** 已发现的通讯录设备总数。 */
  totalDevices: number; // 设备总数。
  /** 当前在线或忙碌的设备数。 */
  onlineDevices: number; // 在线设备数。
  /** 诊断生成时间戳（毫秒）。 */
  checkedAt: number; // 诊断时间。
}

/** 局域网设备与本地联系人合并模型（LAN-01 ~ LAN-05）。 */
export interface LanDevice {
  /** 对端稳定设备唯一标识（按设备编号去重，不按 IP 重复建人）。 */
  deviceId: string; // 稳定设备编号。
  /** 对端上报的显示姓名。 */
  displayName: string; // 原始姓名。
  /** 本机维护的联系人备注（远端更新名片时不覆盖，清空恢复原名）。 */
  remark: string; // 本地备注。
  /** 对端上报的所属部门。 */
  department: string; // 部门名称。
  /** 本机维护的自定义分组（非空时优先于远端部门归类）。 */
  localGroup: string; // 本地分组。
  /** 对端主机名。 */
  hostname: string; // 主机名。
  /** 对端应用版本号。 */
  appVersion: string; // 版本号。
  /** 对端最近可用 IPv4 地址。 */
  ip: string; // IP 地址。
  /** 对端局域网服务端口。 */
  port: number; // 服务端口。
  /** 当前在线状态。 */
  status: LanOnlineStatus; // 在线状态。
  /** 是否星标联系人。 */
  starred: boolean; // 星标标记。
  /** 是否已屏蔽。 */
  blocked: boolean; // 屏蔽标记。
  /** 是否为跨网段手动添加设备。 */
  isManual: boolean; // 手动添加标记。
  /** 最近一次发现或心跳响应时间（毫秒）。 */
  lastSeenAt: number; // 最后活跃时间。
  /** 首次入库时间（毫秒）。 */
  createdAt: number; // 创建时间。
  /** 最近更新时间（毫秒）。 */
  updatedAt: number; // 更新时间。
}

/** 手动添加设备请求参数（LAN-04）。 */
export interface AddManualDeviceReqParams {
  /** 目标 IPv4 地址。 */
  ip: string; // 目标地址。
  /** 可选目标端口（默认 3001）。 */
  port?: number; // 目标端口。
  /** 可选初始备注名称。 */
  displayName?: string; // 初始名称。
}

/** 本地联系人维护请求参数（LAN-03）。 */
export interface UpdateLanDeviceMetaReqParams {
  /** 本机备注（传空字符串清空备注并恢复原名）。 */
  remark?: string; // 本地备注。
  /** 本机自定义分组（传空字符串回退默认部门）。 */
  localGroup?: string; // 本地分组。
  /** 星标开关。 */
  starred?: boolean; // 星标状态。
  /** 屏蔽开关。 */
  blocked?: boolean; // 屏蔽状态。
}
