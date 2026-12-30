/** Q09 长文档大纲提取与字数统计优化工具：通过子树剪枝、快照比对与零分配计数降低高频输入开销。 */
import type { OutlineHeading } from '../../../types/document'; // 复用大纲标题结构类型。

/** 最小文档树节点抽象，兼容 ProseMirror Node 与离线基准测试样本。 */
export interface HeadingWalkNode {
  type: { name: string }; // 节点类型名称。
  attrs?: Record<string, unknown>; // 节点属性（标题节点包含 level）。
  textContent: string; // 节点纯文本内容。
  descendants: (callback: (node: HeadingWalkNode, pos: number) => boolean | void) => void; // ProseMirror 风格深度遍历器。
}

/** 不会嵌套大纲标题的叶子或富内容容器节点集合，遍历时直接剪枝跳过其内部子节点。 */
const PRUNABLE_NODE_TYPES = new Set<string>([
  'paragraph', // 普通段落内不会包含标题块。
  'codeBlock', // 代码块内不提取标题。
  'table', // 表格单元格内不作为文档主大纲。
  'bulletList', // 无序列表不计入顶层大纲。
  'orderedList', // 有序列表不计入顶层大纲。
  'taskList', // 待办列表不计入顶层大纲。
  'horizontalRule', // 分割线无子节点。
  'image', // 图片无子节点。
]);

/** 通过子树剪枝提取一至三级标题大纲，避免深入长段落、大表格与代码块内部节点。 */
export function extractHeadingsFast(doc: HeadingWalkNode): OutlineHeading[] {
  const list: OutlineHeading[] = []; // 存放提取的大纲条目。
  doc.descendants((node, pos) => { // 遍历文档节点树。
    const typeName = node.type.name; // 读取当前节点类型名。
    if (typeName === 'heading') { // 命中标题节点。
      const rawLevel = Number(node.attrs?.level ?? 0); // 读取标题级别。
      if (rawLevel >= 1 && rawLevel <= 3) { // 仅收录一至三级标题。
        list.push({ // 推入大纲列表。
          id: `heading_${pos}_${rawLevel}`, // 位置与级别组成的稳定标识。
          text: node.textContent.trim() || '无标题章节', // 标题文字兜底。
          level: rawLevel, // 标题级别。
          pos, // 文档内定位偏移。
        });
      }
      return false; // 标题内部只有行内文本节点，无需继续向下遍历。
    }
    if (PRUNABLE_NODE_TYPES.has(typeName)) { // 命中不含标题的容器节点。
      return false; // 直接剪枝跳过整个子树。
    }
    return true; // 引用块、提示块等容器继续深入。
  });
  return list; // 返回大纲数组。
}

/** 浅比较两份大纲列表 prev 与 next 是否完全一致，一致时可跳过上层大纲面板重绘。 */
export function isSameOutline(prev: OutlineHeading[], next: OutlineHeading[]): boolean {
  if (prev.length !== next.length) { // 条目数量不同直接返回否。
    return false; // 需要刷新。
  }
  for (let index = 0; index < prev.length; index += 1) { // 逐项比对关键字段。
    const left = prev[index]; // 旧条目。
    const right = next[index]; // 新条目。
    if (left.id !== right.id || left.text !== right.text || left.level !== right.level || left.pos !== right.pos) { // 任一字段变化。
      return false; // 需要刷新。
    }
  }
  return true; // 大纲内容与位置均未变化。
}

/** 单次线性扫描统计 text 中的非空白字符数，避免正则替换分配整篇临时字符串。 */
export function countNonWhitespaceChars(text: string): number {
  let count = 0; // 非空白字符累计器。
  for (let index = 0; index < text.length; index += 1) { // 逐码元扫描。
    const code = text.charCodeAt(index); // 读取当前 UTF-16 码元。
    if (
      code !== 32 // 普通空格。
      && code !== 9 // 水平制表符 \t。
      && code !== 10 // 换行符 \n。
      && code !== 13 // 回车符 \r。
      && code !== 12 // 换页符 \f。
      && code !== 11 // 垂直制表符 \v。
      && code !== 160 // 不换行空格 &nbsp;。
      && code !== 12288 // 中文全角空格。
    ) {
      count += 1; // 仅累计有效可见字符。
    }
  }
  return count; // 返回字数统计结果。
}
