/** 桌面原文件授权及私有快照；只有可信主进程可以登记路径，HTTP 仅消费随机令牌。 */
import fs from 'node:fs'; // 复核链接、文件身份及读取句柄。
import path from 'node:path'; // 按本机规则解析授权路径。
import { randomUUID } from 'node:crypto'; // 生成不可猜测的本机授权令牌。
import { getDb } from '../../db/connection'; // 授权绑定当前数据库对象，恢复后自动失效。
import type { LanTransferManifestEntry } from '../../../src/types/lan'; // 与对端共享的无路径清单。
import { LanValidationError } from './lanStore'; // 返回可安全展示的校验异常。
/** 单个源条目的私有身份快照，不序列化到前端或网络。 */
export interface SourceEntry {
  relativePath: string; // 根目录内相对路径；单文件为空。
  size: number; // 授权时长度，单位字节。
  mtime: number; // 授权时修改时间，单位毫秒。
  ino: number; // 文件身份编号。
  dev: number; // 文件所在设备编号。
}
/** 本机原文件授权记录。 */
export interface AuthorizedSource {
  sourcePath: string; // 授权根路径，仅本机使用。
  name: string; // 可信展示名称。
  totalBytes: number; // 普通文件大小合计，单位字节。
  isFolder: boolean; // 是否为目录任务。
  manifest: LanTransferManifestEntry[]; // 对外安全目录清单。
  entryList: SourceEntry[]; // 与文件清单对应的私有身份信息。
}
/** 页面可见的授权摘要。 */
export interface AuthorizedItem {
  sourceToken: string; // 十分钟内可绑定一次任务。
  name: string; // 展示名称，不含绝对路径。
  totalBytes: number; // 总字节数。
  isFolder: boolean; // 目录标记。
}
/** 单个短期令牌生命周期，数据库更换后自动失效。 */
interface SourceAuthorization {
  source: AuthorizedSource; // 真实选择文件的本机快照。
  db: ReturnType<typeof getDb>; // 颁发时的数据库实例，防止恢复后跨库消费。
  expires: number; // 失效时间，Unix 毫秒。
  taskId?: string; // 成功消费后绑定的任务，供响应丢失幂等返回。
}
const tokenMap = new Map<string, SourceAuthorization>(); // 当前进程的短期授权，最多二百项。
const MAX_MANIFEST_ENTRIES = 20000; // 单目录成员上限，限制扫描和接收内存。
const MAX_MANIFEST_BYTES = 4000000; // 清单序列化字符上限，避免控制消息过大。
const SOURCE_TOKEN_TTL_MS = 600000; // 未消费授权十分钟失效，单位毫秒。
/** name 为单段名称；返回是否可安全用于 Windows 目标路径，无副作用。 */
export function validFileName(name: string): boolean {
  return typeof name === 'string' && name.length > 0 && name.length <= 240
    && !/[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(name)
    && name !== '.' && name !== '..' && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name); // 拒绝分隔符、设备名和替代数据流。
}
/** raw 为未知网络清单，total 为声明字节数；返回规范清单，非法或过大时抛校验错误。 */
export function validateManifest(raw: unknown, total: number): LanTransferManifestEntry[] {
  if (!Array.isArray(raw) || raw.length > MAX_MANIFEST_ENTRIES || JSON.stringify(raw).length > MAX_MANIFEST_BYTES) { // 防止大清单拖垮内存。
    throw new LanValidationError('目录清单过大或格式错误'); // 不开始落盘。
  }
  const manifest: LanTransferManifestEntry[] = []; // 收集已校验条目。
  const kinds = new Map<string, boolean>(); // 大小写无关的路径与目录类型。
  let bytes = 0; // 累计普通文件字节。
  for (const rawEntry of raw as unknown[]) { // rawEntry 为边界未知单项，避免 Array.isArray 推导为 any。
    if (!rawEntry || typeof rawEntry !== 'object') { // 仅普通对象可作为目录成员。
      throw new LanValidationError('目录成员格式错误'); // 不读取其他类型的属性。
    }
    const value = rawEntry as Record<string, unknown>; // 外部成员只在本边界逐字段收窄。
    if (typeof value.relativePath !== 'string' || typeof value.sizeBytes !== 'number' || !Number.isSafeInteger(value.sizeBytes) || value.sizeBytes < 0) { // 校验边界类型。
      throw new LanValidationError('目录成员格式错误'); // 拒绝非法条目。
    }
    const relativePath = value.relativePath; // 保留原始名称，不 trim 后静默改变来源。
    const parts = relativePath.split('/'); // 拆分根目录内路径。
    const key = relativePath.toLowerCase(); // Windows 大小写冲突键。
    const isDirectory = value.isDirectory === true; // 只接受显式目录标记。
    if (parts.length > 64 || relativePath.length > 2000 || !parts.every(validFileName) || kinds.has(key) || (isDirectory && value.sizeBytes !== 0)) { // 拒绝越界及重复。
      throw new LanValidationError('目录路径重复、越界或不受支持'); // 不写任何文件。
    }
    kinds.set(key, isDirectory); // 登记类型供父子冲突检查。
    bytes += value.sizeBytes; // 合计所有文件大小。
    manifest.push({
      // 授权根目录内的相对路径。
      relativePath,
      // 成员预期大小，单位字节。
      sizeBytes: value.sizeBytes,
      // 是否为空目录或目录条目。
      isDirectory
    }); // 仅保留受支持字段。
  }
  for (const entry of manifest) { // entry 为已通过单项校验的成员。
    const parts = entry.relativePath.toLowerCase().split('/'); // 检查每层父路径不能是普通文件。
    parts.pop(); // 排除自身。
    while (parts.length) { // 逐层检查父项。
      if (kinds.get(parts.join('/')) === false) { // 普通文件不能再包含成员。
        throw new LanValidationError('目录清单存在文件与目录冲突'); // 拒绝不一致清单。
      }
      parts.pop(); // 检查上一层。
    }
  }
  if (!Number.isSafeInteger(bytes) || bytes !== total) { // 大小合计必须可信且一致。
    throw new LanValidationError('目录总长度不一致'); // 禁止接收截断目录。
  }
  return manifest; // 返回无私有身份信息的目录清单。
}
/** selectedPath 为主进程可信选择路径；返回授权摘要，扫描异步且拒绝链接，失败不颁发令牌。 */
export async function authorizeSource(selectedPath: string): Promise<AuthorizedItem> {
  const db = getDb(); // 固定本次扫描所属资料库。
  const sourcePath = path.resolve(selectedPath); // 规范主进程提供的路径。
  const rootStat = await fs.promises.lstat(sourcePath); // 不跟随根链接。
  const realRoot = await fs.promises.realpath(sourcePath); // 检查根目录及祖先实际解析结果。
  if (rootStat.isSymbolicLink() || realRoot.toLowerCase() !== sourcePath.toLowerCase() || (!rootStat.isFile() && !rootStat.isDirectory()) || !validFileName(path.basename(sourcePath))) { // 拒绝链接与特殊对象。
    throw new LanValidationError('所选路径包含链接或不受支持的名称'); // 不授权不确定来源。
  }
  const source: AuthorizedSource = {
    // 仅本机保存的原文件根路径。
    sourcePath, // 系统选择器提供并解析的根路径。
    // 文件或目录的展示名称。
    name: path.basename(sourcePath), // 安全展示名称。
    // 任务声明的总字节数。
    totalBytes: 0, // 扫描前总字节初始化为零。
    // 是否按目录清单接收。
    isFolder: rootStat.isDirectory(), // 根对象是否目录。
    // 不含绝对路径的目录成员清单。
    manifest: [], // 对外无路径目录清单。
    // 本机逐文件身份快照。
    entryList: [], // 本机逐文件身份快照。
  };
  /** relativePath 为根目录内路径；递归登记成员，无返回值，权限/超限错误向上传播。 */
  async function scan(relativePath: string): Promise<void> {
    const target = relativePath ? path.join(sourcePath, relativePath) : sourcePath; // 只使用扫描生成的路径。
    const stat = await fs.promises.lstat(target); // 每项拒绝符号链接。
    if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) { // 不跟随目录 junction。
      throw new LanValidationError('所选内容包含链接或特殊文件'); // 整项失败，不悄悄漏传。
    }
    if (relativePath) { // 根目录自身不进入相对清单。
      source.manifest.push({
        // 授权根目录内的相对路径。
        relativePath,
        // 成员预期大小，单位字节。
        sizeBytes: stat.isDirectory() ? 0 : stat.size,
        // 是否为空目录或目录条目。
        isDirectory: stat.isDirectory()
      }); // 保留空目录。
      if (source.manifest.length > MAX_MANIFEST_ENTRIES) { // 限制扫描内存。
        throw new LanValidationError('目录成员超过两万项'); // 中止扫描。
      }
    }
    if (stat.isDirectory()) { // 目录异步遍历，避免同步阻塞主进程。
      const nameList = await fs.promises.readdir(target); // 当前层成员名称。
      nameList.sort(); // 固定重试/恢复顺序。
      for (const name of nameList) { // name 为本机目录成员。
        if (!validFileName(name)) { // 目标平台不支持的名称必须报告。
          throw new LanValidationError('目录包含不受支持的文件名'); // 不自动改名。
        }
        await scan(relativePath ? relativePath + '/' + name : name); // 扫描下一项。
      }
    }
    else {
      source.totalBytes += stat.size; // 统计普通文件字节。
      source.entryList.push({
        // 授权根目录内的相对路径。
        relativePath,
        // 授权时文件长度，单位字节。
        size: stat.size,
        // 授权时修改时间，单位毫秒。
        mtime: stat.mtimeMs,
        // 原文件身份编号。
        ino: stat.ino,
        // 原文件所在设备编号。
        dev: stat.dev
      }); // 保留逐文件身份。
    }
  }
  await scan(''); // 授权前完整扫描。
  if (source.isFolder) { // 对扫描结果使用与网络相同的路径限制。
    validateManifest(source.manifest, source.totalBytes); // 验证总长与冲突。
  }
  for (const [token, record] of tokenMap) { // 清除过期及其他资料库授权。
    if (record.expires < Date.now() || record.db !== db) { // 仅保留当前有效记录。
      tokenMap.delete(token); // 释放来源引用。
    }
  }
  if (getDb() !== db || tokenMap.size >= 200) { // 扫描期间切库或堆积过多授权。
    throw new LanValidationError('授权已失效或待发送项目过多，请重新选择'); // 防止跨库消费。
  }
  const sourceToken = 'src_' + randomUUID(); // 随机本机能力令牌。
  tokenMap.set(sourceToken, {
    // 主进程授权得到的本机源快照。
    source,
    // 当前操作绑定的数据库实例。
    db,
    // 授权失效时间，Unix 毫秒。
    expires: Date.now() + SOURCE_TOKEN_TTL_MS
  }); // 十分钟有效。
  return {
    // 短期随机授权令牌，不含路径。
    sourceToken,
    // 文件或目录的展示名称。
    name: source.name,
    // 任务声明的总字节数。
    totalBytes: source.totalBytes,
    // 是否按目录清单接收。
    isFolder: source.isFolder
  }; // 不返回原路径。
}
/** token 为页面传入授权；返回当前库有效记录，非法/过期抛校验错误，不消费。 */
export function getAuthorizedSource(token: string): SourceAuthorization {
  const record = tokenMap.get(token); // 只从可信登记表读取。
  if (!record || record.db !== getDb() || record.expires < Date.now()) { // 拒绝伪造或跨库令牌。
    throw new LanValidationError('文件授权已失效，请重新选择'); // 页面可读提示。
  }
  return record; // 同步创建事务后在记录上绑定 taskId，实现响应丢失幂等。
}
/** tokenList 为页面取消确认的令牌；无返回值，仅释放尚未绑定的授权。 */
export function releaseSources(tokenList: string[]): void {
  for (const token of tokenList) { // token 为单项授权编号。
    if (!tokenMap.get(token)?.taskId) { // 已创建任务的授权不可通过取消确认撤销。
      tokenMap.delete(token); // 释放未使用记录。
    }
  }
}
/** source 为私有快照、index 为文件下标；返回已验证文件句柄，变化时关闭并抛安全错误。 */
export async function openSource(source: AuthorizedSource, index: number): Promise<fs.promises.FileHandle> {
  const entry = source.entryList[index]; // 仅允许快照内文件。
  if (!entry) { // 拒绝越界下标。
    throw new LanValidationError('源文件编号无效'); // 不解析外部路径。
  }
  const target = source.isFolder ? path.join(source.sourcePath, entry.relativePath) : source.sourcePath; // 由可信条目拼接。
  const real = await fs.promises.realpath(target); // 检查祖先链接替换。
  const stat = await fs.promises.lstat(target); // 检查最终条目不是链接。
  if (real.toLowerCase() !== target.toLowerCase() || stat.isSymbolicLink()) { // 不读取替换后的链接。
    throw new LanValidationError('源文件已变更，请重新选择发送'); // 终止旧断点。
  }
  const handle = await fs.promises.open(target, 'r'); // 从同一句柄复核并读取。
  const opened = await handle.stat(); // 对真正打开的对象检查身份。
  if (!opened.isFile() || opened.size !== entry.size || opened.mtimeMs !== entry.mtime || opened.ino !== entry.ino || opened.dev !== entry.dev) { // 不拼接变化内容。
    await handle.close(); // 失败释放句柄。
    throw new LanValidationError('源文件已变更，请重新选择发送'); // 不暴露原路径。
  }
  return handle; // 生命周期由调用方的 pipeline 负责。
}
/** source 为可信私有快照；复核全部文件仍与授权一致，无返回值，变化时抛错。 */
export async function verifySource(source: AuthorizedSource): Promise<void> {
  if (source.isFolder) { // 空目录也必须确认源仍存在且没有被替换为链接。
    const root = await fs.promises.lstat(source.sourcePath); // 不跟随根链接。
    if (!root.isDirectory() || root.isSymbolicLink()) { // 目录变化不允许提交旧任务。
      throw new LanValidationError('源目录已变更，请重新选择发送'); // 不暴露绝对路径。
    }
  }
  for (const [index] of source.entryList.entries()) { // index 为文件下标，目录本身没有字节流。
    const handle = await openSource(source, index); // 完成前逐文件复核身份和长度。
    await handle.close(); // 不长期占用目录全部句柄。
  }
}
