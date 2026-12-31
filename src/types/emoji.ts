/** 本机随包分发的表情图案，不包含网络地址或用户文件路径。 */
export interface LanEmojiItem {
  id: string; // 由资源名称生成的稳定编号，供分类和本机使用统计引用。
  name: string; // 原图名称，同时用于提示文案与可读消息标记。
  file: string; // 固定静态目录内的安全 PNG 文件名。
  category: 'face' | 'symbol'; // 默认脸部/手势或图案/符号快捷分类。
}

/** 纯文本消息拆分后的安全表情片段，禁止包含外部 HTML。 */
export interface LanEmojiSegment {
  text: string; // 原始文本或完整表情标记，复制及资源缺失时仍可读。
  emoji?: LanEmojiItem; // 仅白名单匹配成功时绑定本机资源。
}

/** 当前桌面配置内的表情使用统计，不通过消息协议发送给对端。 */
export interface LanEmojiUsage {
  count: number; // 当前本机累计选择次数，正安全整数。
  lastUsedAt: number; // 最近选择时刻，Unix 毫秒，同次数时优先显示最近使用项。
}
