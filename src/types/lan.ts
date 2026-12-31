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
  /** 最近发现的文件协议；0 或省略表示未知，上线后重新核验。 */
  fileProto?: number; // 支持离线发送预判。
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
  /** 可选目标端口（默认 41235，即局域网对端收件端口）。 */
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

/** 会话类型枚举（私聊 / 群聊 / 文件传输助手）。 */
export type LanConversationKind = 'dm' | 'group' | 'assistant'; // 会话分类。

/** 消息内容类型枚举。 */
export type LanMessageKind = 'text' | 'file' | 'image' | 'task_card' | 'doc_card' | 'merged' | 'broadcast' | 'nudge'; // 支持的全部消息类型。

/** 消息投递状态枚举。 */
export type LanMessageStatus = 'pending' | 'sending' | 'delivered' | 'waiting_online' | 'failed' | 'recalled'; // 投递状态机。

/** 消息引用上下文摘要（MSG-07）。 */
export interface LanMessageReplyMeta {
  /** 被引用消息编号。 */
  messageId: string; // 原消息 ID。
  /** 原发送人显示名。 */
  senderName: string; // 原发送人。
  /** 原消息文本摘要。 */
  preview: string; // 截取摘要。
}

/** 消息扩展元数据（引用、转发、文件任务、图片标注、任务卡、文档卡等）。 */
export interface LanMessageMeta {
  /** 可选引用回复的原消息摘要。 */
  replyTo?: LanMessageReplyMeta; // 引用上下文。
  /** 是否为转发消息。 */
  forwarded?: boolean; // 转发标记。
  /** 关联的文件传输任务编号（阶段 D）。 */
  transferId?: string; // 传输任务 ID。
  /** 图片数据地址与可选标注文本（阶段 F）。 */
  imageUrl?: string; // 图片访问路径或 DataURL。
  imageCaption?: string; // 图片标注。
  /** 关联的任务编号与标题/完成态（阶段 F）。 */
  taskId?: string; // 任务 ID。
  taskTitle?: string; // 任务标题。
  taskCompleted?: boolean; // 任务完成状态。
  /** 关联的云文档编号、标题与分享模式（阶段 F）。 */
  docId?: string; // 文档 ID。
  docTitle?: string; // 文档标题。
  docShareMode?: 'copy' | 'readonly'; // 副本或只读分享。
  docContentSnapshot?: string; // 副本正文快照。
  /** 合并转发的多条原始记录摘要（阶段 F）。 */
  mergedItems?: Array<{ senderName: string; createdAt: number; preview: string }>; // 保序合并明细。
  /** 提及的成员名称列表（阶段 E）。 */
  mentions?: string[]; // @ 提及列表。
}

/** 局域网会话实体模型（MSG-01 ~ MSG-04）。 */
export interface LanConversation {
  /** 会话唯一编号（dm:<deviceId> / group:<id> / assistant:self）。 */
  id: string; // 会话 ID。
  /** 会话类型。 */
  kind: LanConversationKind; // 私聊 / 群聊 / 助手。
  /** 会话展示标题。 */
  title: string; // 名称。
  /** 私聊对端设备编号（群聊与助手为空）。 */
  peerDeviceId: string | null; // 对端设备 ID。
  /** 群公告文案（群聊专用）。 */
  announcement: string; // 公告。
  /** 群成员设备编号列表（群聊专用）。 */
  memberIds: string[]; // 成员集合。
  /** 群成员版本号（用于阶段 E 变更同步）。 */
  memberVersion: number; // 成员版本。
  /** 是否置顶。 */
  pinned: boolean; // 置顶标记。
  /** 是否免打扰（开启后不计入全局未读角标）。 */
  muted: boolean; // 免打扰标记。
  /** 是否已从会话列表移除（隐藏不删历史）。 */
  hidden: boolean; // 隐藏标记。
  /** 未读消息数。 */
  unreadCount: number; // 未读计数。
  /** 会话独立草稿文本（IN-04）。 */
  draft: string; // 草稿正文。
  /** 历史消息中是否包含文件类消息（用于 MSG-01「文件」分类筛选）。 */
  hasFiles: boolean; // 含文件标记。
  /** 最新一条有效消息预览摘要。 */
  lastMessagePreview: string; // 摘要文本。
  /** 最近活动时间戳（毫秒）。 */
  lastMessageAt: number; // 排序时间。
  /** 创建时间戳（毫秒）。 */
  createdAt: number; // 创建时间。
  /** 更新时间戳（毫秒）。 */
  updatedAt: number; // 更新时间。
}

/** 局域网单条消息实体模型（MSG-05 ~ MSG-11）。 */
export interface LanMessage {
  /** 全局唯一消息编号（接收端按 senderDeviceId + id 去重）。 */
  id: string; // 消息 ID。
  /** 所属会话编号。 */
  conversationId: string; // 会话 ID。
  /** 会话内本地单调递增序号（避免时钟偏差影响排序）。 */
  seq: number; // 本地序号。
  /** 发送方设备编号。 */
  senderDeviceId: string; // 发送者 ID。
  /** 发送方展示名称。 */
  senderName: string; // 发送者姓名。
  /** 是否为本机发送。 */
  isSelf: boolean; // 本人标记。
  /** 消息类型。 */
  kind: LanMessageKind; // 类型。
  /** 消息正文纯文本（已撤回时为空）。 */
  content: string; // 正文文本。
  /** 扩展结构化元数据。 */
  meta: LanMessageMeta; // 扩展字段。
  /** 投递状态。 */
  status: LanMessageStatus; // 状态。
  /** 是否点赞。 */
  liked: boolean; // 点赞态。
  /** 是否收藏。 */
  favorited: boolean; // 收藏态。
  /** 撤回时间戳（毫秒，未撤回为 null）。 */
  recalledAt: number | null; // 撤回时间。
  /** 创建时间戳（毫秒）。 */
  createdAt: number; // 发送时间。
}

/** 发送消息请求参数。 */
export interface SendLanMessageReqParams {
  /** 消息类型，默认 text。 */
  kind?: LanMessageKind; // 消息类型。
  /** 正文内容。 */
  content: string; // 正文。
  /** 可选扩展元数据（引用、图片、卡片等）。 */
  meta?: LanMessageMeta; // 扩展元数据。
}

/** 聊天记录搜索命中结果（MSG-05 / MSG-06）。 */
export interface LanMessageSearchHit {
  /** 命中的消息对象。 */
  message: LanMessage; // 消息实体。
  /** 所属会话标题。 */
  conversationTitle: string; // 会话名称。
  /** 所属会话类型。 */
  conversationKind: LanConversationKind; // 会话类型。
}

/** 文件传输方向枚举（发送 / 接收）。 */
export type LanTransferDirection = 'send' | 'receive'; // 传输方向。

/** 文件传输任务状态机（严格对应阶段 D 文件状态表）。 */
export type LanTransferStatus =
  | 'pending_accept' // 待接收确认。
  | 'transferring' // 传输中。
  | 'paused' // 手动已暂停（上线不自动启动）。
  | 'failed' // 传输失败（重试保留断点进度）。
  | 'waiting_online' // 对方离线等待上线（上线后自动续传）。
  | 'cancelled' // 主动已取消（重试从零计数）。
  | 'rejected' // 已拒绝（终态，无后续操作）。
  | 'completed'; // 已完成。

/** 文件夹传输中的单条子文件相对路径明细（FILE-02）。 */
export interface LanTransferManifestEntry {
  /** 目录标记；省略或 false 表示普通文件，true 时大小为零。 */
  isDirectory?: boolean; // 保留空目录。
  /** 标准化相对路径（禁止绝对路径与 .. 越界）。 */
  relativePath: string; // 相对路径。
  /** 单文件字节大小。 */
  sizeBytes: number; // 文件大小（字节）。
}

/** 局域网文件/文件夹直传任务实体（聊天文件卡与文件中心共用同一 transferId）。 */
export interface LanFileTransfer {
  /** 文件协议版本；历史任务为 0，只能查看或重新选择发送。 */
  fileProto?: number; // 禁止旧任务进入新引擎。
  /** 传输任务全局唯一编号。 */
  id: string; // 任务 ID。
  /** 关联的会话编号（同步文件卡与会话）。 */
  conversationId: string; // 会话 ID。
  /** 对端设备编号（文件传输助手为 null）。 */
  peerDeviceId: string | null; // 对端设备 ID。
  /** 对端展示名称。 */
  peerName: string; // 对方姓名。
  /** 方向（发送 / 接收）。 */
  direction: LanTransferDirection; // 传输方向。
  /** 是否为文件夹打包任务（FILE-02）。 */
  isFolder: boolean; // 目录标记。
  /** 文件名或文件夹名。 */
  name: string; // 展示名称。
  /** 总大小（字节）。 */
  totalBytes: number; // 总字节数。
  /** 已确认连续传输大小（字节，用于断点续传）。 */
  transferredBytes: number; // 已传字节数。
  /** 当前状态机状态。 */
  status: LanTransferStatus; // 传输状态。
  /** 接收端保存路径（默认取 SET-03 saveDir，另存为优先）。 */
  savePath: string; // 目标保存路径。
  /** 文件夹相对路径明细列表（单文件时为空数组）。 */
  manifest: LanTransferManifestEntry[]; // 目录清单。
  /** 失败或异常说明（无异常为空串）。 */
  errorMessage: string; // 失败原因。
  /** 是否收藏（FILE-08）。 */
  favorited: boolean; // 收藏标记。
  /** 创建时间戳（毫秒）。 */
  createdAt: number; // 创建时间。
  /** 更新时间戳（毫秒）。 */
  updatedAt: number; // 更新时间。
}

/** 创建发送/接收文件任务的请求参数（FILE-01 / FILE-02）。 */
export interface CreateLanTransferReqParams {
  /** 桌面宿主授予的短期原文件令牌，HTTP 创建必须提供。 */
  sourceToken?: string; // 不允许页面提交原路径。
  /** 目标会话编号。 */
  conversationId: string; // 所属会话。
  /** 可选对端设备编号。 */
  peerDeviceId?: string | null; // 对端 ID。
  /** 可选对端展示名称。 */
  peerName?: string; // 对端姓名。
  /** 方向，默认 send。 */
  direction?: LanTransferDirection; // 方向。
  /** 是否文件夹。 */
  isFolder?: boolean; // 是否目录。
  /** 文件或文件夹名称。 */
  name: string; // 名称。
  /** 总大小（字节）。 */
  totalBytes: number; // 总字节数。
  /** 可选文件夹子文件相对路径明细。 */
  manifest?: LanTransferManifestEntry[]; // 目录清单。
}

/** 建群请求参数（LAN-07）。 */
export interface CreateLanGroupReqParams {
  /** 群名称（必填）。 */
  title: string; // 群聊名称。
  /** 选中的同事设备编号列表（不含本人，至少 2 位，含本人共 >= 3 人）。 */
  memberIds: string[]; // 同事设备 ID 列表。
  /** 可选初始群公告。 */
  announcement?: string; // 群公告。
}

/** 群管理更新参数（LAN-08）。 */
export interface UpdateLanGroupReqParams {
  /** 新群名。 */
  title?: string; // 群名。
  /** 新群公告。 */
  announcement?: string; // 公告。
  /** 新成员设备编号列表（不含本人，至少保留 1 位同事）。 */
  memberIds?: string[]; // 成员列表。
}

/** 独立群发请求参数（LAN-09）。 */
export interface MassSendReqParams {
  /** 选中的目标同事设备编号列表（至少 1 人）。 */
  recipientDeviceIds: string[]; // 收件人集合。
  /** 通知文本内容（与附件至少提供一项）。 */
  content?: string; // 文本内容。
  /** 可选随附文件元数据（每人生成独立文件传输任务）。 */
  attachment?: { name: string; totalBytes: number }; // 附件信息。
}

/** 局域网广播请求参数（LAN-10）。 */
export interface BroadcastReqParams {
  /** 广播通知正文（必填）。 */
  content: string; // 广播正文。
}

/** 一级导航加号菜单可以发起的现有消息协作动作，不包含群管理或新增功能。 */
export type LanCollabAction = 'create_group' | 'mass_send' | 'broadcast'; // 复用既有建群、群发和广播弹窗。

/** 共享可见范围枚举（FILE-09）。 */
export type LanShareScope = 'all' | 'starred' | 'selected'; // 全部同事 / 仅星标 / 指定设备。

/** 局域网共享文件/目录实体（FILE-09 / FILE-10）。 */
export interface LanFileShare {
  /** 是否为目录；旧共享没有类型信息时为 false。 */
  isFolder: boolean; // 系统选择器确认的实际类型。
  /** 共享唯一编号。 */
  id: string; // 共享 ID。
  /** 发布方设备编号。 */
  ownerDeviceId: string; // 所有者设备 ID。
  /** 发布方展示名称。 */
  ownerName: string; // 所有者姓名。
  /** 共享文件或目录名称。 */
  name: string; // 名称。
  /** 总大小（字节）。 */
  totalBytes: number; // 大小。
  /** 可见范围。 */
  scope: LanShareScope; // 可见范围。
  /** 到期时间戳（毫秒，null 表示长期有效）。 */
  expiresAt: number | null; // 过期时刻。
  /** 是否已撤销。 */
  revoked: boolean; // 撤销状态。
  /** 创建时间（毫秒）。 */
  createdAt: number; // 发布时间。
}

/** 发布共享请求参数（FILE-09）。 */
export interface CreateLanShareReqParams {
  /** 桌面选择器颁发的短期授权；实际发布必须提供。 */
  sourceToken?: string; // 服务端据此读取可信名称、大小和私有源快照。
  /** 仅内部远端元数据兼容入口使用，不能替代本机授权。 */
  name?: string; // 本机发布忽略此值，防止伪造文件名。
  /** 总大小（字节）。 */
  totalBytes?: number; // 大小。
  /** 可见范围，默认 all。 */
  scope?: LanShareScope; // 可见范围。
  /** 有效期（小时），0 或不传表示长期有效。 */
  expireHours?: number; // 有效期小时数。
}
