/** 标准无压缩 ZIP 打包工具，支持 UTF-8 中文路径与二进制图片资源，无第三方依赖。 */

/** 单个待写入 ZIP 的文件或目录条目。 */
export interface ZipEntryInput {
  path: string; // ZIP 内部相对路径，使用正斜线分隔，目录以正斜线结尾。
  data: Uint8Array; // 文件原始字节，目录条目传空字节数组。
  modifiedAt?: number; // 可选修改时间戳（毫秒），默认取当前时间。
}

const ZIP_LOCAL_HEADER_SIGNATURE = 0x04034b50; // 本地文件头固定签名。
const ZIP_CENTRAL_HEADER_SIGNATURE = 0x02014b50; // 中央目录项固定签名。
const ZIP_EOCD_SIGNATURE = 0x06054b50; // 中央目录结束记录固定签名。
const ZIP_VERSION_NEEDED = 20; // ZIP 2.0 兼容版本，支持目录与 UTF-8 标志。
const ZIP_UTF8_FLAG = 0x0800; // 通用位标志第 11 位，声明文件名为 UTF-8 编码。
const ZIP_METHOD_STORE = 0; // 仅存储不压缩，保证图片与文本零依赖快速打包。
const DOS_MIN_YEAR = 1980; // MS-DOS 日期格式允许的最小年份。

/** 预计算的 IEEE CRC-32 查找表（256 项）。 */
const crc32Table = buildCrc32Table(); // 模块加载时初始化一次，避免每次打包重复计算。

/** 无参生成 256 项标准 IEEE CRC-32 查找表，返回无符号 32 位整型数组。 */
function buildCrc32Table(): Uint32Array {
  const table = new Uint32Array(256); // 对应 0 到 255 每个字节的余数表。
  for (let index = 0; index < 256; index += 1) { // index 为当前字节值。
    let value = index; // 初始余数为当前字节本身。
    for (let bit = 0; bit < 8; bit += 1) { // bit 为当前移位次数，共处理 8 位。
      if ((value & 1) !== 0) { // 最低位为 1 时异或标准多项式。
        value = (value >>> 1) ^ 0xedb88320; // 0xedb88320 为 IEEE 802.3 反转多项式。
      } else { // 最低位为 0 时直接右移。
        value = value >>> 1; // 保持无符号右移。
      }
    }
    table[index] = value >>> 0; // 写入无符号 32 位查表项。
  }
  return table; // 返回完整查找表。
}

/** 计算字节数组 data 的标准 IEEE CRC-32 校验值，返回无符号 32 位整数。 */
export function computeCrc32(data: Uint8Array): number {
  let crc = 0xffffffff; // 初始寄存器全为 1。
  for (let index = 0; index < data.length; index += 1) { // index 为当前字节偏移。
    const tableIndex = (crc ^ data[index]) & 0xff; // 取出低 8 位作为查表索引。
    crc = (crc >>> 8) ^ crc32Table[tableIndex]; // 查表并更新校验寄存器。
  }
  return (crc ^ 0xffffffff) >>> 0; // 取反并转为无符号 32 位整数。
}

/** 将毫秒时间戳 timestampMs 转换为 MS-DOS 压缩时间与日期字段。 */
function toDosDateTime(timestampMs: number): { dosTime: number; dosDate: number } {
  const date = new Date(timestampMs); // 按本地时间构造日期对象。
  const year = Math.max(DOS_MIN_YEAR, date.getFullYear()); // 早于 1980 年时钳制到最小值。
  const month = date.getMonth() + 1; // 月份范围 1 到 12。
  const day = date.getDate(); // 日期范围 1 到 31。
  const hours = date.getHours(); // 小时范围 0 到 23。
  const minutes = date.getMinutes(); // 分钟范围 0 到 59。
  const seconds = Math.floor(date.getSeconds() / 2); // DOS 秒数以 2 秒为单位存储。
  const dosTime = (hours << 11) | (minutes << 5) | seconds; // 打包时分秒到 16 位。
  const dosDate = ((year - DOS_MIN_YEAR) << 9) | (month << 5) | day; // 打包年月日到 16 位。
  return { dosTime, dosDate }; // 返回时间与日期双字。
}

/** 将条目列表 entryList 打包为标准 ZIP 字节数组，保留传入顺序与 UTF-8 路径。 */
export function buildZipBytes(entryList: ZipEntryInput[]): Uint8Array {
  const encoder = new TextEncoder(); // 将文件名编码为 UTF-8 字节。
  const localChunkList: Uint8Array[] = []; // 按顺序缓存所有本地头与数据块。
  const centralChunkList: Uint8Array[] = []; // 按顺序缓存所有中央目录项。
  let localOffset = 0; // 当前本地文件头在归档中的起始字节偏移。
  let centralSize = 0; // 中央目录总字节数。

  for (const entry of entryList) { // entry 为单个待打包的文件或目录。
    const normalizedPath = entry.path.replace(/^\/+/, '').replace(/\\/g, '/'); // 规范为相对正斜线路径。
    const nameBytes = encoder.encode(normalizedPath); // 编码路径字节。
    const data = entry.data; // 原始文件字节，目录条目长度为 0。
    const crc32 = computeCrc32(data); // 计算当前数据校验和。
    const { dosTime, dosDate } = toDosDateTime(entry.modifiedAt ?? Date.now()); // 编码时间戳。

    const localHeader = new Uint8Array(30 + nameBytes.length); // 本地文件头固定 30 字节加文件名。
    const localView = new DataView(localHeader.buffer); // 使用小端序写入二进制字段。
    localView.setUint32(0, ZIP_LOCAL_HEADER_SIGNATURE, true); // 写入本地文件头签名。
    localView.setUint16(4, ZIP_VERSION_NEEDED, true); // 写入解压所需版本。
    localView.setUint16(6, ZIP_UTF8_FLAG, true); // 启用 UTF-8 路径编码标志。
    localView.setUint16(8, ZIP_METHOD_STORE, true); // 使用无压缩存储方式。
    localView.setUint16(10, dosTime, true); // 写入最后修改时间。
    localView.setUint16(12, dosDate, true); // 写入最后修改日期。
    localView.setUint32(14, crc32, true); // 写入数据 CRC-32 校验值。
    localView.setUint32(18, data.length, true); // 写入压缩后大小（与原大小一致）。
    localView.setUint32(22, data.length, true); // 写入未压缩大小。
    localView.setUint16(26, nameBytes.length, true); // 写入文件名长度。
    localView.setUint16(28, 0, true); // 无扩展字段。
    localHeader.set(nameBytes, 30); // 写入文件名字节。
    localChunkList.push(localHeader); // 追加本地文件头。
    if (data.length > 0) { // 目录或空文件无需追加空块。
      localChunkList.push(data); // 追加原始数据块。
    }

    const centralHeader = new Uint8Array(46 + nameBytes.length); // 中央目录项固定 46 字节加文件名。
    const centralView = new DataView(centralHeader.buffer); // 使用小端序写入目录元数据。
    centralView.setUint32(0, ZIP_CENTRAL_HEADER_SIGNATURE, true); // 写入中央目录签名。
    centralView.setUint16(4, ZIP_VERSION_NEEDED, true); // 写入创建版本。
    centralView.setUint16(6, ZIP_VERSION_NEEDED, true); // 写入解压所需版本。
    centralView.setUint16(8, ZIP_UTF8_FLAG, true); // 启用 UTF-8 路径编码标志。
    centralView.setUint16(10, ZIP_METHOD_STORE, true); // 使用无压缩存储方式。
    centralView.setUint16(12, dosTime, true); // 写入最后修改时间。
    centralView.setUint16(14, dosDate, true); // 写入最后修改日期。
    centralView.setUint32(16, crc32, true); // 写入数据 CRC-32 校验值。
    centralView.setUint32(20, data.length, true); // 写入压缩后大小。
    centralView.setUint32(24, data.length, true); // 写入未压缩大小。
    centralView.setUint16(28, nameBytes.length, true); // 写入文件名长度。
    centralView.setUint16(30, 0, true); // 无扩展字段。
    centralView.setUint16(32, 0, true); // 无注释字段。
    centralView.setUint16(34, 0, true); // 起始分卷号固定为 0。
    centralView.setUint16(36, 0, true); // 内部文件属性固定为 0。
    const externalAttr = normalizedPath.endsWith('/') ? 0x10 : 0; // 目录设置 DOS 目录位 0x10。
    centralView.setUint32(38, externalAttr, true); // 写入外部文件属性。
    centralView.setUint32(42, localOffset, true); // 写入对应本地文件头偏移量。
    centralHeader.set(nameBytes, 46); // 写入文件名字节。
    centralChunkList.push(centralHeader); // 追加中央目录项。

    localOffset += localHeader.length + data.length; // 推进下一本地文件头偏移。
    centralSize += centralHeader.length; // 累计中央目录总长度。
  }

  const eocd = new Uint8Array(22); // 中央目录结束记录固定 22 字节。
  const eocdView = new DataView(eocd.buffer); // 使用小端序写入结束记录。
  eocdView.setUint32(0, ZIP_EOCD_SIGNATURE, true); // 写入结束记录签名。
  eocdView.setUint16(4, 0, true); // 当前磁盘编号固定为 0。
  eocdView.setUint16(6, 0, true); // 中央目录起始磁盘号固定为 0。
  eocdView.setUint16(8, entryList.length, true); // 本磁盘记录数。
  eocdView.setUint16(10, entryList.length, true); // 总记录数。
  eocdView.setUint32(12, centralSize, true); // 中央目录总字节数。
  eocdView.setUint32(16, localOffset, true); // 中央目录起始字节偏移。
  eocdView.setUint16(20, 0, true); // 归档注释长度为 0。

  const totalBytes = localOffset + centralSize + eocd.length; // 计算最终归档总字节数。
  const archive = new Uint8Array(totalBytes); // 一次性分配连续输出缓冲区。
  let cursor = 0; // 当前写入偏移量。
  for (const chunk of localChunkList) { // 拷贝全部本地头与文件数据。
    archive.set(chunk, cursor); // 写入当前分段。
    cursor += chunk.length; // 推进写入游标。
  }
  for (const chunk of centralChunkList) { // 拷贝全部中央目录项。
    archive.set(chunk, cursor); // 写入当前分段。
    cursor += chunk.length; // 推进写入游标。
  }
  archive.set(eocd, cursor); // 写入中央目录结束记录。
  return archive; // 返回完整标准 ZIP 字节数组。
}

/** 将条目列表 entryList 打包为可下载的 ZIP Blob。 */
export function buildZipBlob(entryList: ZipEntryInput[]): Blob {
  const bytes = buildZipBytes(entryList); // 生成完整 ZIP 二进制内容。
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'application/zip' }); // 构造标准 ZIP 媒体类型对象。
}
