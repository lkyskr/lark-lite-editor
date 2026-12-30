/** 局域网通讯录纯函数工具：中文拼音首字母提取、多维度搜索匹配与部门树分组（LAN-01）。 */
import type { LanDevice } from '@/types/lan'; // 引入局域网设备模型。

/** 通讯录分类筛选类型（LAN-01）。 */
export type ContactCategoryKey = 'all' | 'starred' | 'online' | 'groups' | 'blocked'; // 全部 / 星标 / 在线 / 群聊 / 已屏蔽。

/** 部门树分组结构。 */
export interface ContactDepartmentGroup {
  /** 部门或本地自定义分组名称。 */
  name: string; // 展示分组名。
  /** 该分组下符合当前条件的联系人列表。 */
  items: LanDevice[]; // 成员列表。
}

/** 汉语拼音首字母排序边界字（覆盖 GB2312 一级汉字 23 个有效声母区间）。 */
const PINYIN_BOUNDARY_CHARS = '阿八嚓哒妸发旮哈讥咔垃痳拏噢妑七呥扨它穵夕丫帀'; // 各拼音字母起始参考汉字。

/** 对应边界字的 23 个声母字母。 */
const PINYIN_INITIALS = 'abcdefghjklmnopqrstwxyz'; // 汉语拼音不含 i/u/v 声母。

/**
 * 提取文本的拼音首字母串（ASCII 字母原样转小写，中文按 zh-CN 排序锚点提取声母）。
 * @param text 输入姓名或部门文本。
 * @returns 小写首字母字符串。
 */
export function extractPinyinInitials(text: string): string {
  const result: string[] = []; // 收集每个字符对应的首字母。
  for (const ch of text.trim()) { // 逐字符扫描。
    if (/[a-zA-Z0-9]/.test(ch)) { // 英文与数字直接保留小写。
      result.push(ch.toLowerCase()); // 推入结果。
      continue; // 处理下一字符。
    }
    if (/[\u4e00-\u9fa5]/.test(ch)) { // 常见汉字区按中文排序位置查找声母。
      let matched = ''; // 命中的声母。
      for (let i = PINYIN_BOUNDARY_CHARS.length - 1; i >= 0; i -= 1) { // 从后向前查找首个 <= 当前字的边界。
        if (ch.localeCompare(PINYIN_BOUNDARY_CHARS[i], 'zh-CN') >= 0) { // 落入该声母区间。
          matched = PINYIN_INITIALS[i]; // 记录对应字母。
          break; // 结束查找。
        }
      }
      if (matched) { // 命中有效声母时加入结果。
        result.push(matched); // 推入声母。
      }
    }
  }
  return result.join(''); // 拼接首字母串。
}

/**
 * 获取联系人在界面上的主展示名称（有本地备注时优先显示备注，清空备注后恢复原名 LAN-03）。
 * @param device 局域网设备对象。
 * @returns 展示名称。
 */
export function getDeviceDisplayTitle(device: LanDevice): string {
  return device.remark.trim() || device.displayName; // 本地备注优先。
}

/**
 * 获取联系人所属的展示分组名（有本地自定义分组时优先，否则回退远端部门 LAN-03）。
 * @param device 局域网设备对象。
 * @returns 分组名称。
 */
export function getDeviceGroupName(device: LanDevice): string {
  return device.localGroup.trim() || device.department.trim() || '默认部门'; // 本地分组优先。
}

/**
 * 判断设备是否命中通讯录分类与多维度搜索关键词（姓名、备注、拼音首字母、主机、部门、分组、IP LAN-01）。
 * @param device 待检查设备。
 * @param category 当前选中的通讯录分类。
 * @param keyword 搜索关键词。
 * @returns 是否匹配。
 */
export function matchesContactFilter(device: LanDevice, category: ContactCategoryKey, keyword: string): boolean {
  if (category === 'blocked') { // 已屏蔽分类仅展示被屏蔽联系人。
    if (!device.blocked) { // 未屏蔽则排除。
      return false; // 不匹配。
    }
  } else { // 其他分类默认排除已屏蔽联系人。
    if (device.blocked) { // 已屏蔽联系人不出现在常规分类。
      return false; // 不匹配。
    }
    if (category === 'starred' && !device.starred) { // 星标分类仅保留星标项。
      return false; // 不匹配。
    }
    if (category === 'online' && device.status === 'offline') { // 在线分类仅保留在线或忙碌项。
      return false; // 不匹配。
    }
  }

  const q = keyword.trim().toLowerCase(); // 规范化关键词。
  if (!q) { // 无关键词时直接通过。
    return true; // 全部命中。
  }
  const fields = [ // 组装全部可检索字段（含原姓名、备注、部门、本地分组、主机、IP 及拼音首字母）。
    device.displayName, // 原姓名（即使设置了备注仍可检索 LAN-03）。
    device.remark, // 本地备注。
    device.department, // 远端部门。
    device.localGroup, // 本地分组。
    device.hostname, // 主机名。
    device.ip, // IP 地址。
    extractPinyinInitials(device.displayName), // 原姓名拼音首字母。
    extractPinyinInitials(device.remark), // 备注拼音首字母。
    extractPinyinInitials(device.department), // 部门拼音首字母。
  ];
  return fields.some((field) => field.toLowerCase().includes(q)); // 任一字段命中即返回真。
}

/**
 * 按部门/自定义分组构建通讯录树结构，保证分组计数与筛选结果严格一致（LAN-01）。
 * @param devices 全量设备列表。
 * @param category 当前分类。
 * @param keyword 搜索关键词。
 * @returns 分组后的部门树数组。
 */
export function buildContactDepartmentTree(
  devices: LanDevice[], // 全量设备。
  category: ContactCategoryKey, // 分类过滤。
  keyword: string, // 搜索词。
): ContactDepartmentGroup[] {
  const groupMap = new Map<string, LanDevice[]>(); // 分组名到成员列表映射。
  for (const device of devices) { // 遍历全量设备。
    if (!matchesContactFilter(device, category, keyword)) { // 跳过不匹配项。
      continue; // 过滤。
    }
    const groupName = getDeviceGroupName(device); // 解析所属分组。
    const bucket = groupMap.get(groupName); // 查找已有分组桶。
    if (bucket) { // 追加到已有分组。
      bucket.push(device); // 入桶。
    } else { // 创建新分组。
      groupMap.set(groupName, [device]); // 初始化分组。
    }
  }
  return Array.from(groupMap.entries()) // 转换为有序数组。
    .sort(([a], [b]) => a.localeCompare(b, 'zh-CN')) // 按中文名称自然排序。
    .map(([name, items]) => ({ name, items })); // 组装分组对象。
}
