/** 本机文件队列的字节存储。只接收应用生成的任务编号，用户确认后才写接收目录。 */
import fs from 'node:fs'; // 在本机暂存分片。
import path from 'node:path'; // 组装本机路径。
import { pipeline } from 'node:stream/promises'; // 等待字节流写入结束。
import type { Readable } from 'node:stream'; // 请求正文只需可读流能力。
import { getActiveDbPaths, getDb } from '../../db/connection'; // 使用隔离库对应的数据目录。
import { getLanSettings } from './lanStore'; // 读取本机同名文件冲突策略配置。
import { applyTransferAction, getLanTransferById } from './lanTransfers'; // 复用进度与失败状态。
import type { LanFileTransfer } from '../../../src/types/lan'; // 文件与目录任务契约。

/** id 为内部任务编号，返回对应的暂存路径，首次使用时创建目录，非法编号或磁盘失败抛错。 */
export function stagingPath(id: string): string {
  if (!/^(xfer|recv)_[a-z0-9_]+$/i.test(id)) { // 不允许外部路径参与拼接。
    throw new Error('无效的文件任务编号'); // 拒绝越界读写。
  }
  const dir = path.join(getActiveDbPaths().dataDir, 'lan-staging'); // 暂存区随资料库隔离。
  fs.mkdirSync(dir, { recursive: true }); // 确保首次上传可用。
  return path.join(dir, id); // 路径不含原始文件名。
}

/** name 是单段文件名，返回是否可在本机安全创建，拒绝系统设备名和替代数据流。 */
export function validFileName(name: string): boolean {
  return typeof name === 'string' && name.length > 0 && name.length <= 240 // 限制单段名称长度。
    && !/[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(name) // 不接受路径分隔符、控制符和尾部点空格。
    && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name); // 保留 Windows 设备名。
}

// committing 记录正在落盘的任务，防止重复请求同时创建同一文件。
const committing = new Set<string>();

/** task 为已收齐的任务。以独占模式写入真实文件或目录，完成后更新路径和进度，磁盘错误向上传递。 */
export async function finishFile(task: LanFileTransfer): Promise<void> {
  if (committing.has(task.id)) { // 上次收尾还在进行。
    return; // 等待下一次查询已确认状态。
  }
  committing.add(task.id); // 锁定本次落盘。
  try { // 异常时释放锁供重试。
    const staged = stagingPath(task.id); // 只读本任务已确认的暂存数据。
    if (fs.statSync(staged).size !== task.totalBytes) { // 拒绝把短流标为完成。
      throw new Error('文件长度不匹配'); // 保留暂存文件。
    }
    const requested = path.resolve(task.savePath); // 由本机接收设置或另存为指定。
    fs.mkdirSync(path.dirname(requested), { recursive: true }); // 创建本机指定的接收目录。
    const sameNamePolicy = getLanSettings().sameNamePolicy; // 读取用户配置的同名冲突策略（rename/overwrite/ask）。
    const parsed = path.parse(requested); // 保留扩展名供重名时改名。
    let target = requested; // 默认使用选定位置。
    if (fs.existsSync(target)) { // 仅在目标路径已存在时按策略分流处理。
      if (sameNamePolicy === 'ask') { // 「每次询问」策略下禁止静默覆盖或擅自改名，保留暂存并提示另存为。
        applyTransferAction(task.id, 'fail', { errorMessage: '目标位置已存在同名文件，请使用「另存为」选择其他路径' }); // 标记冲突原因。
        return; // 保留暂存文件，等待用户另存为或切换策略。
      }
      if (sameNamePolicy === 'rename') { // 「自动重命名」策略：递增序号寻找首个空闲路径。
        for (let index = 1; fs.existsSync(target); index += 1) { // index 是避免覆盖已有文件的递增序号。
          target = path.join(parsed.dir, parsed.name + ' (' + index + ')' + parsed.ext); // 不破坏已有数据。
        }
      } else if (sameNamePolicy === 'overwrite') { // 「覆盖」策略：仅允许同类型覆盖，防止普通文件误删同名目录。
        const stat = fs.statSync(target); // 检查已有目标类型。
        if (!task.isFolder && stat.isDirectory()) { // 拦截单文件覆盖目录的危险操作。
          throw new Error('目标路径是已有目录，无法直接覆盖'); // 保护用户目录。
        }
        if (task.isFolder) { // 文件夹覆盖前先清理旧目录。
          fs.rmSync(target, { recursive: true, force: true }); // 清理旧同名目录以重新解包。
        }
      }
    }
    if (task.isFolder) { // 目录内每个成员从合并流的指定区间读取。
      fs.mkdirSync(target); // 独占新目录，拒绝合并进外部已有目录。
      let offset = 0; // 当前文件在合并流中的起点，单位字节。
      for (const entry of task.manifest) { // entry 为保留原顺序的文件路径和大小。
        const parts = entry.relativePath.split('/'); // 将目录信息拆成独立片段。
        if (parts.shift() !== task.name || !parts.length || !parts.every(validFileName)) { // 所有子文件必须在同一根目录。
          throw new Error('非法目录清单'); // 禁止路径穿越。
        }
        const output = path.join(target, ...parts); // 输出仅限新建的接收目录。
        fs.mkdirSync(path.dirname(output), { recursive: true }); // 保留多级子目录。
        if (entry.sizeBytes === 0) { // 空文件没有可读字节区间。
          fs.writeFileSync(output, '', { flag: 'wx' }); // 独占创建空文件。
        } else {
          const input = fs.createReadStream(staged, { start: offset, end: offset + entry.sizeBytes - 1 }); // 只读取当前成员。
          await pipeline(input, fs.createWriteStream(output, { flags: 'wx' })); // 等待系统写入完毕。
        }
        offset += entry.sizeBytes; // 推进到下一文件。
      }
    } else if (sameNamePolicy === 'overwrite') { // 覆盖模式下允许替换同名普通文件。
      await fs.promises.copyFile(staged, target); // 覆盖写入目标文件。
    } else {
      await fs.promises.copyFile(staged, target, fs.constants.COPYFILE_EXCL); // 非覆盖模式强制独占写入。
    }
    getDb().prepare('UPDATE lan_transfers SET save_path=? WHERE id=?').run(target, task.id); // 保存最终真实位置。
    applyTransferAction(task.id, 'progress', { transferredBytes: task.totalBytes }); // 写入成功后才上报完成。
    fs.rmSync(staged, { force: true }); // 仅清理当前任务的临时副本。
  } finally {
    committing.delete(task.id); // 正常或异常都释放落盘锁。
  }
}

/** id 是本机发送编号，input 为用户选择的文件流。返回最新任务，上传失败清理半成品并抛错。 */
export async function stageSource(id: string, input: Readable): Promise<LanFileTransfer | null> {
  const task = getLanTransferById(id); // 按本机编号锁定收件人与声明长度。
  if (!task || task.direction !== 'send' || !validFileName(task.name)) { // 仅发送端可提供文件内容。
    throw new Error('无法匹配文件任务'); // 拒绝对接收任务注入数据。
  }
  const file = stagingPath(id); // 发送完成后由队列释放。
  const partial = file + '.upload'; // 未完成时不能进入对端发送循环。
  if (fs.existsSync(file) || fs.existsSync(partial)) { // 防止重复覆盖已提交内容。
    throw new Error('文件已提交'); // 不清除之前的有效数据。
  }
  try {
    await pipeline(input, fs.createWriteStream(partial, { flags: 'wx' })); // 流式写入，避免整文件加载到内存。
    if (fs.statSync(partial).size !== task.totalBytes) { // 校验客户端声明长度。
      throw new Error('上传内容不完整'); // 不能发布未写完的任务。
    }
    fs.renameSync(partial, file); // 完整写入后发布暂存文件。
    if (task.conversationId === 'assistant:self') { // 传输助手仅写入本人保存目录。
      await finishFile(task); // 实际保存成功后再完成。
    }
    return getLanTransferById(id); // 返回当前进度。
  } catch (error) { // error 为上传或写盘错误。
    fs.rmSync(partial, { force: true }); // 清理已中断的上传。
    applyTransferAction(id, 'fail', { errorMessage: '文件暂存失败，请重新选择文件' }); // 不显示虚假进度。
    throw error; // 由路由反馈给发送人。
  }
}
