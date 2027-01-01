import { peerPort, startPeerService, stopPeerService } from './lanPeer'; // 独立接收服务与发现服务共享生命周期。
import { FILE_PROTOCOL, notifyTransfers } from './lanTransferRuntime'; // 文件版本独立于设备发现版本。
/** 局域网网卡枚举与基于 node:dgram 的 UDP 设备发现引擎（SET-02 / LAN-05）。 */
import dgram, { type Socket } from 'node:dgram'; // 引入原生 UDP 套接字实现局域网广播与单播响应。
import os from 'node:os'; // 引入系统网卡与主机信息读取工具。
import { adapterPriority, readConnectedPhysicalAdapters } from './networkAdapters'; // 按实际物理连接优先选择默认网卡。
import type { LanDiagnosticsResInfo, LanNetworkInterface, LanOnlineStatus } from '../../../src/types/lan'; // 引入共享局域网类型。
import { log } from '../../logger'; // 引入脱敏日志记录器。
import { APP_VERSION, getLanSettings, listLanDevices, markStaleDevicesOffline, upsertDiscoveredDevice } from './lanStore'; // 引入应用版本号、设置与设备存储。
import { flushWaitingMessagesForDevice } from './lanMessages'; // 对端重新上线时解除离线等待消息标记（LAN-05）。
import { freezeTransfersForOfflinePeer, resumeTransfersForOnlinePeer } from './lanTransfers'; // 对端重新上线时恢复等待上线的文件传输任务（FILE-07）。

/** 局域网发现协议版本号。 */
const DISCOVERY_PROTOCOL_VERSION = 1; // 协议版本，用于兼容升级。

/** 默认 UDP 发现监听端口。 */
const DEFAULT_UDP_PORT = Number(process.env.LARK_LAN_UDP_PORT || 41234); // 可通过环境变量覆盖端口。
const LOCAL_LAN_TEST = process.env.LARK_LAN_LOCAL_TEST === '1' && ['A', 'B'].includes(process.env.LARK_LAN_TEST_INSTANCE ?? ''); // 仅主进程显式 A/B 测试使用回环发现。
const TEST_PEER_UDP_PORT = Number(process.env.LARK_LAN_TEST_PEER_UDP_PORT || 0); // 另一槽位的固定发现端口，正式模式不使用。

/** 设备心跳离线超时阈值（单位：毫秒）。 */
const DEVICE_OFFLINE_TIMEOUT_MS = LOCAL_LAN_TEST ? 5_000 : 60_000; // 测试端五秒无心跳即离线，正式端仍为六十秒。

/** UDP 发现报文数据结构。 */
interface DiscoveryPacket {
  fileProto?: number; // 文件拉流协议，旧报文缺失时归零。
  /** 协议版本号。 */
  v: number; // 固定版本号。
  /** 报文类型：discover（主动探测）或 announce（单播/广播响应）。 */
  type: 'discover' | 'announce'; // 区分请求与响应。
  /** 发送方稳定设备编号。 */
  deviceId: string; // 用于去重合并。
  /** 发送方显示名称。 */
  displayName: string; // 个人姓名。
  /** 发送方部门。 */
  department: string; // 所属部门。
  /** 发送方主机名。 */
  hostname: string; // 计算机名。
  /** 发送方应用版本号。 */
  appVersion: string; // 应用版本。
  /** 发送方服务端口。 */
  port: number; // 本地服务端口。
  /** 发送方在线状态。 */
  status: LanOnlineStatus; // 在线 / 忙碌。
}

/**
 * 根据 IPv4 地址与子网掩码计算定向广播地址。
 * @param ip 本机 IPv4 地址。
 * @param netmask 子网掩码。
 * @returns 定向广播 IPv4 字符串。
 */
function computeBroadcastAddress(ip: string, netmask: string): string {
  const ipParts = ip.split('.').map(Number); // 拆分 IP 四段。
  const maskParts = netmask.split('.').map(Number); // 拆分掩码四段。
  if (ipParts.length !== 4 || maskParts.length !== 4) { // 非标准 IPv4 时回退受限广播。
    return '255.255.255.255'; // 兜底广播地址。
  }
  const broadcastParts = ipParts.map((octet, index) => { // 按位计算网络位与主机全 1。
    return (octet & maskParts[index]) | (~maskParts[index] & 255); // 生成广播段。
  });
  return broadcastParts.join('.'); // 拼接为点分十进制。
}

/**
 * 枚举当前主机所有可用的 IPv4 网卡（优先返回物理/无线局域网网卡，无外网网卡时附回环兜底）。
 * @returns 网卡列表数组。
 */
export function listIpv4Interfaces(): LanNetworkInterface[] {
  if (LOCAL_LAN_TEST) { // 测试模式的展示和通信使用同一回环网卡。
    return [resolveActiveInterface('')]; // 不显示与实际测试连接无关的网卡地址。
  }
  const rawMap = os.networkInterfaces(); // 读取操作系统网卡字典。
  const externalList: LanNetworkInterface[] = []; // 非回环 IPv4 网卡列表。
  const internalList: LanNetworkInterface[] = []; // 回环网卡兜底列表。

  for (const [name, entries] of Object.entries(rawMap)) { // 遍历所有网卡分组。
    if (!entries) { // 跳过空条目。
      continue; // 继续下一网卡。
    }
    for (const entry of entries) { // 遍历网卡绑定的地址项。
      if (entry.family !== 'IPv4') { // 仅处理 IPv4 协议栈。
        continue; // 跳过 IPv6。
      }
      const item: LanNetworkInterface = { // 组装标准化网卡信息。
        name, // 操作系统网卡名。
        address: entry.address, // IPv4 地址。
        netmask: entry.netmask, // 子网掩码。
        broadcast: entry.internal ? '127.0.0.1' : computeBroadcastAddress(entry.address, entry.netmask), // 计算广播地址。
        internal: entry.internal, // 标记是否回环。
      };
      if (entry.internal) { // 分类存放回环与外部网卡。
        internalList.push(item); // 放入回环兜底。
      } else { // 物理/无线/虚拟局域网网卡。
        externalList.push(item); // 放入外部网卡列表。
      }
    }
  }
  const physical = readConnectedPhysicalAdapters(); // 操作系统确认的已联网物理网卡。
  /** first、second 为有效IPv4项，保持相同优先级的原始系统顺序。 */
  externalList.sort((first, second) => adapterPriority(first, physical) - adapterPriority(second, physical)); // 默认项与设置页展示保持一致。
  return externalList.length > 0 ? externalList : internalList; // 无局域网地址时保留回环兜底。
}

/**
 * 根据当前设置解析生效的本机 IPv4 网卡。
 * @param selectedName 配置中保存的网卡名称。
 * @returns 匹配到的网卡或默认首张可用网卡。
 */
export function resolveActiveInterface(selectedName: string): LanNetworkInterface {
  if (LOCAL_LAN_TEST) { // 测试配置不能通过设置页误切到真实局域网。
    return { // 仅供 A/B 定向发现和文件监听。
      name: '本机双实例测试', // 网络诊断中可辨认的名称。
      address: '127.0.0.1', // 接收服务只监听回环。
      netmask: '255.0.0.0', // 回环网段掩码。
      broadcast: '127.0.0.1', // 实际为另一端的定向单播目标。
      internal: true, // 不向真实网卡发送广播。
    };
  }
  const list = listIpv4Interfaces(); // 读取实时网卡列表。
  const matched = selectedName ? list.find((item) => item.name === selectedName) : undefined; // 优先匹配用户指定网卡。
  return matched ?? list[0] ?? { // 未命中时回退首张网卡或回环兜底。
    name: 'Loopback', // 兜底名称。
    address: '127.0.0.1', // 兜底地址。
    netmask: '255.0.0.0', // 兜底掩码。
    broadcast: '127.0.0.1', // 兜底广播。
    internal: true, // 回环标记。
  };
}

/** UDP 发现套接字句柄。 */
let udpSocket: Socket | null = null; // 未启动时为空。

/** 定期扫描定时器句柄。 */
let scanTimer: ReturnType<typeof setInterval> | null = null; // 停服时统一清理。

/** 当前 UDP 监听绑定状态。 */
let udpBound = false; // 供网络诊断面板展示。

/**
 * 构造当前本机的 UDP 发现报文缓冲区。
 * @param type 报文类型（discover 主动探测 / announce 响应公布）。
 * @returns UTF-8 编码的 JSON 缓冲区。
 */
function buildDiscoveryPacket(type: 'discover' | 'announce'): Buffer {
  const settings = getLanSettings(); // 读取最新本机身份配置。
  const payload: DiscoveryPacket = { // 组装最小必要字段报文。
    fileProto: FILE_PROTOCOL, // 允许曾发现的对端离线发起等待任务。
    v: DISCOVERY_PROTOCOL_VERSION, // 协议版本。
    type, // 报文类型。
    deviceId: settings.deviceId, // 稳定设备编号。
    displayName: settings.displayName, // 显示姓名。
    department: settings.department, // 所属部门。
    hostname: os.hostname(), // 主机名。
    appVersion: APP_VERSION, // 随 package.json 自动同步的当前应用版本。
    port: peerPort, // 服务端口。
    status: settings.status, // 当前状态。
  };
  return Buffer.from(JSON.stringify(payload), 'utf8'); // 转为 UDP 发送缓冲。
}

/**
 * 向所选网卡广播一次局域网设备发现报文，并清理超时离线设备。
 * @returns 本次扫描后的设备总数与在线数。
 */
export function triggerLanScan(): { totalDevices: number; onlineDevices: number } {
  expirePeers(); // 先将长期未响应设备转为离线。
  const settings = getLanSettings(); // 读取当前配置。
  const devices = listLanDevices(); // 读取最新设备快照。
  if (udpSocket && udpBound && settings.status !== 'invisible') { // 隐身状态不主动对外公布在线信息。
    const activeIf = resolveActiveInterface(settings.selectedInterface); // 解析目标网卡。
    const packet = buildDiscoveryPacket('discover'); // 构造探测报文。
    try { // 发送定向广播报文。
      udpSocket.send(packet, LOCAL_LAN_TEST ? TEST_PEER_UDP_PORT : DEFAULT_UDP_PORT, activeIf.broadcast); // 测试模式仅定向探测另一槽位，正式广播不变。
    } catch (err) { // 发送失败记录脱敏日志，不中断服务。
      log('warn', '局域网发现广播发送失败', err); // 记录脱敏告警。
    }
    for (const device of devices) { // 对跨网段手动添加且未屏蔽的设备发送单播探测，帮助其自动上线并同步真实设备编号。
      if (LOCAL_LAN_TEST || !device.isManual || device.blocked) { // 本机测试不探测手工添加的真实设备，正式模式规则不变。
        continue; // 同网段设备已由广播覆盖。
      }
      try { // 单播探测失败不影响其余设备扫描。
        udpSocket.send(packet, DEFAULT_UDP_PORT, device.ip); // 直接向目标跨网段 IP 发送 UDP 探测。
      } catch (err) { // 记录单播探测异常。
        log('warn', '跨网段设备单播探测失败', err); // 脱敏告警。
      }
    }
  }
  const onlineDevices = devices.filter((item) => item.status !== 'offline').length; // 统计在线及忙碌数。
  return { totalDevices: devices.length, onlineDevices }; // 返回统计结果。
}

/**
 * 启动 UDP 局域网设备发现服务（端口被占用时优雅降级，不影响文档与任务模块启动）。
 */
export function startLanDiscovery(): void {
  if (udpSocket) { // 避免重复启动。
    return; // 已在运行。
  }
  startPeerService(resolveActiveInterface(getLanSettings().selectedInterface).address); // 限于本机所选网卡。
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true }); // 创建可复用地址的 IPv4 UDP 套接字。
  udpSocket = socket; // 保存句柄。

  socket.on('error', (err) => { // 监听绑定或收发错误，避免崩溃进程。
    udpBound = false; // 标记未绑定。
    log('warn', '局域网 UDP 发现监听不可用', err); // 记录脱敏告警。
    try { // 安全关闭出错套接字。
      socket.close(); // 释放句柄。
    } catch { // 忽略重复关闭。
      // 静默忽略。
    }
    if (udpSocket === socket) { // 清理全局句柄引用。
      udpSocket = null; // 置空。
    }
  });

  socket.on('message', (msg, rinfo) => { // 收到局域网发现报文时去重合并设备。
    if (LOCAL_LAN_TEST && (rinfo.address !== '127.0.0.1' || rinfo.port !== TEST_PEER_UDP_PORT)) { // 测试通讯录只允许另一测试槽位报文进入。
      return; // 不混入正式设备或其他本机服务。
    }
    try { // 容错解析外部 UDP 数据包。
      const packet = JSON.parse(msg.toString('utf8')) as Partial<DiscoveryPacket>; // 解析 JSON。
      if (packet.v !== DISCOVERY_PROTOCOL_VERSION || !packet.deviceId || !packet.displayName) { // 忽略协议不符报文。
        return; // 丢弃无效包。
      }
      const self = getLanSettings(); // 读取本机身份。
      if (packet.deviceId === self.deviceId) { // 忽略本机自身发出的回环广播。
        return; // 不将自己加入联系人。
      }
      if (packet.status === 'invisible') { // 忽略隐身设备广播。
        return; // 尊重隐身设置。
      }
      upsertDiscoveredDevice({ // 按稳定 deviceId 合并设备信息。
        deviceId: packet.deviceId, // 对端设备编号。
        displayName: packet.displayName, // 显示姓名。
        department: packet.department, // 部门。
        hostname: packet.hostname, // 主机名。
        appVersion: packet.appVersion, // 版本。
        fileProto: packet.fileProto, // 传递缺失值，防止沿用旧支持记录。
        ip: rinfo.address, // 使用真实来源 IPv4 地址。
        port: packet.port, // 端口。
        status: packet.status === 'busy' ? 'busy' : 'online', // 状态归一化。
      });
      flushWaitingMessagesForDevice(packet.deviceId); // 设备上线后解除其私聊中等待上线消息标记（LAN-05）。
      resumeTransfersForOnlinePeer(packet.deviceId); // 设备上线后自动续传等待上线的文件任务，不触碰手动暂停项（FILE-07）。
      notifyTransfers(); // 状态落库后立即唤醒队列。
      if (packet.type === 'discover' && self.status !== 'invisible') { // 收到探测请求且本机未隐身时单播回复。
        const reply = buildDiscoveryPacket('announce'); // 构造单播响应报文。
        socket.send(reply, rinfo.port, rinfo.address); // 单播返回给请求方。
      }
    } catch { // 忽略格式损坏的第三方局域网广播包。
      // 静默忽略非法报文。
    }
  });

  socket.bind({ // 测试端只在回环接收，正式端仍使用系统通配地址。
    port: DEFAULT_UDP_PORT, // 当前实例独立的 UDP 发现端口。
    address: LOCAL_LAN_TEST ? '127.0.0.1' : '0.0.0.0', // 防止双实例测试向局域网暴露发现服务。
  }, () => { // 无参数回调；绑定后首次扫描并启动原有心跳生命周期。
    udpBound = true; // 标记绑定成功。
    try { // 开启套接字广播权限。
      socket.setBroadcast(true); // 允许向定向广播地址发包。
    } catch { // 某些沙箱环境不支持广播时仅保留单播。
      // 静默降级。
    }
    const settings = getLanSettings(); // 读取自动发现配置。
    if (settings.autoDiscover) { // 开启自动发现时立即执行首轮扫描。
      triggerLanScan(); // 触发首次扫描。
    }
    const intervalMs = LOCAL_LAN_TEST ? 1000 : Math.max(5, settings.scanIntervalSec) * 1000; // 本机一秒定向探测，正式设置不变。
    scanTimer = setInterval(() => { // 定期刷新发现与离线状态。
      const latest = getLanSettings(); // 动态读取最新开关。
      if (latest.autoDiscover) { // 仅开启自动发现时定期扫描。
        triggerLanScan(); // 执行周期扫描。
      } else { // 未开启自动发现时仍清理超时离线设备。
        expirePeers(); // 更新离线状态。
      }
    }, intervalMs);
  });
}

/**
 * 停止 UDP 局域网设备发现服务并释放定时器与套接字。
 */
export function stopLanDiscovery(): void {
  stopPeerService(); // 同步释放独立收件服务。
  if (scanTimer !== null) { // 清理扫描定时器。
    clearInterval(scanTimer); // 停止周期回调。
    scanTimer = null; // 置空句柄。
  }
  if (udpSocket !== null) { // 关闭 UDP 套接字。
    try { // 容错关闭。
      udpSocket.close(); // 释放端口。
    } catch { // 忽略已关闭状态。
      // 静默忽略。
    }
    udpSocket = null; // 置空句柄。
  }
  udpBound = false; // 重置绑定标记。
}

/** 无参数；返回发现服务是否已启动，供整库恢复仅重启原先活动的服务。 */
export function isLanDiscoveryRunning(): boolean {
  return udpSocket !== null; // 不因测试初始化数据库而新启网络监听。
}

/**
 * 采集当前局域网工作台网络与设备诊断摘要（SET-02）。
 * @returns 诊断响应对象。
 */
export function getLanDiagnostics(): LanDiagnosticsResInfo {
  const settings = getLanSettings(); // 读取当前配置。
  const activeIf = resolveActiveInterface(settings.selectedInterface); // 解析生效网卡。
  const devices = listLanDevices(); // 读取设备列表。
  const onlineDevices = devices.filter((item) => item.status !== 'offline').length; // 计算在线设备数。
  return { // 返回完整诊断信息。
    deviceId: settings.deviceId, // 稳定设备编号。
    selectedInterface: activeIf.name, // 生效网卡名。
    localIp: activeIf.address, // 生效本机 IPv4。
    servicePort: Number(process.env.API_PORT || 3001), // 本地服务端口。
    udpBound, // UDP 发现监听状态。
    udpPort: DEFAULT_UDP_PORT, // UDP 端口。
    totalDevices: devices.length, // 通讯录设备总数。
    onlineDevices, // 在线设备数。
    checkedAt: Date.now(), // 诊断时间戳。
  };
}

/** 无参更新超时设备并冻结对应传输，不改变手动暂停任务，数据库异常交上层处理。 */
function expirePeers(): void {
  if (markStaleDevicesOffline(DEVICE_OFFLINE_TIMEOUT_MS)) { // 仅设备刚离线时执行。
    for (const device of listLanDevices()) { // device 为清理后的通讯录记录。
      if (device.status === 'offline') { // 只冻结离线对端。
        freezeTransfersForOfflinePeer(device.deviceId); // 保留断点。
      }
    }
  }
}
