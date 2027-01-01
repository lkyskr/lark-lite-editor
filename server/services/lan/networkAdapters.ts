/** 读取 Windows 网卡连接状态，为默认选择提供系统物理网卡依据。 */
import childProcess from 'node:child_process'; // 只调用系统自带的只读查询。
import path from 'node:path'; // 定位系统 PowerShell。
import type { LanNetworkInterface } from '../../../src/types/lan'; // 保持现有网卡接口。

let connectedPhysical = new Set<string>(); // 最近一次确认已连接的物理以太网及无线网卡名。
let refreshAt = 0; // 下一次允许读取系统元数据的 Unix 毫秒时刻。
/** 无参数，读取或复用30秒缓存，查询不可用时返回空集合并允许启发式回退。 */
export function readConnectedPhysicalAdapters(): ReadonlySet<string> {
  if (process.platform !== 'win32' || Date.now() < refreshAt) {
    return connectedPhysical; // 非 Windows 不调用系统命令。
  }
  refreshAt = Date.now() + 30_000; // 限制诊断与发现心跳的重复查询。
  connectedPhysical = new Set(); // 不沿用已失效的物理连接。
  try {
    const executable = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'); // 使用固定系统程序路径。
    const output = childProcess.execFileSync(executable, [
      '-NoProfile', '-NonInteractive', '-Command', // 不执行用户配置文件。
      "[Console]::OutputEncoding=[Text.Encoding]::UTF8; ConvertTo-Json -Compress -InputObject @(Get-NetAdapter -ErrorAction Stop | Where-Object { $_.HardwareInterface -and $_.Status -eq 'Up' -and $_.PhysicalMediaType -in @('802.3','Native 802.11','Wireless LAN') } | Select-Object -ExpandProperty Name)", // 仅保留实际连接的以太网或Wi-Fi。
    ], { encoding: 'utf8', windowsHide: true, timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }); // 有界等待并隐藏辅助窗口。
    const names: unknown = JSON.parse(output.replace(/^\uFEFF/, '')); // 系统命令输出属于外部边界。
    if (Array.isArray(names)) {
      for (const name of names) { // name 为候选网卡名。
        if (typeof name === 'string') {
          connectedPhysical.add(name); // 只接受可与操作系统枚举匹配的名称。
        }
      }
    }
  } catch { // PowerShell或网卡提供程序不可用时保持应用可启动。
    connectedPhysical.clear(); // 由下方保守排序回退。
  }
  return connectedPhysical; // 名称仅供当前网卡排序。
}

/** item 为有效IPv4网卡，physical 为已连接物理名称集合，返回默认选择优先级，数值越小越优先。 */
export function adapterPriority(item: LanNetworkInterface, physical: ReadonlySet<string>): number {
  if (physical.has(item.name)) {
    return 0; // 系统确认已联网的物理网卡最高优先。
  }
  if (item.internal) {
    return 4; // 回环只作为最后兜底。
  }
  if (/^(169\.254\.|0\.)/.test(item.address)) {
    return 3; // 自动私有地址通常未取得有效局域网配置。
  }
  if (/virtual|vmware|vbox|hyper-v|vethernet|docker|wsl|tun|tap|vpn|meta|clash|tailscale|zerotier|蓝牙|bluetooth/i.test(item.name)
    || /^198\.(18|19)\./.test(item.address)) {
    return 2; // 元数据不可用时降低常见虚拟网卡与测试网段优先级。
  }
  return 1; // 仍可手动选择其它非回环网卡。
}
