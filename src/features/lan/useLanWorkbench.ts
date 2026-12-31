/** 局域网工作台状态与操作 Hook：统一维护本机身份配置、网卡诊断与局域网设备通讯录（阶段 B）。 */
import { computed, ref } from 'vue'; // 引入响应式与计算属性工具。
import {
  addManualLanDeviceApi,
  fetchLanDevicesApi,
  fetchLanDiagnosticsApi,
  fetchLanInterfacesApi,
  fetchLanSettingsApi,
  scanLanDevicesApi,
  updateLanDeviceMetaApi,
  updateLanSettingsApi,
} from '@/api/lanApi'; // 引入局域网领域 API。
import type {
  AddManualDeviceReqParams,
  LanDevice,
  LanDiagnosticsResInfo,
  LanNetworkInterface,
  LanSettings,
  UpdateLanDeviceMetaReqParams,
  UpdateLanSettingsReqParams,
} from '@/types/lan'; // 引入共享局域网类型。
import { showMessage } from '@/utils/ui/message'; // 引入轻量消息提示胶囊。

/**
 * 创建局域网工作台核心状态与业务操作管理器（由 App.vue 持有，跨模块共享）。
 * @returns 设置、网卡、诊断、设备列表及对应显式操作方法。
 */
export function useLanWorkbench() {
  // 本机局域网工作台持久化配置。
  const lanSettings = ref<LanSettings | null>(null); // 首屏加载前为空。

  // 本机实时 IPv4 网卡列表。
  const interfaceList = ref<LanNetworkInterface[]>([]); // 由后端 os.networkInterfaces() 提供。

  // 最近一次网络诊断结果。
  const diagnostics = ref<LanDiagnosticsResInfo | null>(null); // 打开诊断或刷新时填充。

  // 全量已发现与手动添加的局域网设备/联系人列表。
  const deviceList = ref<LanDevice[]>([]); // 按星标、在线与活跃时间排序。

  // 是否正在保存设置。
  const settingsSaving = ref(false); // 任一设置请求正在持久化时为真。
  let settingsSaveQueue = Promise.resolve(true); // 跨设置页面生命周期串行提交，后续修改不会因忙碌而丢弃。
  let settingsSaveCount = 0; // 尚未结束的设置请求数量，包含等待队列，供全局离开保护使用。

  // 是否正在执行局域网扫描。
  const scanLoading = ref(false); // 扫描按钮加载态。

  // 当前生效的本机 IPv4 地址（联动选中网卡与消息侧栏展示 SET-02）。
  const activeLocalIp = computed<string>(() => {
    const selectedName = lanSettings.value?.selectedInterface ?? ''; // 读取已选网卡名。
    const matched = selectedName
      ? interfaceList.value.find((item) => item.name === selectedName) // 优先匹配选定网卡。
      : undefined;
    return matched?.address ?? interfaceList.value[0]?.address ?? '127.0.0.1'; // 兜底首张可用网卡或回环地址。
  });

  // 当前在线或忙碌设备总数。
  const onlineDeviceCount = computed<number>(() => {
    return deviceList.value.filter((item) => item.status !== 'offline' && !item.blocked).length; // 统计可用在线设备数。
  });

  /**
   * 显式替换设备列表状态。
   * @param nextList 最新设备数组。
   */
  function setDeviceList(nextList: LanDevice[]): void {
    deviceList.value = nextList; // 通过显式方法更新列表。
  }

  /**
   * 首屏或手动刷新局域网配置、网卡列表与设备通讯录。
   */
  async function initLanWorkbench(): Promise<void> {
    try { // 并行拉取配置、网卡与设备列表。
      const [settingsRes, interfacesRes, devicesRes] = await Promise.all([
        fetchLanSettingsApi(), // 拉取配置。
        fetchLanInterfacesApi(), // 拉取网卡列表。
        fetchLanDevicesApi(), // 拉取通讯录设备。
      ]);
      lanSettings.value = settingsRes; // 更新配置。
      interfaceList.value = interfacesRes; // 更新网卡列表。
      deviceList.value = devicesRes; // 更新设备列表。
    } catch (err) { // 局域网初始化失败不阻断文档和任务主流程。
      console.error('初始化局域网工作台失败:', err); // 打印调试日志。
    }
  }

  /**
   * 提交局域网设置更新补丁，服务端校验不通过时提示错误并保持旧值不变（SET-01 ~ SET-06）。
   * @param patch 待保存的配置补丁。
   * @returns 保存是否成功。
   */
  function saveLanSettings(patch: UpdateLanSettingsReqParams): Promise<boolean> {
    const snapshot = { ...patch }; // 固定本次补丁，调用方后续编辑不改变排队内容。
    settingsSaveCount += 1; // 调用时立即登记，避免排队微任务尚未启动就关闭窗口。
    settingsSaving.value = true; // 队列中还有请求即属于尚未保存完成。
    /** 无参数队列回调；前一请求结束后保存本次快照，返回是否持久化成功。 */
    settingsSaveQueue = settingsSaveQueue.then(() => persistLanSettings(snapshot)); // 成败均返回布尔值，失败不阻断下一请求。
    return settingsSaveQueue; // 调用方可以等待自身修改实际完成。
  }

  /** patch 为排队后的独立设置补丁；返回成功标记，更新全局设置和加载态，失败保留旧配置并提示。 */
  async function persistLanSettings(patch: UpdateLanSettingsReqParams): Promise<boolean> {
    try { // 调用后端校验并持久化。
      const saved = await updateLanSettingsApi(patch); // 写入 SQLite。
      lanSettings.value = saved; // 同步最新配置。
      return true; // 返回成功标记。
    } catch (err) { // 校验失败或网络异常提示一次明确原因。
      showMessage(err instanceof Error ? err.message : '保存设置失败', 'error'); // 展示可读原因。
      return false; // 返回失败标记，调用方据此保留原值或表单。
    } finally { // 释放保存态。
      settingsSaveCount -= 1; // 当前请求成功或失败都离开队列。
      settingsSaving.value = settingsSaveCount > 0; // 等待中的后续请求仍需要全局关闭保护。
    }
  }

  /**
   * 刷新本机网卡列表与网络诊断信息（SET-02）。
   */
  async function refreshDiagnostics(): Promise<void> {
    try { // 并行拉取最新网卡与诊断摘要。
      const [interfacesRes, diagRes] = await Promise.all([
        fetchLanInterfacesApi(), // 刷新网卡。
        fetchLanDiagnosticsApi(), // 刷新诊断。
      ]);
      interfaceList.value = interfacesRes; // 更新网卡列表。
      diagnostics.value = diagRes; // 更新诊断对象。
    } catch (err) { // 异常处理。
      showMessage(err instanceof Error ? err.message : '获取网络诊断失败', 'error'); // 提示错误。
    }
  }

  /**
   * 触发局域网 UDP 设备发现扫描并刷新通讯录列表（LAN-05）。
   */
  async function scanDevices(): Promise<void> {
    if (scanLoading.value) { // 防重复扫描。
      return; // 忽略重入。
    }
    scanLoading.value = true; // 开启扫描加载态。
    try { // 发起扫描请求。
      const result = await scanLanDevicesApi(); // 广播发现并更新列表。
      setDeviceList(result.devices); // 同步设备列表。
      showMessage(`扫描完成：共 ${result.summary.totalDevices} 台设备，当前在线 ${result.summary.onlineDevices} 台`, 'success'); // 展示扫描结果。
    } catch (err) { // 异常处理。
      showMessage(err instanceof Error ? err.message : '扫描设备失败', 'error'); // 提示失败原因。
    } finally { // 释放扫描态。
      scanLoading.value = false; // 关闭加载态。
    }
  }

  /**
   * 手动添加跨网段设备，校验失败时展示明确提示（LAN-04）。
   * @param params 目标 IPv4、端口与可选名称。
   * @returns 成功时返回新建设备对象，失败返回 null。
   */
  async function addManualDevice(params: AddManualDeviceReqParams): Promise<LanDevice | null> {
    try { // 提交后端校验与入库。
      const created = await addManualLanDeviceApi(params); // 写入新设备。
      deviceList.value = [created, ...deviceList.value.filter((item) => item.deviceId !== created.deviceId)]; // 去重插入顶部。
      showMessage(`已添加跨网段设备 ${created.ip}`, 'success'); // 成功提示。
      return created; // 返回新建设备以便打开名片。
    } catch (err) { // 拦截非法/本机/重复地址并提示。
      showMessage(err instanceof Error ? err.message : '添加设备失败', 'error'); // 提示具体校验原因。
      return null; // 返回空表示未新增。
    }
  }

  /**
   * 更新本地联系人备注、自定义分组、星标或屏蔽状态（LAN-03）。
   * @param deviceId 目标设备编号。
   * @param patch 本地维护字段补丁。
   * @returns 更新后的设备对象或 null。
   */
  async function updateDeviceMeta(deviceId: string, patch: UpdateLanDeviceMetaReqParams): Promise<LanDevice | null> {
    try { // 提交后端持久化。
      const updated = await updateLanDeviceMetaApi(deviceId, patch); // 写入本地维护字段。
      deviceList.value = deviceList.value.map((item) => (item.deviceId === updated.deviceId ? updated : item)); // 同步内存列表。
      showMessage('联系人资料已更新', 'success'); // 成功反馈。
      return updated; // 返回最新对象。
    } catch (err) { // 异常处理。
      showMessage(err instanceof Error ? err.message : '更新联系人资料失败', 'error'); // 错误提示。
      return null; // 返回空。
    }
  }

  return {
    lanSettings, // 本机配置状态。
    interfaceList, // 本机网卡列表。
    diagnostics, // 网络诊断摘要。
    deviceList, // 通讯录设备列表。
    settingsSaving, // 保存加载态。
    scanLoading, // 扫描加载态。
    activeLocalIp, // 当前生效本机 IP。
    onlineDeviceCount, // 在线设备数。
    // 无参异步同步广播后陆续到达的设备，保留并发修改，失败时沿用上次结果。
    async refreshDevices(): Promise<void> {
      const before = deviceList.value; // 记录本轮开始时的设备快照。
      try { // 网络暂不可用时交给下一轮重试。
        const next = await fetchLanDevicesApi(); // 仅读取本机设备缓存，不广播。
        if (before === deviceList.value) setDeviceList(next); // 避免覆盖手动添加或编辑结果。
      } catch { // 后台轮询失败无需连续弹窗。
        return; // 保留当前设备。
      }
    },
    setDeviceList, // 显式更新设备列表方法。
    initLanWorkbench, // 初始化加载方法。
    saveLanSettings, // 保存设置方法。
    refreshDiagnostics, // 刷新诊断方法。
    scanDevices, // 主动扫描方法。
    addManualDevice, // 手动添加跨网段设备方法。
    updateDeviceMeta, // 维护本地联系人资料方法。
  };
}
