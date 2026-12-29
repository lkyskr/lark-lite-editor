/**
 * 单个文本差异片段类型（用于飞书风格行内增删高亮与逐项导航 M03）
 */
export interface DiffSegment { // 导出差异片段接口
  type: 'equal' | 'add' | 'delete'; // 片段类型：无变化 / 新增 / 删除
  text: string; // 片段文本内容
  changeIndex?: number; // 若为 add 或 delete，分配全局顺序变更编号（从 0 开始）
} // 差异片段接口结束

/**
 * 单个正文段落块的差异对比结果
 */
export interface DiffBlockItem { // 导出段落差异块接口
  kind: 'paragraph' | 'heading'; // 块展示类型
  segments: DiffSegment[]; // 块内行内差异片段数组
  hasChange: boolean; // 该块是否包含任何增删变动
} // 段落差异块接口结束

/**
 * 两个历史版本之间的完整对比结果（标题差异 + 正文块差异 + 变更总数）
 */
export interface VersionDiffResult { // 导出完整版本对比结果接口
  titleSegments: DiffSegment[]; // 标题差异片段列表
  blocks: DiffBlockItem[]; // 正文块差异列表
  totalChanges: number; // 总变更处数（驱动顶部“编辑记录 k/N”导航）
} // 版本对比结果接口结束

/**
 * 将字符串拆分为用于精细对比的最小词元（中文逐字、英文/数字按词、空白独立）
 */
function tokenizeText(text: string): string[] { // 定义分词函数
  const tokens = text.match(/[\u4e00-\u9fa5]|[A-Za-z0-9_]+|\s+|[^\u4e00-\u9fa5A-Za-z0-9_\s]/g); // 正则切分词元
  return tokens ?? []; // 空串返回空数组
} // 分词函数结束

/**
 * 基于最长公共子序列（LCS）对比两段纯文本，合并相邻同类片段输出差异数组
 */
export function diffTextTokens(oldText: string, newText: string): Array<{ type: 'equal' | 'add' | 'delete'; text: string }> { // 导出行内文本对比函数
  if (oldText === newText) { // 完全一致直接返回单段 equal
    return oldText ? [{ type: 'equal', text: oldText }] : []; // 返回结果
  } // 相等判断结束

  const a = tokenizeText(oldText); // 旧文本词元数组
  const b = tokenizeText(newText); // 新文本词元数组
  const m = a.length; // 旧数组长度
  const n = b.length; // 新数组长度

  // 超长段落保护：超过 400 词元时退化为整段删+增防止内存/计算开销过大
  if (m * n > 160_000) { // 超长保护阈值
    const fallback: Array<{ type: 'equal' | 'add' | 'delete'; text: string }> = []; // 降级结果
    if (oldText) fallback.push({ type: 'delete', text: oldText }); // 旧文标删
    if (newText) fallback.push({ type: 'add', text: newText }); // 新文标增
    return fallback; // 返回降级对比
  } // 超长保护结束

  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1)); // 动态规划 LCS 表
  for (let i = m - 1; i >= 0; i -= 1) { // 自底向上填充 LCS 长度表
    for (let j = n - 1; j >= 0; j -= 1) { // 遍历新词元
      if (a[i] === b[j]) { // 词元相同
        dp[i][j] = dp[i + 1][j + 1] + 1; // 对角线加一
      } else { // 词元不同取较大值
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1]; // 取最大子序列
      } // 判断结束
    } // 内层结束
  } // 外层结束

  const rawOps: Array<{ type: 'equal' | 'add' | 'delete'; text: string }> = []; // 回溯生成操作序列
  let i = 0; // 旧指针
  let j = 0; // 新指针
  while (i < m && j < n) { // 双指针回溯
    if (a[i] === b[j]) { // 公共词元
      rawOps.push({ type: 'equal', text: a[i] }); // 无变化
      i += 1; // 推进旧指针
      j += 1; // 推进新指针
    } else if (dp[i + 1][j] >= dp[i][j + 1]) { // 删除旧词元
      rawOps.push({ type: 'delete', text: a[i] }); // 标记删除
      i += 1; // 推进旧指针
    } else { // 新增新词元
      rawOps.push({ type: 'add', text: b[j] }); // 标记新增
      j += 1; // 推进新指针
    } // 分支结束
  } // 主回溯结束
  while (i < m) { // 剩余旧词元均标为删除
    rawOps.push({ type: 'delete', text: a[i] }); // 删除
    i += 1; // 推进
  } // 旧剩余结束
  while (j < n) { // 剩余新词元均标为新增
    rawOps.push({ type: 'add', text: b[j] }); // 新增
    j += 1; // 推进
  } // 新剩余结束

  const merged: Array<{ type: 'equal' | 'add' | 'delete'; text: string }> = []; // 合并相邻同类片段
  for (const op of rawOps) { // 遍历原始操作
    const prev = merged[merged.length - 1]; // 查看上一个片段
    if (prev && prev.type === op.type) { // 同类直接拼接
      prev.text += op.text; // 合并文本
    } else { // 新类型推入新片段
      merged.push({ ...op }); // 推入
    } // 合并判断结束
  } // 遍历结束
  return merged; // 返回合并后的差异片段
} // 行内对比函数结束

/**
 * 将 HTML 正文按块级标签拆分为纯文本行数组，供按段对比使用
 */
function htmlToBlockLines(html: string): Array<{ kind: 'paragraph' | 'heading'; text: string }> { // 定义 HTML 分块函数
  if (!html) return []; // 空串返回空数组
  const normalized = html // 在块级结束标签处插入换行分隔符
    .replace(/<\/(h[1-6])>/gi, '\n[[H]]\n') // 标记标题块
    .replace(/<\/(p|div|li|blockquote|pre|tr)>/gi, '\n[[P]]\n') // 标记普通块
    .replace(/<br\s*\/?>/gi, '\n[[P]]\n'); // 换行符分段

  const rawChunks = normalized.split(/\n\[\[(H|P)\]\]\n/); // 按分隔标记切分
  const result: Array<{ kind: 'paragraph' | 'heading'; text: string }> = []; // 结果数组

  for (let idx = 0; idx < rawChunks.length; idx += 2) { // 步进 2 读取内容与块类型
    const raw = rawChunks[idx] ?? ''; // 块原始片段
    const tag = rawChunks[idx + 1] ?? 'P'; // 块类型标记
    const clean = raw // 清除剩余行内 HTML 标签并还原实体
      .replace(/<[^>]+>/g, '') // 去除标签
      .replace(/&nbsp;/g, ' ') // 还原空格
      .replace(/&amp;/g, '&') // 还原 &
      .replace(/&lt;/g, '<') // 还原 <
      .replace(/&gt;/g, '>') // 还原 >
      .replace(/&quot;/g, '"') // 还原 "
      .replace(/&#39;/g, "'") // 还原 '
      .trim(); // 去首尾空白
    if (!clean) continue; // 忽略纯空行
    result.push({ kind: tag === 'H' ? 'heading' : 'paragraph', text: clean }); // 推入块数组
  } // 遍历结束

  return result; // 返回块列表
} // 分块函数结束

/**
 * 对比上一版本（older）与当前查看版本（current）的标题与正文，生成带顺序变更编号的完整差异树（M03）
 */
export function buildVersionDiff(
  older: { title: string; content: string } | null, // 更早基线版本（若当前为首条创建版本则传 null）
  current: { title: string; content: string }, // 当前选中的历史版本
): VersionDiffResult { // 导出版本对比主函数
  let nextChangeIndex = 0; // 全局递增变更计数器

  const assignIndices = (raw: Array<{ type: 'equal' | 'add' | 'delete'; text: string }>): DiffSegment[] => // 为增删片段分配顺序编号
    raw.map((seg) => { // 逐项映射
      if (seg.type === 'equal') return { type: 'equal', text: seg.text }; // 无变化不编号
      const assigned: DiffSegment = { type: seg.type, text: seg.text, changeIndex: nextChangeIndex }; // 分配编号
      nextChangeIndex += 1; // 递增计数
      return assigned; // 返回带编号片段
    }); // 映射结束

  const prevTitle = older ? older.title : ''; // 基线标题
  const titleSegments = older // 若无更早版本则标题无差异展示
    ? assignIndices(diffTextTokens(prevTitle, current.title)) // 有基线时执行逐字标题对比
    : [{ type: 'equal' as const, text: current.title || '无标题文档' }]; // 首版直接原样展示

  const oldLines = older ? htmlToBlockLines(older.content) : []; // 旧版正文块
  const newLines = htmlToBlockLines(current.content); // 新版正文块
  const blocks: DiffBlockItem[] = []; // 正文差异块列表

  if (!older) { // 首个创建版本无更早基线，原样展示全部块
    for (const line of newLines) { // 遍历块
      blocks.push({ kind: line.kind, segments: [{ type: 'equal', text: line.text }], hasChange: false }); // 无变动块
    } // 循环结束
    return { titleSegments, blocks, totalChanges: nextChangeIndex }; // 返回结果
  } // 首版处理结束

  // 对齐旧块与新块并逐块做行内精细对比
  const maxLen = Math.max(oldLines.length, newLines.length); // 最大块数
  for (let i = 0; i < maxLen; i += 1) { // 逐块比对
    const oldLine = oldLines[i]; // 旧块
    const newLine = newLines[i]; // 新块
    if (oldLine && newLine) { // 同位置双块对比
      const segs = assignIndices(diffTextTokens(oldLine.text, newLine.text)); // 行内差异对比
      const hasChange = segs.some((s) => s.type !== 'equal'); // 判断是否有变更
      blocks.push({ kind: newLine.kind, segments: segs, hasChange }); // 推入块
    } else if (oldLine && !newLine) { // 整块被删除
      const segs = assignIndices([{ type: 'delete', text: oldLine.text }]); // 标删
      blocks.push({ kind: oldLine.kind, segments: segs, hasChange: true }); // 推入删块
    } else if (!oldLine && newLine) { // 整块为新增
      const segs = assignIndices([{ type: 'add', text: newLine.text }]); // 标增
      blocks.push({ kind: newLine.kind, segments: segs, hasChange: true }); // 推入增块
    } // 分支结束
  } // 块循环结束

  return { titleSegments, blocks, totalChanges: nextChangeIndex }; // 返回完整对比树与总变更数
} // 版本对比主函数结束
