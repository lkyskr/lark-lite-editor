/** 局域网工作台前端 HTTP 接口封装，统一复用 src/api/client.ts 传输层。 */
import { readJson, request } from './client'; // 引入公共请求与响应解析工具。
import type {
  AddManualDeviceReqParams,
  LanDevice,
  LanDiagnosticsResInfo,
  LanNetworkInterface,
  LanSettings,
  UpdateLanDeviceMetaReqParams,
  UpdateLanSettingsReqParams,
} from '@/types/lan'; // 引入共享局域网类型契约。

/**
 * 读取本机局域网工作台完整配置。
 * @returns 当前已持久化的配置对象。
 */
export async function fetchLanSettingsApi(): Promise<LanSettings> {
  const res = await request('/api/lan/settings'); // 发起 GET 请求。
  const data = await readJson<{ settings: LanSettings }>(res, '读取设置失败'); // 解析配置响应。
  return data.settings; // 返回配置对象。
}

/**
 * 保存局域网工作台配置补丁（服务端执行空姓名与数值边界校验）。
 * @param patch 待更新的局部配置字段。
 * @returns 保存后的完整配置对象。
 */
export async function updateLanSettingsApi(patch: UpdateLanSettingsReqParams): Promise<LanSettings> {
  const res = await request('/api/lan/settings', { // 发起 PUT 请求。
    method: 'PUT', // 更新方法。
    body: JSON.stringify(patch), // 序列化补丁。
  });
  const data = await readJson<{ settings: LanSettings }>(res, '保存设置失败'); // 解析最新配置或抛出 400 原因。
  return data.settings; // 返回配置对象。
}

/**
 * 读取本机实时可用 IPv4 网卡列表（SET-02）。
 * @returns 网卡信息数组。
 */
export async function fetchLanInterfacesApi(): Promise<LanNetworkInterface[]> {
  const res = await request('/api/lan/interfaces'); // 发起 GET 请求。
  const data = await readJson<{ interfaces: LanNetworkInterface[] }>(res, '读取本机网卡列表失败'); // 解析响应。
  return data.interfaces; // 返回网卡数组。
}

/**
 * 读取网络与设备诊断摘要（SET-02）。
 * @returns 诊断结果对象。
 */
export async function fetchLanDiagnosticsApi(): Promise<LanDiagnosticsResInfo> {
  const res = await request('/api/lan/diagnostics'); // 发起 GET 请求。
  const data = await readJson<{ diagnostics: LanDiagnosticsResInfo }>(res, '获取网络诊断失败'); // 解析诊断响应。
  return data.diagnostics; // 返回诊断对象。
}

/**
 * 查询通讯录中的全部局域网设备与联系人列表（LAN-01）。
 * @returns 设备对象数组。
 */
export async function fetchLanDevicesApi(): Promise<LanDevice[]> {
  const res = await request('/api/lan/devices'); // 发起 GET 请求。
  const data = await readJson<{ devices: LanDevice[] }>(res, '读取局域网设备列表失败'); // 解析响应。
  return data.devices; // 返回设备列表。
}

/**
 * 触发一次局域网 UDP 扫描并返回最新设备列表（LAN-05）。
 * @returns 扫描统计与最新设备数组。
 */
export async function scanLanDevicesApi(): Promise<{
  summary: { totalDevices: number; onlineDevices: number }; // 扫描后的总数与在线数。
  devices: LanDevice[]; // 最新设备列表。
}> {
  const res = await request('/api/lan/devices/scan', { method: 'POST' }); // 发起 POST 扫描请求。
  return readJson(res, '扫描局域网设备失败'); // 解析响应。
}

/**
 * 手动添加跨网段设备（LAN-04）。
 * @param params 目标 IPv4、端口与可选名称。
 * @returns 新建的设备对象。
 */
export async function addManualLanDeviceApi(params: AddManualDeviceReqParams): Promise<LanDevice> {
  const res = await request('/api/lan/devices/manual', { // 发起 POST 请求。
    method: 'POST', // 创建方法。
    body: JSON.stringify(params), // 序列化地址信息。
  });
  const data = await readJson<{ device: LanDevice }>(res, '手动添加设备失败'); // 解析结果或抛出 400 校验提示。
  return data.device; // 返回新建设备。
}

/**
 * 更新本地联系人备注、自定义分组、星标与屏蔽开关（LAN-03）。
 * @param deviceId 目标设备编号。
 * @param patch 本地维护字段补丁。
 * @returns 更新后的设备对象。
 */
export async function updateLanDeviceMetaApi(
  deviceId: string, // 设备编号。
  patch: UpdateLanDeviceMetaReqParams, // 本地维护补丁。
): Promise<LanDevice> {
  const res = await request(`/api/lan/devices/${encodeURIComponent(deviceId)}`, { // 发起 PUT 请求。
    method: 'PUT', // 更新方法。
    body: JSON.stringify(patch), // 序列化字段。
  });
  const data = await readJson<{ device: LanDevice }>(res, '更新联系人资料失败'); // 解析响应。
  return data.device; // 返回最新设备。
}
