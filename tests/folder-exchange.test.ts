/** K06 文件夹导入导出自动化测试：覆盖标准 ZIP 打包、目录导出相对路径/重名/失败清单及服务端目录节点导入。 */
import assert from 'node:assert/strict'; // 使用严格断言校验数据与边界。
import fs from 'node:fs'; // 仅用于创建与清理临时隔离目录。
import os from 'node:os'; // 获取系统临时目录路径。
import path from 'node:path'; // 拼接临时数据库文件路径。
import { test } from 'node:test'; // 使用 Node.js 原生测试运行器。
import { closeDatabase, initDatabase, listDocumentVersions } from '../server/db'; // 隔离初始化与关闭 SQLite 连接。
import { FileImportError, importFile } from '../server/services/documents/importFile'; // 验证服务端文件夹导入校验与幂等性。
import {
  allocateUniqueExportName, // 校验同级重名递增逻辑。
  exportFolderPackage, // 校验完整目录导出流程。
  sanitizeExportName, // 校验非法文件名清洗。
} from '../src/features/documents/folderExport'; // 目录导出实现。
import { buildZipBytes, computeCrc32 } from '../src/features/documents/zipBuilder'; // 无压缩标准 ZIP 打包工具。
import type { DocItem } from '../src/types/document'; // 文档节点结构类型。

/** 从标准 ZIP 字节数组中解析全部条目名称、数据与 CRC32，用于验证导出包格式正确。 */
function parseZipArchive(archive: Uint8Array): Map<string, { data: Uint8Array; crc32: number }> {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength); // 使用小端序读取头部字段。
  const decoder = new TextDecoder('utf-8', { fatal: true }); // 按 UTF-8 解码文件名。
  const eocdOffset = archive.byteLength - 22; // 无注释时 EOCD 位于末尾 22 字节。
  assert.equal(view.getUint32(eocdOffset, true), 0x06054b50, '缺少标准 EOCD 签名'); // 校验结束记录签名。
  const entryCount = view.getUint16(eocdOffset + 10, true); // 读取中央目录总条目数。
  const centralOffset = view.getUint32(eocdOffset + 16, true); // 读取中央目录起始偏移。

  const result = new Map<string, { data: Uint8Array; crc32: number }>(); // 存放解析出的路径与数据。
  let cursor = centralOffset; // 从中央目录起始位置顺序读取。
  for (let index = 0; index < entryCount; index += 1) { // 遍历每一个中央目录项。
    assert.equal(view.getUint32(cursor, true), 0x02014b50, '中央目录签名错误'); // 校验中央目录签名。
    const flag = view.getUint16(cursor + 8, true); // 读取通用位标志。
    assert.equal((flag & 0x0800) !== 0, true, '必须启用 UTF-8 文件名标志'); // 确认中文路径兼容。
    const crc32 = view.getUint32(cursor + 16, true); // 读取记录的 CRC32。
    const size = view.getUint32(cursor + 24, true); // 读取未压缩字节长度。
    const nameLen = view.getUint16(cursor + 28, true); // 读取文件名长度。
    const extraLen = view.getUint16(cursor + 30, true); // 读取扩展字段长度。
    const commentLen = view.getUint16(cursor + 32, true); // 读取注释长度。
    const localOffset = view.getUint32(cursor + 42, true); // 读取对应本地文件头偏移。
    const entryName = decoder.decode(archive.subarray(cursor + 46, cursor + 46 + nameLen)); // 解码文件名。

    assert.equal(view.getUint32(localOffset, true), 0x04034b50, '本地文件头签名错误'); // 校验本地头签名。
    const localNameLen = view.getUint16(localOffset + 26, true); // 本地头文件名长度。
    const localExtraLen = view.getUint16(localOffset + 28, true); // 本地头扩展字段长度。
    const dataStart = localOffset + 30 + localNameLen + localExtraLen; // 计算文件数据起始位置。
    const data = archive.slice(dataStart, dataStart + size); // 截取原始文件数据。
    assert.equal(computeCrc32(data), crc32, `条目 ${entryName} 的 CRC32 校验不一致`); // 校验数据完整性。
    result.set(entryName, { data, crc32 }); // 登记解析条目。
    cursor += 46 + nameLen + extraLen + commentLen; // 推进到下一中央目录项。
  }
  return result; // 返回完整条目映射。
}

/** 构造测试用文档或目录节点。 */
function makeDoc(partial: Partial<DocItem> & Pick<DocItem, 'id' | 'title'>): DocItem {
  return { // 填充测试所需的最小有效字段。
    id: partial.id, // 节点编号。
    title: partial.title, // 节点标题。
    content: partial.content ?? '', // 正文内容。
    icon: partial.icon ?? (partial.isFolder ? '📁' : '📄'), // 节点图标。
    parentId: partial.parentId ?? null, // 父目录编号。
    isFolder: partial.isFolder ?? false, // 是否为目录。
    pinned: false, // 测试不关注置顶。
    createdAt: partial.createdAt ?? 1700000000000, // 固定创建时间。
    updatedAt: partial.updatedAt ?? 1700000000000, // 固定更新时间。
  };
}

test('K06: ZIP 打包支持 UTF-8 中文路径、空目录条目与二进制图片完整性校验', () => {
  const encoder = new TextEncoder(); // 编码测试正文。
  const pngStub = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]); // 模拟 PNG 二进制字节。
  const archive = buildZipBytes([ // 打包目录、中文 Markdown 和图片。
    { path: '技术方案/', data: new Uint8Array(0) }, // 空目录条目。
    { path: '技术方案/需求评审.md', data: encoder.encode('# 需求评审\n\n正文内容') }, // 中文路径 Markdown。
    { path: 'assets/示意图.png', data: pngStub }, // 二进制图片资源。
  ]);

  const parsed = parseZipArchive(archive); // 按标准 ZIP 结构解包验证。
  assert.equal(parsed.size, 3); // 条目总数一致。
  assert.equal(parsed.get('技术方案/')?.data.length, 0); // 空目录保留。
  assert.equal(new TextDecoder().decode(parsed.get('技术方案/需求评审.md')?.data), '# 需求评审\n\n正文内容'); // 正文无损。
  assert.deepEqual(parsed.get('assets/示意图.png')?.data, pngStub); // 图片字节无损。
});

test('K06: 文件夹导出保持相对路径、复用图片、处理重名并汇总失败清单', async () => {
  assert.equal(sanitizeExportName('a/b:c*?.', '兜底'), 'a_b_c__'); // 非法字符逐一替换且去掉末尾句点。
  assert.equal(sanitizeExportName('..', '兜底'), '兜底'); // 保留路径名回退到默认名称。
  const used = new Set<string>(); // 测试大小写不敏感重名分配。
  assert.equal(allocateUniqueExportName(used, '周报', '.md'), '周报.md'); // 首次原名。
  assert.equal(allocateUniqueExportName(used, '周报', '.md'), '周报 (2).md'); // 同名追加序号 2。
  assert.equal(allocateUniqueExportName(used, '周报', '.md'), '周报 (3).md'); // 继续递增。

  const docList: DocItem[] = [ // 构造包含多层目录、空目录、重名节点和 assets 同名目录的测试树。
    makeDoc({ id: 'f-assets', title: 'assets', isFolder: true, parentId: null }), // 与保留图片目录同名。
    makeDoc({ id: 'f-root', title: '技术方案', isFolder: true, parentId: null }), // 一级目录。
    makeDoc({ id: 'f-sub', title: '子目录', isFolder: true, parentId: 'f-root' }), // 二级目录。
    makeDoc({ id: 'f-empty', title: '空目录', isFolder: true, parentId: 'f-root' }), // 空目录应保留。
    makeDoc({ id: 'd-top', title: '总览', parentId: null }), // 根级文档（深度 0）。
    makeDoc({ id: 'd-1', title: '架构', parentId: 'f-root' }), // 一级文档（深度 1）。
    makeDoc({ id: 'd-2', title: '架构', parentId: 'f-root' }), // 同级重名文档。
    makeDoc({ id: 'd-deep', title: '接口:说明', parentId: 'f-sub' }), // 二级文档（深度 2，含非法字符）。
    makeDoc({ id: 'd-fail', title: '损坏文档', parentId: 'f-root' }), // 模拟加载失败文档。
  ];
  const contentMap = new Map<string, string>([ // 为各文档准备测试 Markdown（由自定义 convertHtml 原样返回）。
    ['d-top', '# 总览\n\n![共享图](/uploads/shared.png)\n\n```md\n![代码里](/uploads/ignored.png)\n```'],
    ['d-1', '# 架构\n\n![共享图](/uploads/shared.png)\n\n![缺失图](/uploads/missing.png)'],
    ['d-2', '# 架构二\n\n![外链图](https://example.com/pic.png)'],
    ['d-deep', '# 接口说明\n\n![深层引用](/uploads/shared.png)'],
  ]);
  const fetchedImageUrlList: string[] = []; // 记录实际发起的图片拉取地址，验证复用缓存。
  const fakeImageBytes = new Uint8Array([10, 20, 30, 40]); // 模拟图片字节。

  const result = await exportFolderPackage({ // 执行完整目录打包。
    documentList: docList, // 传入完整目录树。
    selectedIds: new Set(docList.map((item) => item.id)), // 全选导出。
    onLoadDocument: async (id) => { // 模拟按需拉取文档正文。
      if (id === 'd-fail') { // 模拟单篇文档拉取失败。
        throw new Error('模拟文档读取超时'); // 应进入失败清单而不中断其余文档。
      }
      const target = docList.find((item) => item.id === id); // 查找目标元数据。
      assert.ok(target); // 确保存在。
      return { ...target, content: contentMap.get(id) ?? '' }; // 返回带正文的完整文档。
    },
    convertHtml: (html) => html, // 测试直接透传预构造 Markdown，避免依赖 DOM。
    loadImage: async (url) => { // 模拟图片下载。
      fetchedImageUrlList.push(url); // 记录下载请求。
      if (url === '/uploads/missing.png') { // 模拟缺失图片。
        throw new Error('图片读取失败（HTTP 404）'); // 记录失败清单。
      }
      return fakeImageBytes; // 返回模拟图片字节。
    },
  });

  assert.ok(result.bytes, '部分失败时仍应生成已成功部分的压缩包'); // 非全部失败应有输出。
  assert.equal(result.documentCount, 4); // 5 篇中 4 篇成功、1 篇失败。
  assert.equal(result.folderCount, 4); // 4 个目录全部保留。
  assert.equal(result.imageCount, 1); // 共享图片仅打包一份。
  assert.deepEqual(fetchedImageUrlList, ['/uploads/shared.png', '/uploads/missing.png']); // 共享图只拉取一次且跳过代码块内示例。
  assert.equal(result.failureList.length, 2); // 包含 1 条图片失败 + 1 条文档失败。
  assert.equal(result.failureList[0].kind, 'image'); // 图片失败记录准确。
  assert.equal(result.failureList[0].resource, '/uploads/missing.png'); // 保留原始图片路径。
  assert.equal(result.failureList[1].kind, 'document'); // 文档失败记录准确。
  assert.equal(result.failureList[1].path, '技术方案/损坏文档.md'); // 保留应导出的相对路径。

  const parsed = parseZipArchive(result.bytes); // 解包校验所有路径与重写结果。
  const decoder = new TextDecoder(); // 解码 Markdown 内容。
  assert.ok(parsed.has('assets (2)/'), '与图片目录同名的顶层目录应自动重命名防冲突'); // 校验顶层 assets 避让。
  assert.ok(parsed.has('技术方案/空目录/'), '空目录应被保留'); // 校验空目录条目。
  assert.deepEqual(parsed.get('assets/shared.png')?.data, fakeImageBytes); // 校验打包图片字节。
  const topMd = decoder.decode(parsed.get('总览.md')?.data); // 根级文档内容。
  assert.ok(topMd.includes('![共享图](assets/shared.png)'), '根级文档应使用 assets/ 前缀'); // 深度 0 路径。
  assert.ok(topMd.includes('![代码里](/uploads/ignored.png)'), '代码块内图片引用不应被改写'); // 代码块保护。
  const level1Md = decoder.decode(parsed.get('技术方案/架构.md')?.data); // 一级文档内容。
  assert.ok(level1Md.includes('![共享图](../assets/shared.png)'), '一级文档应使用 ../assets/ 前缀'); // 深度 1 路径。
  assert.ok(level1Md.includes('![缺失图](/uploads/missing.png)'), '拉取失败的图片应保留原引用'); // 失败图片保护。
  assert.ok(parsed.has('技术方案/架构 (2).md'), '同级重名文档应自动追加序号'); // 重名去重。
  const deepMd = decoder.decode(parsed.get('技术方案/子目录/接口_说明.md')?.data); // 二级文档内容。
  assert.ok(deepMd.includes('![深层引用](../../assets/shared.png)'), '二级文档应使用 ../../assets/ 前缀'); // 深度 2 路径。

  const allFailedResult = await exportFolderPackage({ // 验证全部失败时不生成空压缩包。
    documentList: [makeDoc({ id: 'only-fail', title: '失败篇' })], // 仅一篇文档。
    selectedIds: new Set(['only-fail']), // 选中该文档。
    onLoadDocument: async () => {
      throw new Error('网络中断'); // 模拟读取失败。
    },
    convertHtml: (html) => html, // 透传函数。
  });
  assert.equal(allFailedResult.bytes, null); // 全部失败不输出空 ZIP。
  assert.equal(allFailedResult.blob, null); // 不生成下载 Blob。
  assert.equal(allFailedResult.failureList.length, 1); // 失败清单保留原因。

  const abortController = new AbortController(); // 验证主动取消立即抛出 AbortError。
  abortController.abort(); // 预先置为已取消状态。
  await assert.rejects(
    exportFolderPackage({
      documentList: [makeDoc({ id: 'd-abort', title: '待取消' })], // 单篇文档。
      selectedIds: new Set(['d-abort']), // 选中该文档。
      onLoadDocument: async () => makeDoc({ id: 'd-abort', title: '待取消', content: '正文' }), // 正常加载回调。
      convertHtml: (html) => html, // 透传函数。
      signal: abortController.signal, // 传入已取消信号。
    }),
    (error: unknown) => error instanceof Error && error.name === 'AbortError', // 必须以 AbortError 中止。
  );
});

test('K06: 服务端 importFile 支持目录节点创建、空正文校验、重名递增与同类型幂等复用', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-k06-folder-')); // 独立临时目录，不接触真实资料库。
  const dbPath = path.join(tempDir, 'test.db'); // 隔离数据库路径。
  try {
    await initDatabase(dbPath); // 初始化全新隔离库。

    const folderId = 'import_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; // 固定目录导入编号。
    const createdFolder = importFile({ // 创建第一个目录节点。
      id: folderId, // 固定幂等编号。
      title: '技术文档', // 目录名。
      content: '', // 目录正文必须为空。
      parentId: null, // 导入到根目录。
      isFolder: true, // 声明创建目录。
    });
    assert.equal(createdFolder.isFolder, true); // 确认为文件夹。
    assert.equal(createdFolder.title, '技术文档'); // 名称保留。
    assert.equal(listDocumentVersions(folderId).length, 0); // 目录不产生历史版本。

    const retriedFolder = importFile({ // 模拟响应丢失后用相同 ID 重试。
      id: folderId, // 复用原编号。
      title: '技术文档', // 相同名称。
      content: '', // 空正文。
      parentId: null, // 相同位置。
      isFolder: true, // 同类型重试。
    });
    assert.equal(retriedFolder.id, createdFolder.id); // 幂等返回原记录。
    assert.equal(retriedFolder.title, '技术文档'); // 不重复追加序号。

    const duplicateFolder = importFile({ // 同级再次导入同名目录应自动追加序号。
      id: 'import_bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', // 新批次目录编号。
      title: '技术文档', // 同名目录。
      content: '', // 空正文。
      parentId: null, // 同一根目录。
      isFolder: true, // 目录节点。
    });
    assert.equal(duplicateFolder.title, '技术文档（2）'); // 同级重名追加中文括号序号。

    assert.throws( // 目录携带非空正文必须拒绝。
      () => importFile({
        id: 'import_cccccccc-cccc-4ccc-8ccc-cccccccccccc', // 新编号。
        title: '非法目录', // 目录名。
        content: '<p>不应存在</p>', // 非空正文。
        parentId: null, // 根目录。
        isFolder: true, // 声明为目录。
      }),
      (error: unknown) => error instanceof FileImportError && error.status === 400, // 返回 400 参数无效。
    );

    assert.throws( // 复用已有目录编号却尝试导入普通文档应返回 409 类型冲突。
      () => importFile({
        id: folderId, // 复用已建目录编号。
        title: '冲突文档', // 文档名。
        content: '<p>正文</p>', // 文档正文。
        parentId: null, // 根目录。
        isFolder: false, // 与原目录类型冲突。
      }),
      (error: unknown) => error instanceof FileImportError && error.status === 409, // 返回 409 冲突。
    );
  } finally {
    closeDatabase(); // 关闭 SQLite 连接释放文件句柄。
    fs.rmSync(tempDir, { recursive: true, force: true }); // 清理临时测试目录。
  }
});
