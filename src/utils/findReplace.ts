import type { Editor } from '@tiptap/vue-3'; // 引入 TipTap 编辑器类型

/**
 * 文档内单处查找命中区间结构（E01）
 */
export interface EditorTextMatch { // 导出匹配区间接口
  from: number; // ProseMirror 起始文档偏移
  to: number; // ProseMirror 结束文档偏移
} // 匹配区间接口结束

/**
 * 在当前编辑器文档中查找全部匹配区间（支持区分/忽略大小写 E01）
 */
export function findMatchesInEditor(
  editor: Editor, // 编辑器实例
  keyword: string, // 查找关键词
  caseSensitive = false, // 是否区分大小写
): EditorTextMatch[] { // 导出全量匹配查找函数
  if (!keyword) return []; // 空关键词返回空数组
  const needle = caseSensitive ? keyword : keyword.toLowerCase(); // 标准化查找词
  const matches: EditorTextMatch[] = []; // 结果数组

  editor.state.doc.descendants((node, pos) => { // 遍历文档节点树
    if (!node.isText || !node.text) return true; // 仅扫描文本节点
    const haystack = caseSensitive ? node.text : node.text.toLowerCase(); // 标准化待检文本
    let offset = 0; // 当前文本节点内扫描偏移
    while (offset <= haystack.length - needle.length) { // 循环查找同一文本节点内的全部命中
      const foundIdx = haystack.indexOf(needle, offset); // 查找下一次命中
      if (foundIdx < 0) break; // 无更多命中则退出循环
      matches.push({ // 记录精确文档位置区间
        from: pos + foundIdx, // 起始偏移
        to: pos + foundIdx + keyword.length, // 结束偏移
      }); // 推入结束
      offset = foundIdx + Math.max(1, needle.length); // 推进偏移防止死循环
    } // 循环结束
    return true; // 继续遍历后续节点
  }); // 遍历结束

  return matches; // 返回全部命中区间
} // 查找函数结束

/**
 * 选中并平滑滚动定位到指定匹配区间（E01）
 */
export function focusEditorMatch(editor: Editor, match: EditorTextMatch): void { // 导出定位高亮函数
  editor.chain().setTextSelection({ from: match.from, to: match.to }).run(); // 选中目标区间（不强抢输入框焦点时仍可见选区）
  const domResult = editor.view.domAtPos(match.from); // 查找对应真实 DOM 节点
  const el = domResult.node instanceof HTMLElement ? domResult.node : domResult.node.parentElement; // 获取可滚动元素
  el?.scrollIntoView({ behavior: 'smooth', block: 'center' }); // 平滑滚动至视口中央
} // 定位函数结束

/**
 * 替换当前单个匹配项并保留相邻行内格式（E01）
 */
export function replaceSingleMatch(
  editor: Editor, // 编辑器实例
  match: EditorTextMatch, // 当前命中区间
  replacement: string, // 替换文本
): void { // 导出单个替换函数
  const tr = editor.state.tr.insertText(replacement, match.from, match.to); // 使用 insertText 保留原区间行内格式（加粗/颜色/链接等）
  editor.view.dispatch(tr); // 派发单次可撤销事务
} // 单个替换结束

/**
 * 在单个 ProseMirror 事务内倒序替换全部匹配项：保留相邻格式且支持一次 Ctrl+Z 全部撤销（E01）
 */
export function replaceAllMatches(
  editor: Editor, // 编辑器实例
  keyword: string, // 查找关键词
  replacement: string, // 替换文本
  caseSensitive = false, // 是否区分大小写
): number { // 导出全部替换函数，返回实际替换处数
  const matches = findMatchesInEditor(editor, keyword, caseSensitive); // 收集全部命中区间
  if (matches.length === 0) return 0; // 无匹配项直接返回 0

  const tr = editor.state.tr; // 创建单个合并事务，确保全部替换可一次撤销
  for (let i = matches.length - 1; i >= 0; i -= 1) { // 倒序替换避免前方长度变化导致后方位置偏移
    const m = matches[i]; // 读取当前匹配项
    tr.insertText(replacement, m.from, m.to); // 保留原有相邻行内格式
  } // 倒序循环结束
  editor.view.dispatch(tr); // 一次性提交事务
  return matches.length; // 返回替换总数
} // 全部替换结束
