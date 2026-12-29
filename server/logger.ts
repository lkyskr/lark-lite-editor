/** 本地单进程日志。仅记录固定操作名和受控原因，避免输出请求、异常原文及堆栈。 */
import { DATA_DIR } from './db/connection'; // 与当前资料库共用隔离根目录。
import fs from 'node:fs'; // 同步追加，保证退出前的事件不会滞留在应用队列。
import path from 'node:path'; // 在资料库专属目录中生成固定文件名。

export const log = createLogger(path.join(DATA_DIR, 'logs')); // 路由与后台调度共享写入器，首次输出时建目录。
const maxBytes = 1024 * 1024; // 每份日志上限 1 MiB，按 UTF-8 字节数判断。
const archiveCount = 3; // 最多额外保留三份，编号越小越新。
const safeCodes = new Set([ // 只放行已知系统错误码，禁止把任意业务字段写入日志。
  'ENOSPC', 'EACCES', 'EPERM', 'ENOENT', 'EEXIST', 'ENOTDIR', 'EROFS', 'EBUSY',
  'EADDRINUSE', 'EMFILE', 'EIO', 'ERR_SQLITE_ERROR', 'ERR_SQLITE_BUSY',
]);

/** 从未知异常 error 提取安全分类，返回固定原因或已知错误码。 */
function classify(error: unknown): string {
  // 匹配已知故障时只返回分类，原始消息可能包含文件路径或用户内容。
  const message = error instanceof Error ? error.message : ''; // 非标准异常不做字符串转换。
  if (/SQLITE_FULL|disk is full|ENOSPC/i.test(message)) return '磁盘空间不足';
  if (/database is locked/i.test(message)) return '数据库被锁定';
  if (message.includes('缺少正文引用的图片')) return '备份缺图';
  if (message.includes('备份目录不能放在图片目录内')) return '备份目录配置无效';
  if (message.startsWith('拒绝恢复') || message.includes('校验失败')) return '备份校验失败';
  // 原生文件和数据库异常通常带有 code，未知值统一降级。
  if (error instanceof Error && 'code' in error && typeof error.code === 'string' && safeCodes.has(error.code)) {
    return error.code;
  }
  return error instanceof TypeError ? '类型错误' : '未分类异常'; // 不推测其他错误的具体内容。
}

/** 为目录 directory 创建写入函数，首次记录时才创建目录。 */
export function createLogger(directory: string) {
  const file = path.join(directory, 'server.jsonl'); // 当前日志，重启后继续追加。
  /** level 为严重程度，operation 仅传固定操作描述，error 为待分类异常。无返回值。 */
  return function log(level: 'info' | 'warn' | 'error', operation: string, error?: unknown): void {
    const line = JSON.stringify({ // 一行一个事件，便于按时间和操作检索。
      time: new Date().toISOString(), // UTC 时间，精确到毫秒。
      level, // 控制终端输出通道。
      operation, // 调用方定义的事件，不能拼接业务数据。
      reason: level === 'error' ? classify(error) : undefined, // 普通事件省略原因字段。
    }) + '\n'; // 以换行分隔相邻事件。
    console[level](line.trimEnd()); // 文件不可写时终端仍有同一条脱敏记录。
    try {
      fs.mkdirSync(directory, { recursive: true }); // 目录被移除后下次写入可自行恢复。
      const size = fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0; // 首次写入已有字节数为零。
      if (size + Buffer.byteLength(line) > maxBytes) { // 整条事件放入新文件，避免拆行。
        for (let index = archiveCount; index >= 1; index -= 1) { // 从最旧一份开始替换，避免覆盖较新的记录。
          const source = index === 1 ? file : file + '.' + (index - 1); // 当前文件最后归档为第一份。
          if (fs.existsSync(source)) { // 未达到保留上限时跳过不存在的档案。
            fs.renameSync(source, file + '.' + index); // 同目录重命名并替换过期档案。
          }
        }
      }
      fs.appendFileSync(file, line, { mode: 0o600 }); // 新建时仅授予所有者读写权限（支持该权限的平台）。
    } catch (failure) { // 日志故障不能改变业务操作结果，也不能递归调用日志函数。
      console.error('日志文件写入失败', classify(failure)); // 仅向终端报告安全原因。
    }
  };
}
