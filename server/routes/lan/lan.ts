import { notifyTransfers } from '../../services/lan/lanTransferRuntime'; // 隐身/屏蔽立即应用到已有文件流。
import { stopFileTransfers } from '../../services/lan/lanFileTransport'; // 重建网卡前等待旧流关闭。
import { execFile } from 'node:child_process'; // 仅运行固定的 Windows 文件夹选择器，不拼接用户输入。
/** 局域网工作台设置、网卡诊断与设备通讯录 HTTP 路由（SET-01~06 / LAN-01~05）。 */
import { Router, type Request, type Response } from 'express'; // 引入独立路由容器与请求响应类型。
import { log } from '../../logger'; // 统一记录脱敏服务端异常。
import { getLanDiagnostics, listIpv4Interfaces, startLanDiscovery, stopLanDiscovery, triggerLanScan } from '../../services/lan/lanNetwork'; // 引入网卡、发现与诊断服务。
import {
  addManualDevice,
  getLanSettings,
  LanValidationError,
  listLanDevices,
  updateLanSettings,
  updateLocalDeviceMeta,
} from '../../services/lan/lanStore'; // 引入设置与设备持久化服务。
import type {
  AddManualDeviceReqParams,
  UpdateLanDeviceMetaReqParams,
  UpdateLanSettingsReqParams,
} from '../../../src/types/lan'; // 引入共享请求契约。

/** 局域网设置与设备路由实例，由 server/index.ts 统一挂载。 */
export const lanRouter = Router(); // 导出路由供服务入口装配。

/** 本机浏览器请求原生目录选择。req 为请求，res 返回所选绝对路径，取消返回空串，系统异常返回错误。 */
lanRouter.post('/api/lan/folder-picker', (req: Request, res: Response) => {
  const origin = req.get('origin') ?? ''; // 取浏览器真实来源，限制为本机页面。
  if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) || req.get('x-folder-picker') !== 'local') { // 拦截外部页面的表单请求。
    res.sendStatus(403); // 未经本机用户操作不得弹窗。
    return; // 停止处理。
  }
  if (process.platform !== 'win32') { // 本机网页无法直接取得其他平台的绝对目录路径。
    res.status(400).json({ error: '请使用桌面客户端选择本机文件夹' }); // 提供支持的操作方式。
    return; // 避免调用不存在的系统工具。
  }
  const picker = [ // 固定脚本仅负责打开置顶原生目录选择框，所选内容只通过标准输出返回。
    'Add-Type -AssemblyName System.Windows.Forms', // 加载系统自带目录对话框。
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8', // 中文目录使用统一编码。
    '$owner = New-Object System.Windows.Forms.Form', // 创建不可见置顶宿主窗体，防止对话框被浏览器遮挡在后台。
    '$owner.TopMost = $true', // 强制对话框位于前台可见。
    '$picker = New-Object System.Windows.Forms.FolderBrowserDialog', // 创建本次选择器。
    '$picker.Description = "请选择文件默认接收目录"', // 提供清晰中文引导文案。
    'try { if ($picker.ShowDialog($owner) -eq "OK") { [Console]::Write($picker.SelectedPath) } } finally { $picker.Dispose(); $owner.Dispose() }', // 确认时输出路径并释放窗体资源。
  ].join('; '); // 各条固定命令按顺序运行。
  // error 为系统异常或超时，stdout 为本机用户所选目录，回调只发送一次响应。
  execFile('powershell.exe', ['-NoProfile', '-STA', '-Command', picker], { windowsHide: true, timeout: 120000 }, (error, stdout) => {
    if (error) { // 区分超时与系统组件异常并记录脱敏日志。
      log('warn', '打开系统文件夹选择器失败', error); // 脱敏记录原因。
      const timedOut = Boolean((error as { killed?: boolean }).killed); // 判断是否因等待超时被系统终止。
      res.status(timedOut ? 408 : 500).json({ error: timedOut ? '文件夹选择超时，请重试' : '无法打开系统文件夹选择器' }); // 不暴露内部命令细节。
      return; // 不再返回路径。
    }
    res.json({ folder: stdout.trim() }); // 取消时返回空字符串。
  });
});

/** GET /api/lan/settings：读取本机局域网工作台完整配置。 */
lanRouter.get('/api/lan/settings', (_req: Request, res: Response) => {
  try { // 读取配置并返回 JSON。
    res.json({ settings: getLanSettings() }); // 返回最新配置对象。
  } catch (err) { // 意外异常记录脱敏日志。
    log('error', '读取局域网设置失败', err); // 记录错误。
    res.status(500).json({ error: '读取局域网设置失败' }); // 返回 500。
  }
});

/** PUT /api/lan/settings：局部更新局域网配置并执行空姓名与数值边界校验（SET-01 / SET-06）。 */
lanRouter.put('/api/lan/settings', async (req: Request, res: Response) => {
  try { // 校验并持久化配置。
    const patch = (req.body ?? {}) as UpdateLanSettingsReqParams; // 读取请求体补丁。
    const previous = getLanSettings(); // 保留保存前的监听参数。
    const settings = updateLanSettings(patch); // 校验不通过抛出 LanValidationError。
    notifyTransfers(); // 隐身和限速变更不等待半秒轮询。
    if (previous.selectedInterface !== settings.selectedInterface || previous.scanIntervalSec !== settings.scanIntervalSec || previous.autoDiscover !== settings.autoDiscover) { // 仅网络参数变化时重建监听。
      stopLanDiscovery(); // 关闭原网卡和定时器。
      await stopFileTransfers(); // 旧文件句柄关闭后再启动新网卡。
      startLanDiscovery(); // 按已保存配置启动发现与接收服务。
    }
    res.json({ settings }); // 返回保存后的完整配置。
  } catch (err) { // 区分 400 校验错误与 500 内部异常。
    if (err instanceof LanValidationError) { // 返回明确中文校验提示。
      res.status(400).json({ error: err.message }); // 保留上次已保存值。
      return; // 终止处理。
    }
    log('error', '保存局域网设置失败', err); // 记录脱敏异常。
    res.status(500).json({ error: '保存局域网设置失败' }); // 返回 500。
  }
});

/** GET /api/lan/interfaces：读取本机实时 IPv4 网卡列表（SET-02）。 */
lanRouter.get('/api/lan/interfaces', (_req: Request, res: Response) => {
  try { // 枚举系统网卡。
    res.json({ interfaces: listIpv4Interfaces() }); // 返回网卡数组。
  } catch (err) { // 异常处理。
    log('error', '枚举本机网卡失败', err); // 记录脱敏日志。
    res.status(500).json({ error: '枚举本机网卡失败' }); // 返回 500。
  }
});

/** GET /api/lan/diagnostics：获取网络与设备诊断摘要（SET-02）。 */
lanRouter.get('/api/lan/diagnostics', (_req: Request, res: Response) => {
  try { // 采集实时诊断信息。
    res.json({ diagnostics: getLanDiagnostics() }); // 返回诊断摘要。
  } catch (err) { // 异常处理。
    log('error', '获取网络诊断失败', err); // 记录脱敏日志。
    res.status(500).json({ error: '获取网络诊断失败' }); // 返回 500。
  }
});

/** GET /api/lan/devices：查询全部已发现与手动添加的局域网设备列表（LAN-01）。 */
lanRouter.get('/api/lan/devices', (_req: Request, res: Response) => {
  try { // 查询通讯录设备列表。
    res.json({ devices: listLanDevices() }); // 返回设备数组。
  } catch (err) { // 异常处理。
    log('error', '查询局域网设备失败', err); // 记录脱敏日志。
    res.status(500).json({ error: '查询局域网设备失败' }); // 返回 500。
  }
});

/** POST /api/lan/devices/scan：触发一次局域网 UDP 设备发现扫描并返回最新设备列表（LAN-05）。 */
lanRouter.post('/api/lan/devices/scan', (_req: Request, res: Response) => {
  try { // 执行扫描并拉取最新列表。
    const summary = triggerLanScan(); // 触发 UDP 广播探测并更新离线超时。
    res.json({ summary, devices: listLanDevices() }); // 返回统计与完整列表。
  } catch (err) { // 异常处理。
    log('error', '扫描局域网设备失败', err); // 记录脱敏日志。
    res.status(500).json({ error: '扫描局域网设备失败' }); // 返回 500。
  }
});

/** POST /api/lan/devices/manual：手动添加跨网段设备（拦截非法 IP、本机地址与重复地址 LAN-04）。 */
lanRouter.post('/api/lan/devices/manual', (req: Request, res: Response) => {
  try { // 收集本机 IP 集合并执行校验入库。
    const body = (req.body ?? {}) as AddManualDeviceReqParams; // 读取请求体。
    const localIpSet = new Set(listIpv4Interfaces().map((item) => item.address)); // 收集本机所有 IPv4 地址。
    const device = addManualDevice(body, localIpSet); // 校验并入库。
    res.status(201).json({ device }); // 返回 201 与新建设备。
  } catch (err) { // 区分 400 校验错误与 500 内部异常。
    if (err instanceof LanValidationError) { // 非法/本机/重复地址返回 400。
      res.status(400).json({ error: err.message }); // 返回可读原因。
      return; // 终止处理。
    }
    log('error', '手动添加设备失败', err); // 记录脱敏日志。
    res.status(500).json({ error: '手动添加设备失败' }); // 返回 500。
  }
});

/** PUT /api/lan/devices/:id：维护本地联系人备注、自定义分组、星标与屏蔽开关（LAN-03）。 */
lanRouter.put('/api/lan/devices/:id', (req: Request, res: Response) => {
  try { // 更新本地联系人元数据。
    const deviceId = String(req.params.id); // 读取目标设备编号。
    const patch = (req.body ?? {}) as UpdateLanDeviceMetaReqParams; // 读取更新字段。
    const updated = updateLocalDeviceMeta(deviceId, patch); // 提交更新。
    notifyTransfers(); // 屏蔽已有连接时立即中止文件流。
    if (!updated) { // 目标不存在返回 404。
      res.status(404).json({ error: '目标设备不存在' }); // 返回 404。
      return; // 终止处理。
    }
    res.json({ device: updated }); // 返回更新后的设备。
  } catch (err) { // 异常处理。
    log('error', '更新联系人资料失败', err); // 记录脱敏日志。
    res.status(500).json({ error: '更新联系人资料失败' }); // 返回 500。
  }
});
