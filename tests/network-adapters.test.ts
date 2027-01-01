/** 默认网卡排序边界测试，使用合成资料，不启动局域网服务。 */
import assert from 'node:assert/strict'; // 严格比较优先级。
import test from 'node:test'; // 复用现有运行器。
import { adapterPriority } from '../server/services/lan/networkAdapters'; // 验证生产排序规则。
import type { LanNetworkInterface } from '../src/types/lan'; // 复用网卡数据契约。

/** name 为网卡名，address 为合成IPv4，返回排序用网卡摘要。 */
function adapter(name: string, address: string): LanNetworkInterface {
  return { name, address, netmask: '255.255.255.0', broadcast: '192.168.1.255', internal: address === '127.0.0.1' }; // 不打开网络连接。
}
/** 无参数回调，核对物理连接优先、虚拟回退及回环兜底。 */
test('默认网卡优先联网物理网卡并保留离线回退', () => {
  const physical = new Set(['WLAN 3', '自定义有线']); // 模拟操作系统确认的实际连接。
  const wifi = adapter('WLAN 3', '192.168.110.39'); // 已联网Wi-Fi。
  const ethernet = adapter('自定义有线', '10.1.1.8'); // 重命名的有线网卡。
  const tunnel = adapter('Meta', '198.18.0.1'); // 常见代理虚拟网卡。
  const vmware = adapter('VMware Network Adapter VMnet8', '192.168.221.1'); // 虚拟机网卡。
  assert.equal(adapterPriority(wifi, physical), 0); // Wi-Fi连接最高优先。
  assert.equal(adapterPriority(ethernet, physical), 0); // 重命名不影响物理识别。
  assert.ok(adapterPriority(wifi, physical) < adapterPriority(tunnel, physical)); // 代理不能抢占真实局域网。
  assert.ok(adapterPriority(wifi, physical) < adapterPriority(vmware, physical)); // 虚拟机网卡不能抢占。
  assert.ok(adapterPriority(wifi, new Set()) < adapterPriority(tunnel, new Set())); // 系统查询失败仍保守回退。
  assert.ok(adapterPriority(adapter('以太网', '169.254.1.3'), physical) > adapterPriority(vmware, physical)); // 没有有效地址时保留其它可用连接。
  assert.equal(adapterPriority(adapter('Loopback', '127.0.0.1'), physical), 4); // 完全离线可回环兜底。
});
