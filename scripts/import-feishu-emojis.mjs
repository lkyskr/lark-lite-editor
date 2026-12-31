/** 导入用户选定的飞书表情收集资源；固定来源版本，只写本项目的静态资源和索引。 */
import fs from 'node:fs/promises'; // 创建本地资源目录并保存来源说明。
import path from 'node:path'; // 根据脚本位置定位仓库，不使用请求参数作为路径。
import { fileURLToPath } from 'node:url'; // 将脚本目录转为本机路径。
import { createHash } from 'node:crypto'; // 为中文名称生成跨平台稳定的资源编号。

const root = fileURLToPath(new URL('../', import.meta.url)); // 本脚本所在项目根目录。
const revision = '2604ff82e1d1b554208c861038360a8036dc7a7d'; // 固定已向用户展示的公开来源版本。
const repository = 'https://github.com/Augenstern-O/Stickers'; // 用户选定的第三方资源仓库。
const rawRoot = `https://raw.githubusercontent.com/Augenstern-O/Stickers/${revision}/`; // 固定版本原始资源前缀。
const target = path.join(root, 'public', 'emoji', 'feishu'); // 图片仅保存到受控公共资源目录。
const catalogDirectory = path.join(root, 'src', 'assets', 'emoji'); // 索引与图片分离，前端直接导入静态元数据。
const signature = Buffer.from('89504e470d0a1a0a', 'hex'); // PNG 文件签名，避免把错误页打包为图片。
const tonePattern = /（(?:中等浅色|浅色|中等色|中等深色|深色)）$/; // 截图默认网格不重复排列手势肤色变体。

/** relative 为来源仓库内固定文件路径；返回成功响应，网络、超时或 HTTP 错误时抛异常。 */
async function requestSource(relative) {
  const response = await fetch(rawRoot + relative, { signal: AbortSignal.timeout(30000) }); // 只访问已固定的公开资源来源。
  if (!response.ok) { // HTTP 错误不能生成看似成功的空资源。
    throw new Error(`表情来源读取失败：${relative} (${response.status})`); // 诊断仅包含公开资源名。
  }
  return response; // 调用方按 JSON、文本或图片解析。
}

const source = await (await requestSource('OwO.json')).json(); // 读取固定版本公开表情索引。
const fullList = source['飞书']?.container; // 仅导入用户明确选定的平台分组。
if (!Array.isArray(fullList)) { // 公共索引结构属于外部边界，必须一次校验。
  throw new Error('来源缺少飞书表情列表'); // 不生成错误索引。
}
const lastDefaultIndex = fullList.findIndex((item) => item.text === '-1'); // 截图默认包以减一表情结束，不混入后续扩展包。
if (lastDefaultIndex < 0) { // 固定版本结构与已检查结果不一致时停止。
  throw new Error('默认表情范围无法确定'); // 不擅自扩大资源范围。
}
const selectedList = fullList.slice(0, lastDefaultIndex + 1).filter((item) => !tonePattern.test(item.text)); // 保留默认表情原顺序，去掉重复肤色变体。
const symbolStart = selectedList.findIndex((item) => item.text === '嘴唇'); // 从截图末段动物、食物及符号中提供已有分类能力。
const symbolNames = new Set(['玫瑰', '爱心', '撒花']); // 默认表情中提前出现的图案也可从符号分类找到。
await fs.mkdir(target, { recursive: true }); // 创建受控图片目录，不删除已有文件。
await fs.mkdir(catalogDirectory, { recursive: true }); // 创建静态元数据目录。
const catalog = []; // 收集成功验证并落盘的默认表情元数据。

/** entry 为公开索引条目，index 为默认排序；返回经过签名验证的本地资源信息，失败时不发布索引。 */
async function importItem(entry, index) {
  const name = String(entry.text); // 来源公开名称，作为可读消息标记使用。
  if (!name || /[\[\]\r\n]/.test(name)) { // 名称不能破坏消息表情标记边界。
    throw new Error('表情名称不符合消息标记约定'); // 不接受任意外部标记。
  }
  const id = 'fs_' + createHash('sha256').update(name).digest('hex').slice(0, 16); // 名称相同始终获得相同编号，不依赖资源排序。
  const file = id + '.png'; // 本机文件名只含固定前缀和十六进制字符，兼容 Windows。
  const bytes = Buffer.from(await (await requestSource('Feishu/' + encodeURIComponent(name) + '.png')).arrayBuffer()); // 下载用户已选择的静态原图。
  if (bytes.length > 1024 * 1024 || !bytes.subarray(0, signature.length).equals(signature)) { // 限制单图体积并验证真实 PNG 签名。
    throw new Error(`表情图片格式异常：${name}`); // 不把 HTML 或异常大资源写入应用。
  }
  await fs.writeFile(path.join(target, file), bytes); // 只使用生成的安全文件名落盘。
  return {
    id, // 跨重排稳定的本地图案编号。
    name, // 用户可见名称与纯文本标记名称。
    file, // 相对固定资源目录的文件名，不含外部 URL。
    category: index >= symbolStart || symbolNames.has(name) ? 'symbol' : 'face', // 底栏仅对已存在资源进行分类。
  }; // 不向运行时引入来源仓库的 HTML 或脚本。
}

for (let offset = 0; offset < selectedList.length; offset += 6) { // offset 为当前导入批次起点，最多并行六张图片。
  const batch = selectedList.slice(offset, offset + 6); // 限制并发，不为每张图启动无限请求。
  /** entry 为本批公开条目，index 为批内顺序；返回真实下载与验证结果。 */
  const imported = await Promise.all(batch.map((entry, index) => importItem(entry, offset + index))); // 失败会停止索引发布，下一次可重跑。
  catalog.push(...imported); // 只追加完整成功的批次。
  console.log(`飞书默认表情 ${catalog.length}/${selectedList.length}`); // 显示资源导入进度，不包含用户资料。
}
await fs.writeFile(path.join(catalogDirectory, 'feishu.json'), JSON.stringify(catalog, null, 2) + '\n'); // 严格 JSON 的字段含义由同目录 README 说明。
await fs.writeFile(path.join(target, 'SOURCE-LICENSE.txt'), await (await requestSource('LICENSE')).text()); // 保留收集仓库原许可证原文。
await fs.writeFile(path.join(target, 'README.md'), `# 飞书默认表情资源\n\n来源：[Augenstern-O/Stickers](${repository})，固定版本 \`${revision}\`。\n\n本目录收录用户选定的默认包 ${catalog.length} 个图案，保留来源顺序；省略肤色变体及默认包之后的扩展资源。图片原样保存，未改绘。文件名由原名称 SHA-256 的前 16 位生成，只用于安全定位，不表示本项目拥有原图版权。\n\n收集仓库的许可证原文保存在 SOURCE-LICENSE.txt；来源对其资源声明 CC BY 4.0。此说明仅记录来源与原声明，不声称飞书官方授权或将原权利转授。\n\n运行时所有图片从本机静态目录读取，不访问 CDN。重新导入：\`node scripts/import-feishu-emojis.mjs\`。\n`); // 随离线安装包保留来源、版本和原许可声明。
await fs.writeFile(path.join(catalogDirectory, 'README.md'), '# 表情静态索引\n\nfeishu.json 由 scripts/import-feishu-emojis.mjs 从固定版本生成。严格 JSON 不写行内注释，各字段如下：\n\n- id：按原名称生成的稳定编号。\n- name：原图名称，用户提示与 [飞书:名称] 消息标记使用。\n- file：public/emoji/feishu 内的安全 PNG 文件名，不含外部链接或目录跳转。\n- category：face 为默认脸部/手势，symbol 为图案与符号；默认页仍展示整个默认包，分类只用于快捷筛选。\n'); // 说明无注释 JSON 的每个公开字段。
console.log(`已导入 ${catalog.length} 个本地默认表情`); // 仅在图片、索引和来源说明写入后报告成功。
