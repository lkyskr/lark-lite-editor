import type { Node } from '@tiptap/pm/model'; // 仅使用不可变的 ProseMirror 节点，保留原有标记与属性。

/** 根据 source 的类型构造可用转换项，返回以菜单文字为键、完整替换节点数组为值的映射。仅构造合法结构，不修改编辑器。 */
export function blockConversions(source: Node): Map<string, Node[]> {
  const choices = new Map<string, Node[]>(); // 每个条目都能在原位置替换单个顶层块。
  const types = source.type.schema.nodes; // 使用当前编辑器实际注册的节点模式。
  const kind = source.type.name; // 当前顶层块类型。
  const body = source.content; // 保留原始富文本片段，包括链接、粗体和嵌套节点。
  const text = kind === 'paragraph' || kind === 'heading'; // 只有普通文本块可以安全切换标题级别。
  const list = kind === 'bulletList' || kind === 'orderedList'; // 两种普通列表共享 listItem 结构。
  const wrapped = kind === 'blockquote' || kind === 'callout'; // 两种容器均可保留完整子块。
  if (text) { // 文本块转换时只替换外层类型。
    const paragraph = types.paragraph.create(null, body); // 列表项的首节点必须是段落。
    if (kind !== 'paragraph') choices.set('正文', [paragraph]); // 标题转回段落。
    for (const level of [1, 2, 3]) { // level 对应当前编辑器支持的三个标题级别。
      if (kind !== 'heading' || source.attrs.level !== level) { // 排除当前级别，避免无效历史。
        choices.set(`标题 ${level}`, [types.heading.create({ level }, body)]); // 仅替换标题级别属性，保留内联内容。
      }
    }
    choices.set('待办列表', [types.taskList.create(null, types.taskItem.create(null, paragraph))]); // 新待办项沿用默认未完成状态。
  }
  if (text || list) { // 仅普通列表和文本块支持无损转换为另一种普通列表。
    const items = list ? body : types.listItem.create(null, types.paragraph.create(null, body)); // 列表直接复用全部子项，保留嵌套层级。
    if (kind !== 'bulletList') choices.set('无序列表', [types.bulletList.create(null, items)]); // 保持列表项顺序。
    if (kind !== 'orderedList') choices.set('有序列表', [types.orderedList.create(null, items)]); // 新有序列表使用默认起始值。
  }
  if (wrapped) choices.set('移除外框', [...body.content]); // 解包时保留每个子块，不拼接成纯文本。
  if (text || list || wrapped || kind === 'taskList') { // 表格、图片、代码等专用块不提供不兼容转换。
    const children = wrapped ? body : source; // 容器间切换时替换外框，其他类型作为完整子节点。
    if (kind !== 'blockquote') choices.set('引用块', [types.blockquote.create(null, children)]); // 保留子块类型与层级。
    if (kind !== 'callout') choices.set('高亮块', [types.callout.create(null, children)]); // 使用高亮块默认主题和图标。
  }
  return choices; // 空映射表示该块没有可用的安全转换。
}
