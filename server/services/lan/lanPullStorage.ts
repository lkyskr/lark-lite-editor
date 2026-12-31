/** 新文件引擎的断点写入、共享限速与同盘提交；网络层和助手复用。 */
import fs from 'node:fs'; // 句柄读写和目标身份校验。
import path from 'node:path'; // 生成完整任务临时名。
import { Readable, Transform } from 'node:stream'; // 有界背压流。
import { pipeline } from 'node:stream/promises'; // 等待流和句柄关闭。
import { setTimeout as delay } from 'node:timers/promises'; // 可取消限速等待。
import { getActiveDbPaths, getDb } from '../../db/connection'; // 私有字段不进入公共任务。
import { getLanSettings, LanValidationError } from './lanStore'; // 本机保存与限速设置。
import { applyTransferAction, getLanTransferById, listLanTransfers } from './lanTransfers'; // 显式完成状态。
import { openSource, verifySource } from './lanSources'; // 原文件身份校验。
import type { AuthorizedSource } from './lanSources'; // 本机可信快照。
import type { LanFileTransfer } from '../../../src/types/lan'; // 公共任务契约。
/** 文件任务私有状态，仅服务端读取。 */
export interface TransferPrivate {
  source_json: string; // 本机源快照。
  remote_id: string; // 发送方原任务编号。
  attempt: number; // 取消后重试的代号。
  revision: number; // 共享控制修订号。
  accepted: number; // 用户已同意接收。
  part_path: string; // 同盘临时路径。
  commit_target: string; // 正在提交的正式目标。
  backup_path: string; // 目录覆盖受管备份。
  pending_action: string; // 接收端待同步控制动作。
}
/** id 为本机任务编号；返回私有状态，不存在抛校验异常。 */
export function transferPrivate(id: string): TransferPrivate {
  const row = getDb().prepare('SELECT source_json,remote_id,attempt,revision,accepted,part_path,commit_target,backup_path,pending_action FROM lan_transfers WHERE id=?').get(id); // 禁止将结果用于 HTTP 响应。
  if (!row) { // 不解析不存在任务。
    throw new LanValidationError('文件任务不存在'); // 安全错误。
  }
  return row as unknown as TransferPrivate; // schema 保证字段类型。
}
/** 在途任务资源。 */
interface ActiveWork {
  controller: AbortController; // 暂停、取消立即中断流。
  work: Promise<void>; // 所有句柄关闭后完成。
  db: ReturnType<typeof getDb>; // 隔离切库。
  attempt: number; // 隔离旧尝试。
}
export const activeTransfers = new Map<string, ActiveWork>(); // 接收与助手共用三任务并发名额。
const budgets = new Map<string, number>(); // 每方向下次可传时间，单位单调毫秒。
const PROGRESS_INTERVAL_MS = 500; // 数据库进度节流间隔，暂停和完成不等待此周期。
/** 无参数；启动时有限恢复提交中断任务，仅处理固定任务名，绝不猜测认定完成。 */
export function recoverInterruptedTransfers(): void {
  for (const task of listInterruptedTasks()) { // task 为带未完成提交标记的本机任务。
    const state = transferPrivate(task.id); // 最小提交记录。
    const temporary = partPath(task); // 首先校验临时对象归属。
    const target = path.resolve(state.commit_target); // 仅使用已记录的本机目标。
    const backup = temporary + '.previous'; // 当前任务唯一合法备份名。
    if (path.dirname(target) !== path.dirname(temporary) || !fs.existsSync(path.dirname(target)) || fs.realpathSync(path.dirname(target)).toLowerCase() !== path.dirname(target).toLowerCase()) { // 非同目录或祖先链接记录不自动处理。
      applyTransferAction(task.id, 'fail', {
        // 可安全展示的错误说明，不含原始路径。
        errorMessage: '保存记录异常，请核对保存位置后另存为'
      }); // 保留全部对象。
      continue; // 不操作任意恢复路径。
    }
    if (state.backup_path === backup && fs.existsSync(backup) && !fs.existsSync(target) && !fs.lstatSync(backup).isSymbolicLink()) { // 覆盖中断时先恢复旧目录。
      fs.renameSync(backup, target); // 只恢复本任务受管备份，不删除任何已有目标。
    }
    if (fs.existsSync(temporary) && !state.backup_path) { // 新文件尚未移动，允许保留断点重试。
      getDb().prepare("UPDATE lan_transfers SET commit_target='' WHERE id=?").run(task.id); // 清除未完成意图，仍需用户重试。
    }
    applyTransferAction(task.id, 'fail', {
      // 可安全展示的错误说明，不含原始路径。
      errorMessage: '上次保存中断，请核对保存位置后重试或另存为'
    }); // 不凭同名同长度标记完成。
  }
}
/** 无参数；返回需要有限恢复的任务摘要，不包含历史完成记录。 */
function listInterruptedTasks(): LanFileTransfer[] {
  return listLanTransfers().filter((task) => task.fileProto === 2 && task.status !== 'completed' && Boolean(transferPrivate(task.id).commit_target)); // task 为当前本机摘要。
}
/** 无参数；仅清理当前资料库旧协议任务对应的普通暂存文件，不递归删除目录。 */
export async function cleanupLegacyStaging(): Promise<void> {
  const directory = path.join(getActiveDbPaths().dataDir, 'lan-staging'); // 固定应用暂存目录。
  if (!fs.existsSync(directory) || fs.lstatSync(directory).isSymbolicLink() || fs.realpathSync(directory).toLowerCase() !== directory.toLowerCase()) { // 路径被链接替换时完全保留。
    return; // 不操作归属不确定的位置。
  }
  const rows = getDb().prepare('SELECT id FROM lan_transfers WHERE file_proto=0').all(); // 只读取已停止的旧任务。
  for (const row of rows) { // row 为旧任务编号行。
    const id = String(row.id); // 固定内部任务名。
    if (!/^(xfer|recv)_[a-z0-9_]+$/i.test(id)) { // 不接受恢复库中的任意路径名。
      continue; // 保留不确定项。
    }
    for (const suffix of ['', '.upload']) { // suffix 为旧完整暂存或未完成上传后缀。
      const target = path.join(directory, id + suffix); // 不包含原始文件名称。
      if (fs.existsSync(target) && fs.lstatSync(target).isFile() && !fs.lstatSync(target).isSymbolicLink()) { // 只删除受管普通文件。
        await fs.promises.unlink(target); // 不清理任何用户原路径。
      }
    }
  }
}
/** signal 为取消信号、direction 为预算方向、onBytes 为块计数回调；返回限速背压流，错误交 pipeline。 */
export function meteredStream(signal: AbortSignal, direction: string, onBytes: (bytes: number) => void): Transform {
  return new Transform({
    /** chunk 为二进制块，encoding 为编码，done 为块完成回调；异步等待预算后输出。 */
    transform(chunk: Buffer, _encoding, done) {
      const rate = getLanSettings().speedLimitMbps * 1000000; // 业务单位为 MB/s，不能除以 8。
      const now = performance.now(); // 单调毫秒。
      const start = rate ? Math.max(now, budgets.get(direction) ?? now) : now; // 全部同方向任务共享预约。
      budgets.set(direction, rate ? start + chunk.length / rate * 1000 : now); // 每块预约带宽，内存不随文件增长。
      void delay(Math.max(0, start - now), undefined, {
        // 任务取消或请求超时信号。
        signal
      }).then(() => {
        onBytes(chunk.length); // 计数仅用于进度，落盘后仍复核 stat。
        done(null, chunk); // 通过背压向下游输出。
      }).catch((error: Error) => done(error)); // 错误和计数异常传给 pipeline。
    },
  });
}
/** target 为本机路径；创建并核验父目录，链接替换时抛校验错误。 */
async function checkParent(target: string): Promise<void> {
  const parent = path.dirname(target); // 待校验父目录。
  await fs.promises.mkdir(parent, {
    // 仅在受管目录中递归创建或清理。
    recursive: true
  }); // 仅接收确认后使用。
  if ((await fs.promises.realpath(parent)).toLowerCase() !== path.resolve(parent).toLowerCase()) { // 拒绝祖先链接。
    throw new LanValidationError('保存位置包含链接，请选择普通目录'); // 不写链接目标。
  }
}
/** task 为本机任务；返回固定受管临时路径，非法归属抛错，不创建文件。 */
export function partPath(task: LanFileTransfer): string {
  const state = transferPrivate(task.id); // 当前尝试记录。
  const name = '.lark-' + task.id + '-' + state.attempt + '.part'; // 使用完整任务 ID，避免碰撞。
  const target = state.part_path || path.join(path.dirname(path.resolve(task.savePath)), name); // 同盘临时位置。
  if (!path.isAbsolute(target) || path.basename(target) !== name) { // 恢复记录不允许任意清理。
    throw new LanValidationError('临时文件归属不明，请重新发送'); // 保留现场。
  }
  getDb().prepare('UPDATE lan_transfers SET part_path=? WHERE id=?').run(target, task.id); // 固定恢复路径。
  return target; // 不含外部提供的临时文件名。
}
/** task 为活动任务、signal 为取消信号、load 按文件编号和偏移打开数据流；写入后提交，无完整暂存复制。 */
export async function receiveToDisk(task: LanFileTransfer, signal: AbortSignal, load: (index: number, offset: number) => Promise<Readable>, verify?: () => Promise<void>): Promise<void> {
  const db = getDb(); // 固定资料库实例。
  const state = transferPrivate(task.id); // 固定尝试代号。
  const temporary = partPath(task); // 本任务受管对象。
  if (state.commit_target) { // 上次提交是否成功不明确。
    throw new LanValidationError('上次保存中断，请核对保存位置后另存为'); // 不自动二次覆盖。
  }
  await checkParent(temporary); // 验证目标祖先。
  if (task.isFolder) { // 空根目录同样需要落盘。
    await fs.promises.mkdir(temporary, {
      // 仅在受管目录中递归创建或清理。
      recursive: true
    }); // 创建受管根。
    const root = await fs.promises.lstat(temporary); // 拒绝预置链接。
    if (!root.isDirectory() || root.isSymbolicLink()) { // 类型必须匹配。
      throw new LanValidationError('临时目录类型异常'); // 不跟随链接。
    }
  }
  const fileList = task.isFolder ? task.manifest.filter((entry) => !entry.isDirectory) : [{
      // 授权根目录内的相对路径。
      relativePath: '',
      // 成员预期大小，单位字节。
      sizeBytes: task.totalBytes
    }]; // 文件编号不含目录条目。
  let completedBytes = 0; // 已验证成员总长度。
  let lastProgress = 0; // 最近落库毫秒。
  /** 无参数；检查当前运行未取消、切库或被新尝试替代，失败抛错。 */
  function checkCurrent(): void {
    signal.throwIfAborted(); // 先响应控制操作。
    if (getDb() !== db || transferPrivate(task.id).attempt !== state.attempt || getLanTransferById(task.id)?.status !== 'transferring') { // 阻止旧回调写库。
      throw new Error('传输状态已变化'); // pipeline 随后清理句柄。
    }
  }
  for (const entry of task.manifest) { // entry 为边界校验后的目录成员。
    if (entry.isDirectory) { // 显式创建空目录。
      const directory = path.join(temporary, entry.relativePath); // 根内路径。
      await checkParent(directory); // 先核验父路径。
      await fs.promises.mkdir(directory, {
        // 仅在受管目录中递归创建或清理。
        recursive: true
      }); // 保留空目录。
      if ((await fs.promises.lstat(directory)).isSymbolicLink()) { // 最终项也不能是链接。
        throw new LanValidationError('临时目录已被替换'); // 停止写入。
      }
    }
  }
  for (const [index, entry] of fileList.entries()) { // index 为文件下标，entry 为预期长度与路径。
    checkCurrent(); // 开始成员前检查状态。
    const output = task.isFolder ? path.join(temporary, entry.relativePath) : temporary; // 受管输出路径。
    await checkParent(output); // 创建并校验父路径。
    let handle: fs.promises.FileHandle; // 本成员唯一写入句柄。
    try {
      handle = await fs.promises.open(output, 'wx'); // 首次独占创建。
    }
    catch (error) { // error 为已有临时对象或磁盘错误。
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') { // 非冲突不当成续传。
        throw error; // 保留原始分类供上层处理。
      }
      const existing = await fs.promises.lstat(output); // 检查已有对象类型。
      if (!existing.isFile() || existing.isSymbolicLink()) { // 不打开链接或目录。
        throw new LanValidationError('临时文件已被替换'); // 保护外部对象。
      }
      handle = await fs.promises.open(output, 'r+'); // 使用明确偏移，不盲目追加。
    }
    try {
      const offset = (await handle.stat()).size; // 实际长度才是恢复偏移。
      if (offset > entry.sizeBytes) { // 禁止静默截断超长数据。
        throw new LanValidationError('临时文件长度异常，请重新发送'); // 保留现场。
      }
      if (offset < entry.sizeBytes) { // 空文件和已收齐成员不请求空 Range。
        const input = await load(index, offset); // 网络或本机原文件流。
        let received = offset; // 当前成员计数。
        const meter = meteredStream(signal, 'receive', (bytes) => {
          checkCurrent(); // 旧运行不能继续推进。
          received += bytes; // 累计成员进度。
          if (received > entry.sizeBytes) { // 阻止超长正文进入文件。
            throw new LanValidationError('接收内容超出声明长度'); // pipeline 中止。
          }
          if (Date.now() - lastProgress >= PROGRESS_INTERVAL_MS) { // 每半秒最多一次落库。
            applyTransferAction(task.id, 'progress', {
              // 当前实际确认的任务进度，单位字节。
              transferredBytes: completedBytes + received
            }); // 不自动完成。
            lastProgress = Date.now(); // 更新节流时点。
          }
        });
        let position = offset; // 当前明确写入位置，避免 FileHandle 与 WriteStream 双重持有关闭权。
        await pipeline(input, meter, async (chunks) => {
          for await (const chunk of chunks) { // chunk 为单个有界 Buffer。
            checkCurrent(); // 每次落盘前响应取消。
            let written = 0; // 本块已经写入的字节数，处理系统短写。
            while (written < chunk.length) { // 直到本块完整落盘才读取下一块。
              const result = await handle.write(chunk, written, chunk.length - written, position + written); // 在真实偏移显式写入。
              if (!result.bytesWritten) { // 零长度写入不能无限循环。
                throw new LanValidationError('磁盘未能写入文件'); // 保留可恢复断点。
              }
              written += result.bytesWritten; // 推进本块已写入长度。
            }
            position += written; // 推进下一个块的真实位置。
          }
        }, {
          // 任务取消或请求超时信号。
          signal
        }); // pipeline 结束后 finally 独占关闭句柄。
      }
      if ((await handle.stat()).size !== entry.sizeBytes) { // 拒绝短流。
        throw new LanValidationError('文件接收不完整，可重试续传'); // 保留真实断点。
      }
    }
    finally {
      await handle.close(); // 暂停取消后也须关闭才能清理/重试。
    }
    completedBytes += entry.sizeBytes; // 当前成员完整。
  }
  await verify?.(); // 包括零字节文件和已收齐断点，也必须核对源快照。
  checkCurrent(); // 提交前最后检查。
  await finishFile(task); // 提交中由标记阻止新控制动作，等待兼容文件系统的独占发布。
}
/** task 为已收齐任务；同盘提交并保护旧目标，异常保留 part 和有限恢复信息。 */
export async function finishFile(task: LanFileTransfer): Promise<void> {
  const temporary = partPath(task); // 已收齐对象。
  const policy = getLanSettings().sameNamePolicy; // 用户选择的冲突策略。
  let target = path.resolve(task.savePath); // 正式目标。
  const parsed = path.parse(target); // 自动改名保留扩展名。
  let backup = ''; // 目录覆盖备份路径。
  if (fs.existsSync(target)) { // 提交前检查冲突。
    if (policy === 'ask') { // 等待另存为。
      throw new LanValidationError('目标位置已存在同名文件，请使用另存为'); // 不覆盖。
    }
    if (policy === 'rename') { // 分配未使用的名称。
      for (let index = 1; fs.existsSync(target); index += 1) { // index 为改名序号。
        target = path.join(parsed.dir, parsed.name + ' (' + index + ')' + parsed.ext); // 保全旧目标。
      }
    }
    else {
      const stat = fs.lstatSync(target); // 覆盖必须类型一致。
      if (stat.isSymbolicLink() || stat.isDirectory() !== task.isFolder) { // 拒绝链接/类型冲突。
        throw new LanValidationError('目标类型不同或包含链接，不能覆盖'); // 保全旧内容。
      }
      if (task.isFolder) { // 非空目录需先保留旧目标。
        backup = temporary + '.previous'; // 当前任务专有备份。
        if (fs.existsSync(backup)) { // 不覆盖未核对备份。
          throw new LanValidationError('存在上次覆盖备份，请先核对保存位置'); // 保留现场。
        }
      }
    }
  }
  getDb().prepare('UPDATE lan_transfers SET commit_target=?,backup_path=? WHERE id=?').run(target, backup, task.id); // 最小提交标记。
  try {
    if (backup) { // 先保全已有目录。
      fs.renameSync(target, backup); // 失败不删除原目标。
    }
    if (!task.isFolder && policy !== 'overwrite') { // 独占发布避免 exists/rename 覆盖竞态。
      try {
        fs.linkSync(temporary, target); // 目标被抢占则失败，不覆盖。
      }
      catch (error) { // error 为文件系统/沙箱不支持硬链接或目标冲突。
        if (!['EPERM', 'ENOTSUP', 'ENOSYS'].includes(String((error as NodeJS.ErrnoException).code))) { // EEXIST 不能降级覆盖。
          throw error; // 保留冲突供用户另存为。
        }
        await fs.promises.copyFile(temporary, target, fs.constants.COPYFILE_EXCL); // 不支持链接时安全独占复制，明确接受额外 IO。
      }
      fs.unlinkSync(temporary); // 发布后删除临时名称。
    }
    else {
      if (task.isFolder && fs.existsSync(target)) { // 不向已有目录合并。
        throw new LanValidationError('保存目标已被占用，请另存为'); // 保护抢占目标。
      }
      fs.renameSync(temporary, target); // 同盘提交，EXDEV 不降级危险复制。
    }
    getDb().prepare("UPDATE lan_transfers SET save_path=?,commit_target='',part_path='' WHERE id=?").run(target, task.id); // 保存真实位置。
    applyTransferAction(task.id, 'complete'); // 正式文件成功后才完成。
  }
  catch (error) { // error 为提交失败。
    if (backup && fs.existsSync(backup) && !fs.existsSync(target)) { // 未发布新目录时恢复旧目标。
      fs.renameSync(backup, target); // 有限补偿，失败仍留备份。
    }
    if (fs.existsSync(temporary)) { // part 仍在可重新选目标。
      getDb().prepare("UPDATE lan_transfers SET commit_target='',backup_path='' WHERE id=?").run(task.id); // 不误认为提交完成。
    }
    throw error; // 任务失败，不能回执成功。
  }
  if (backup) { // 完成后异步清理旧目录，不同步阻塞大量小文件。
    void fs.promises.rm(backup, {
      // 仅在受管目录中递归创建或清理。
      recursive: true
    }).catch(() => {
    }); // 清理失败保留备份，由用户核对，不反转完成状态。
  }
}
/** task 为已停止取消任务；只清理其受管 part，提交目标和原路径不删除。 */
export async function cleanupPart(task: LanFileTransfer): Promise<void> {
  const state = transferPrivate(task.id); // 检查是否有可清理对象。
  if (!state.part_path || state.commit_target || state.backup_path) { // 提交不明时保留。
    return; // 不猜测删除。
  }
  const temporary = partPath(task); // 验证完整任务名。
  await checkParent(temporary); // 拒绝祖先链接。
  if (fs.existsSync(temporary)) { // 检查最终对象。
    const stat = await fs.promises.lstat(temporary); // 不跟随链接。
    if (!stat.isSymbolicLink()) { // 仅清理普通受管对象。
      await fs.promises.rm(temporary, {
        // 仅在受管目录中递归创建或清理。
        recursive: stat.isDirectory(),
        // 允许目标不存在，不能据此越界清理。
        force: true
      }); // 所属流已关闭。
    }
  }
  getDb().prepare("UPDATE lan_transfers SET part_path='' WHERE id=? AND attempt=? AND part_path=?").run(task.id, state.attempt, temporary); // 异步旧清理不能清空新尝试路径。
}
/** task 为助手任务、signal 为取消信号；从原文件复制，禁止目标位于源自身或内部。 */
export async function copyAssistant(task: LanFileTransfer, signal: AbortSignal): Promise<void> {
  const source = JSON.parse(transferPrivate(task.id).source_json) as AuthorizedSource; // 可信私有快照。
  const relation = path.relative(source.sourcePath, path.resolve(task.savePath)); // 检查同源及子目录。
  if (!relation || (source.isFolder && !relation.startsWith('..') && !path.isAbsolute(relation))) { // 禁止递归复制回原目录。
    throw new LanValidationError('保存位置不能是原文件或原目录内部'); // 不读写原目标。
  }
  await receiveToDisk(task, signal, async (index, offset) => {
    const handle = await openSource(source, index); // 检查原文件身份。
    return handle.createReadStream({
      // 真实断点的起始字节偏移。
      start: offset
    }); // pipeline 负责关闭。
  }, () => verifySource(source)); // 无参数回调，提交前再次验证所有源文件。
}
/** 无参数；中断全部接收/助手任务并等待句柄关闭，退出/恢复前必须 await。 */
export async function drainTransfers(): Promise<void> {
  for (const active of activeTransfers.values()) { // active 为在途任务资源。
    active.controller.abort(); // 立即停止流。
  }
  await Promise.allSettled([...activeTransfers.values()].map((active) => active.work)); // active 为逐项等待对象。
  budgets.clear(); // 不继承旧限速预约。
}
