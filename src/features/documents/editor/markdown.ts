/** 将提示块主题转换为通用 Markdown 提示类型，导入和导出共享同一映射。 */
const calloutTypes = new Map<string, string>([
  ['blue', 'NOTE'], // 信息提示。
  ['green', 'TIP'], // 成功提示。
  ['yellow', 'WARNING'], // 注意事项。
  ['red', 'CAUTION'], // 风险警示。
]);

/** 将 text 转为安全的双引号属性值，返回转义后的文本，不执行 HTML。 */
function escapeAttribute(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); // 避免文本突破属性边界。
}

/** 将 html 转为 Markdown，title 为可选文档标题，warningSet 用于汇总无法还原的格式，不修改传入正文。 */
export function htmlToMarkdown(html: string, title?: string, warningSet?: Set<string>): string {
  const container = document.createElement('div'); // 创建临时离屏 DOM 容器用于解析 HTML
  container.innerHTML = html; // 注入待转换的 HTML 内容

  const lines: string[] = []; // 存放转换后的 Markdown 行数组
  if (title && title.trim()) { // 如果传入了文档标题
    lines.push(`# ${title.trim()}`, ''); // 将文档标题作为一级标题置于文件顶部
  } // 标题处理结束

  /**
   * 递归将行内节点（加粗、斜体、代码、链接等）转为 Markdown 文本
   */
  const serializeInline = (node: Node): string => { // 定义行内元素序列化函数
    if (node.nodeType === Node.TEXT_NODE) { // 如果是纯文本节点
      return node.textContent ?? ''; // 直接返回文本内容
    } // 纯文本判断结束
    if (node.nodeType !== Node.ELEMENT_NODE) { // 忽略注释等非元素节点
      return ''; // 返回空字符串
    } // 非元素判断结束

    const el = node as HTMLElement; // 强转为 HTML 元素类型
    const tag = el.tagName.toLowerCase(); // 获取小写标签名
    const inner = Array.from(el.childNodes).map(serializeInline).join(''); // 递归拼接所有子节点文本

    if (tag === 'img') { // 图片节点没有子文本，必须在空内容被丢弃前单独转换。
      const source = el.getAttribute('src') ?? ''; // 保留原始相对路径，避免附加本地服务端口。
      const alt = el.getAttribute('alt') ?? ''; // 缺少描述时仍保留图片链接。
      warningSet?.add('图片只导出引用，不包含图片文件、尺寸、对齐和图注样式'); // 提醒离开原库可能无法显示。
      return `![${alt.replace(/[\[\]\r\n]/g, ' ')}](${source.replace(/\)/g, '%29')})`; // 输出标准图片语法。
    }

    if (tag === 'strong' || tag === 'b') return `**${inner}**`; // 粗体语法转换
    if (tag === 'em' || tag === 'i') return `*${inner}*`; // 斜体语法转换
    if (tag === 's' || tag === 'del' || tag === 'strike') return `~~${inner}~~`; // 删除线语法转换
    if (tag === 'code') return `\`${inner}\``; // 行内代码语法转换
    if (tag === 'u') return `<u>${inner}</u>`; // 下划线使用兼容 HTML 标签保留
    if (tag === 'mark') return `==${inner}==`; // 高亮标记转换
    if (tag === 'a') { // 超链接节点处理
      const href = el.getAttribute('href') ?? ''; // 提取链接地址
      return `[${inner}](${href})`; // 拼接 Markdown 链接语法
    } // 链接判断结束
    if (tag === 'br') return '\n'; // 强制换行符转换
    return inner; // 其他行内标签透传内部文本
  }; // 行内序列化函数结束

  /**
   * 递归将块级 DOM 节点转为 Markdown 段落
   */
  const serializeBlock = (el: HTMLElement): string => { // 定义块级元素序列化函数
    const tag = el.tagName.toLowerCase(); // 获取当前块级元素的小写标签名

    if (el.getAttribute('data-callout') === 'true') { // 处理自定义飞书高亮块
      const emoji = el.getAttribute('data-emoji') || '💡'; // 读取高亮块图标
      const type = calloutTypes.get(el.getAttribute('data-theme') ?? 'blue') ?? 'NOTE'; // 未知主题使用通用提示。
      const paragraphList: string[] = []; // 按段落保留提示内容。
      for (const child of el.children) { // child 为当前提示块中的直接子节点。
        if (child.tagName !== 'P') { // 嵌套列表和表格不适合按普通段落恢复。
          warningSet?.add('提示块内的复杂结构将转为段落'); // 避免宣称嵌套节点可以完整保留。
        }
        paragraphList.push(serializeInline(child).replace(/\n/g, '\n> ')); // 每行均保留引用前缀。
      }
      return `> [!${type}]\n> ${emoji} ${paragraphList.join('\n> ')}`; // 以可读的提示标识和图标保留类型。
    } // 高亮块判断结束

    if (tag === 'h1') return `# ${serializeInline(el)}`; // 一级标题转换
    if (tag === 'h2') return `## ${serializeInline(el)}`; // 二级标题转换
    if (tag === 'h3') return `### ${serializeInline(el)}`; // 三级标题转换
    if (tag === 'p') return serializeInline(el); // 普通段落转换
    if (tag === 'hr') return '---'; // 分割线转换

    if (tag === 'blockquote') { // 引用块转换
      const text = Array.from(el.children) // 提取引用内部的子块
        .map((child) => serializeBlock(child as HTMLElement)) // 递归序列化子块
        .join('\n') // 用换行符连接
        .split('\n') // 拆分为单行数组
        .map((line) => `> ${line}`) // 为每行添加引用前缀
        .join('\n'); // 重新拼接为多行引用
      return text; // 返回引用块 Markdown
    } // 引用块判断结束

    if (tag === 'pre') { // 代码块转换（保留语言标识）
      const codeEl = el.querySelector('code'); // 查找内部 code 标签
      const className = codeEl?.getAttribute('class') || ''; // 读取代码元素类名
      const langMatch = className.match(/language-([a-z0-9_+-]+)/i); // 提取语言标识
      const lang = langMatch ? langMatch[1] : ''; // 取出语言名（无则为空）
      const codeText = codeEl ? codeEl.textContent ?? '' : el.textContent ?? ''; // 提取纯代码内容
      return `\`\`\`${lang}\n${codeText}\n\`\`\``; // 包裹为带语言标识的围栏代码块
    } // 代码块判断结束

    if (tag === 'ul') { // 无序列表或待办列表转换
      const isTaskList = el.getAttribute('data-type') === 'taskList'; // 判断是否为待办任务列表
      return Array.from(el.children) // 遍历所有列表项
        .map((li) => { // 逐项转换
          const liEl = li as HTMLElement; // 转为元素对象
          const text = serializeInline(liEl).trim(); // 提取列表项内容
          if (isTaskList) { // 若是待办列表
            const checked = liEl.getAttribute('data-checked') === 'true'; // 读取勾选状态
            return `- [${checked ? 'x' : ' '}] ${text}`; // 输出标准待办语法
          } // 待办判断结束
          return `- ${text}`; // 输出普通无序列表项
        }) // 列表项映射结束
        .join('\n'); // 用换行符拼接所有列表项
    } // 无序列表判断结束

    if (tag === 'ol') { // 有序列表转换
      return Array.from(el.children) // 遍历有序列表项
        .map((li, index) => `${index + 1}. ${serializeInline(li).trim()}`) // 按序号前缀拼接
        .join('\n'); // 用换行符连接
    } // 有序列表判断结束

    if (tag === 'table') { // 表格转换
      if (el.querySelector('[rowspan]:not([rowspan="1"]), [colspan]:not([colspan="1"]), td p + p, th p + p')) { // 检测管道表格的结构限制。
        warningSet?.add('表格的合并单元格和多段布局无法还原'); // 只保留单元格文字。
      }
      if (el.querySelector('tr:first-child td')) { // 管道表格约定第一行为表头。
        warningSet?.add('表格首行会作为表头导入'); // 普通首行会改变单元格类型。
      }
      const rows = Array.from(el.querySelectorAll('tr')); // 获取所有表格行
      if (rows.length === 0) return ''; // 空表格直接返回空字符串
      const mdRows = rows.map((tr) => { // 将每一行转为管道符分隔格式
        const cells = Array.from(tr.querySelectorAll('th, td')).map((cell) => // 提取所有单元格
          serializeInline(cell).replace(/\n/g, ' ').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').trim(), // 先转义反斜线，再保护内容中的竖线。
        ); // 单元格映射结束
        return `| ${cells.join(' | ')} |`; // 拼接为表格行字符串
      }); // 行映射结束
      const colCount = rows[0].querySelectorAll('th, td').length; // 计算列数以生成表头分隔线
      const separator = `| ${Array(colCount).fill('---').join(' | ')} |`; // 构造 Markdown 表格分隔行
      mdRows.splice(1, 0, separator); // 在首行下方插入分隔线
      return mdRows.join('\n'); // 拼接并返回完整 Markdown 表格
    } // 表格判断结束

    return serializeInline(el); // 兜底直接提取行内文本
  }; // 块级序列化函数结束

  Array.from(container.children).forEach((child) => { // 遍历顶层块节点
    const blockMd = serializeBlock(child as HTMLElement); // 转换单个顶层块
    if (blockMd.trim()) { // 忽略完全空白的块
      lines.push(blockMd, ''); // 追加块内容并保留空行分隔
    } // 非空判断结束
  }); // 顶层节点遍历结束

  return lines.join('\n').trim(); // 拼接所有行并去除首尾多余空行
} // HTML 转 Markdown 函数结束

/**
 * 将简单的 Markdown 文本解析为编辑器可加载的 HTML 字符串
 */
export function markdownToHtml(markdown: string): { title: string; html: string } { // 导出 Markdown 转 HTML 函数
  const rawLines = markdown.replace(/\r\n/g, '\n').split('\n'); // 统一换行符并按行拆分
  let extractedTitle = ''; // 用于提取首行一级标题作为文档标题
  const htmlBlocks: string[] = []; // 存放生成的 HTML 块数组
  let inCodeBlock = false; // 标记当前是否处于代码块围栏内
  let codeLang = ''; // 暂存当前围栏代码块声明的语言标识
  let codeLines: string[] = []; // 暂存代码块内部的原始代码行

  /**
   * 对纯文本进行 HTML 实体转义并解析行内 Markdown 语法
   */
  const formatInline = (text: string): string => { // 定义行内 Markdown 格式化函数
    const escaped = text // 先对特殊 HTML 字符转义防止注入
      .replace(/&/g, '&amp;') // 转义 & 符号
      .replace(/</g, '&lt;') // 转义小于号
      .replace(/>/g, '&gt;'); // 转义大于号
    return escaped // 依次应用常见行内正则替换
      .replace(/`([^`]+)`/g, '<code>$1</code>') // 解析行内代码
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>') // 解析粗体
      .replace(/\*([^*]+)\*/g, '<em>$1</em>') // 解析斜体
      .replace(/~~([^~]+)~~/g, '<s>$1</s>') // 解析删除线
      .replace(/\[([^\]]+)\]\(([^)"<>]+)\)/g, '<a href="$2">$1</a>'); // 仅将不含属性分隔符的目标转为链接。
  }; // 行内格式化函数结束

  for (let i = 0; i < rawLines.length; i += 1) { // 逐行扫描 Markdown 内容
    const line = rawLines[i]; // 获取当前行文本

    if (line.trim().startsWith('```')) { // 检测代码块起止围栏
      if (!inCodeBlock) { // 若尚未进入代码块
        inCodeBlock = true; // 标记进入代码块状态
        codeLang = line.trim().slice(3).trim().match(/^[\w+-]+/)?.[0] ?? ''; // 仅保留语言标识，避免围栏描述写入 HTML 属性。
        codeLines = []; // 清空代码行缓存
      } else { // 若已在代码块内则闭合
        inCodeBlock = false; // 退出代码块状态
        const escapedCode = codeLines // 转义代码中的尖括号
          .join('\n') // 合并多行代码
          .replace(/&/g, '&amp;') // 转义 &
          .replace(/</g, '&lt;') // 转义 <
          .replace(/>/g, '&gt;'); // 转义 >
        const langAttr = codeLang ? ` class="language-${codeLang}"` : ''; // 若存在语言则附加类名
        htmlBlocks.push(`<pre><code${langAttr}>${escapedCode}</code></pre>`); // 写入带语言标识的代码块 HTML
        codeLang = ''; // 重置语言缓存
      } // 闭合判断结束
      continue; // 跳过围栏行本身
    } // 代码块围栏判断结束

    if (inCodeBlock) { // 如果当前处于代码块内部
      codeLines.push(line); // 原样收集代码行
      continue; // 继续读取下一行
    } // 代码块内部处理结束

    const trimmed = line.trim(); // 去除当前行首尾空格
    if (!trimmed) continue; // 跳过空白行

    const image = trimmed.match(/^!\[([^\]]*)\]\((\/uploads\/[\w.-]+\.(?:png|jpe?g|gif|webp|bmp))\)$/i); // 仅恢复本库的独立图片行。
    if (image) { // 不自动请求外部资源或浏览器无法访问的相邻文件。
      htmlBlocks.push(`<img src="${image[2]}" alt="${escapeAttribute(image[1])}">`); // 使用受限上传路径并转义描述。
      continue; // 不再按普通超链接解释。
    }
    if (/^!\[[^\]]*\]\([^)]+\)$/.test(trimmed)) { // 未上传的图片不能直接加载，也不能丢弃原始路径。
      htmlBlocks.push(`<p>${escapeAttribute(trimmed)}</p>`); // 以可读的 Markdown 文本保留引用。
      continue; // 避免后续链接清理移除相对路径。
    }

    const marker = trimmed.match(/^>\s*\[!(NOTE|TIP|WARNING|CAUTION)\]$/i); // 匹配单独成行的标准提示标识。
    if (marker && rawLines[i + 1]?.trimStart().startsWith('>')) { // 缺少内容时保留普通引用语义。
      let theme = 'blue'; // 缺省信息主题。
      for (const [key, type] of calloutTypes) { // key 为编辑器主题，type 为 Markdown 提示类型。
        if (type === marker[1].toUpperCase()) { // 只从已知映射读取属性。
          theme = key; // 还原提示块主题。
          break; // 找到唯一匹配项。
        }
      }
      const paragraphList: string[] = []; // 收集本次提示块连续的引用行。
      let emoji = '💡'; // 外部提示块没有图标时使用默认值。
      while (rawLines[i + 1]?.trimStart().startsWith('>')) { // 空行或非引用内容结束当前块。
        i += 1; // 消费下一行，避免外层循环重复处理。
        let body = rawLines[i].trimStart().replace(/^> ?/, ''); // 保留引用标记后的段落内容。
        const icon = body.match(/^(\p{Extended_Pictographic}\S*)\s/u); // 首行开头的独立图标可还原为属性。
        if (!paragraphList.length && icon) { // 后续段落开头的表情属于正文。
          emoji = icon[1]; // 提取图标。
          body = body.slice(icon[0].length); // 正文不重复展示图标。
        }
        paragraphList.push(`<p>${formatInline(body)}</p>`); // 复用已有行内格式转换。
      }
      htmlBlocks.push(`<div data-callout="true" data-theme="${theme}" data-emoji="${escapeAttribute(emoji)}">${paragraphList.join('')}</div>`); // 输出编辑器提示节点。
      continue; // 跳过普通引用处理。
    }

    if (trimmed.startsWith('|') && /^\|(?:\s*:?-{3,}:?\s*\|)+$/.test(rawLines[i + 1]?.trim() ?? '')) { // 表头后必须有合法分隔行。
      const rowList: string[] = []; // 缓存本表各行 HTML。
      while (rawLines[i]?.trim().startsWith('|')) { // 按连续管道行读取，不吞掉下一段。
        const cellTag = rowList.length ? 'td' : 'th'; // 第一行为标题，其余为正文。
        const rawRow = rawLines[i].trim().slice(1).replace(/\|$/, ''); // 去掉可选的末尾管道和开头管道。
        const cellList: string[] = []; // 每个单元格生成一个合法段落。
        let cellText = ''; // 当前单元格的未格式化内容。
        for (let column = 0; column <= rawRow.length; column += 1) { // column 是原始行内的字符位置，末尾补交最后一格。
          const character = rawRow[column]; // 读取当前位置的字符。
          const next = rawRow[column + 1]; // 查看反斜线后是否紧跟可转义字符。
          if (character === '\\' && (next === '|' || next === '\\')) { // 仅消费导出时保护的两种符号。
            cellText += next; // 还原原文中的竖线和反斜线。
            column += 1; // 跳过已消费的转义字符。
          } else if (character === '|' || column === rawRow.length) { // 只在未转义的分栏符和行末提交。
            const body = formatInline(cellText.trim()); // 先转义 HTML，再解析行内样式。
            cellList.push(`<${cellTag}><p>${body}</p></${cellTag}>`); // 空单元格也保留，避免列错位。
            cellText = ''; // 清空以接收下一格。
          } else { // 普通文本直接追加。
            cellText += character; // 保留单元格内部空白和标点。
          }
        }
        rowList.push(`<tr>${cellList.join('')}</tr>`); // 形成完整表格行。
        i += rowList.length === 1 ? 2 : 1; // 首行额外跨过分隔行。
      }
      i -= 1; // 让外层循环从首个非表格行继续。
      htmlBlocks.push(`<table><tbody>${rowList.join('')}</tbody></table>`); // 恢复编辑器表格结构。
      continue; // 不再输出管道文本。
    }

    if (trimmed.startsWith('# ')) { // 匹配一级标题
      const headingText = trimmed.slice(2).trim(); // 提取标题正文
      if (!extractedTitle && htmlBlocks.length === 0) { // 如果位于文件最开头且尚未提取文档名
        extractedTitle = headingText; // 将其作为文档大标题
      } else { // 否则作为正文一级标题
        htmlBlocks.push(`<h1>${formatInline(headingText)}</h1>`); // 写入 H1 标签
      } // 文档名提取判断结束
      continue; // 处理完当前行
    } // H1 判断结束

    if (trimmed.startsWith('## ')) { // 匹配二级标题
      htmlBlocks.push(`<h2>${formatInline(trimmed.slice(3).trim())}</h2>`); // 写入 H2 标签
      continue; // 处理完当前行
    } // H2 判断结束

    if (trimmed.startsWith('### ')) { // 匹配三级标题
      htmlBlocks.push(`<h3>${formatInline(trimmed.slice(4).trim())}</h3>`); // 写入 H3 标签
      continue; // 处理完当前行
    } // H3 判断结束

    if (/^---+$/.test(trimmed)) { // 匹配水平分割线
      htmlBlocks.push('<hr />'); // 写入分割线标签
      continue; // 处理完当前行
    } // 分割线判断结束

    if (trimmed.startsWith('> ')) { // 匹配引用块
      htmlBlocks.push(`<blockquote><p>${formatInline(trimmed.slice(2).trim())}</p></blockquote>`); // 写入引用块 HTML
      continue; // 处理完当前行
    } // 引用块判断结束

    const taskMatch = trimmed.match(/^- \[([ xX])\] (.*)$/); // 匹配待办清单语法
    if (taskMatch) { // 若匹配到待办项
      const checked = taskMatch[1].toLowerCase() === 'x'; // 判断是否已勾选
      htmlBlocks.push( // 写入待办列表 HTML
        `<ul data-type="taskList"><li data-type="taskItem" data-checked="${checked}"><p>${formatInline(taskMatch[2])}</p></li></ul>`,
      ); // 待办写入结束
      continue; // 处理完当前行
    } // 待办项判断结束

    if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) { // 匹配无序列表项
      htmlBlocks.push(`<ul><li><p>${formatInline(trimmed.slice(2).trim())}</p></li></ul>`); // 写入无序列表 HTML
      continue; // 处理完当前行
    } // 无序列表判断结束

    const orderedMatch = trimmed.match(/^\d+\.\s+(.*)$/); // 匹配有序列表项
    if (orderedMatch) { // 若匹配到有序列表
      htmlBlocks.push(`<ol><li><p>${formatInline(orderedMatch[1].trim())}</p></li></ol>`); // 写入有序列表 HTML
      continue; // 处理完当前行
    } // 有序列表判断结束

    htmlBlocks.push(`<p>${formatInline(trimmed)}</p>`); // 默认按普通段落包裹
  } // 逐行扫描结束

  return { // 返回提取的标题与转换后的 HTML
    title: extractedTitle || '导入的文档', // 若无一级标题则提供默认名称
    html: htmlBlocks.length > 0 ? htmlBlocks.join('') : '<p></p>', // 保证至少返回一个空段落
  }; // 返回对象结束
} // Markdown 转 HTML 函数结束

/**
 * 触发浏览器下载指定文本内容为本地 .md 文件
 */
export function downloadMarkdownFile(filename: string, content: string): void { // 导出 Markdown 文件下载函数
  const safeName = (filename.trim() || '未命名文档').replace(/[\\/:*?"<>|]/g, '_'); // 过滤文件名中的非法系统字符
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' }); // 构造 UTF-8 编码的二进制流对象
  const url = URL.createObjectURL(blob); // 创建临时浏览器对象 URL
  const link = document.createElement('a'); // 动态创建隐藏下载链接元素
  link.href = url; // 绑定临时下载地址
  link.download = `${safeName}.md`; // 指定下载文件名为 .md 后缀
  document.body.appendChild(link); // 临时挂载到文档流以兼容所有浏览器
  link.click(); // 模拟点击触发文件下载
  document.body.removeChild(link); // 下载触发后移除临时链接
  URL.revokeObjectURL(url); // 及时释放内存中的临时对象 URL
} // 文件下载函数结束
