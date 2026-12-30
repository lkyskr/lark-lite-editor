/** 文件夹导入与拖入目录递归解析单元测试：覆盖拖入目录树收集、相对路径绑定与服务端目录节点幂等导入。 */
import assert from 'node:assert/strict'; // 使用严格断言校验数据与边界。
import fs from 'node:fs'; // 仅用于创建与清理临时隔离目录。
import os from 'node:os'; // 获取系统临时目录路径。
import path from 'node:path'; // 拼接临时数据库文件路径。
import { test } from 'node:test'; // 使用 Node.js 原生测试运行器。
import { closeDatabase, initDatabase, listDocumentVersions } from '../server/db'; // 隔离初始化与关闭 SQLite 连接。
import { FileImportError, importFile } from '../server/services/documents/importFile'; // 验证服务端文件夹导入校验与幂等性。
import {
  collectDroppedFolderFiles, // 递归收集拖入目录树中的所有文件。
  getImportRelativePath, // 读取文件标准化相对路径。
  type DroppedFileSystemEntry, // 浏览器拖拽文件系统条目接口。
} from '@/features/documents/droppedFolder'; // 引入无 DOM 依赖的拖入目录递归工具。

/** 构造用于测试的模拟文件条目。 */
function makeFileEntry(name: string, content: string): DroppedFileSystemEntry {
  return { // 返回实现 DroppedFileSystemEntry 的文件条目。
    isFile: true, // 标记为文件。
    isDirectory: false, // 非目录。
    name, // 文件名称。
    file: (success) => { // 异步回调返回标准 File 对象。
      success(new File([content], name, { type: 'text/plain' })); // 构造内存文件。
    },
  };
}

/** 构造用于测试的模拟目录条目，按分批方式模拟 Chromium 的 readEntries 行为。 */
function makeDirEntry(name: string, children: DroppedFileSystemEntry[]): DroppedFileSystemEntry {
  return { // 返回实现 DroppedFileSystemEntry 的目录条目。
    isFile: false, // 非普通文件。
    isDirectory: true, // 标记为目录。
    name, // 目录名称。
    createReader: () => { // 模拟需多次 readEntries 直到空数组的分批遍历器。
      let cursor = 0; // 当前读取偏移。
      return {
        readEntries: (success) => { // 每次返回 1 条以验证循环读取逻辑。
          if (cursor >= children.length) { // 已读完则返回空数组。
            success([]); // 通知调用方结束循环。
            return; // 退出回调。
          }
          const batch = children.slice(cursor, cursor + 1); // 切分单条批次。
          cursor += 1; // 推进游标。
          success(batch); // 返回本批子项。
        },
      };
    },
  };
}

test('拖入本地文件夹可递归分批收集多层子文件并绑定标准化相对路径', async () => {
  const tree: DroppedFileSystemEntry[] = [ // 模拟拖入嵌套目录与顶层文件混合场景。
    makeDirEntry('产品文档', [ // 根目录。
      makeFileEntry('总览.md', '# 总览'), // 一级文档。
      makeDirEntry('子模块', [ // 二级子目录。
        makeFileEntry('接口.md', '# 接口'), // 二级文档。
        makeFileEntry('流程图.png', 'png-stub'), // 同目录图片。
      ]),
    ]),
    makeFileEntry('独立说明.txt', '说明内容'), // 混合拖入的根级普通文件。
  ];

  const collected = await collectDroppedFolderFiles(tree); // 执行递归收集。
  assert.equal(collected.length, 4); // 收集到全部 4 个文件。
  assert.deepEqual(
    collected.map((file) => getImportRelativePath(file)), // 提取每个文件的标准化相对路径。
    [
      '产品文档/总览.md', // 一级文档路径。
      '产品文档/子模块/接口.md', // 二级文档路径。
      '产品文档/子模块/流程图.png', // 二级图片路径。
      '独立说明.txt', // 混合拖入的顶层文件名。
    ],
  );
  assert.equal(collected[1]?.webkitRelativePath, '产品文档/子模块/接口.md'); // 同步挂到 webkitRelativePath 供展示复用。
});

test('服务端文件夹节点导入支持目录创建、幂等重试、非空正文拦截与类型冲突拒绝', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-folder-import-')); // 创建隔离临时目录。
  const dbPath = path.join(tempDir, 'test.sqlite'); // 临时数据库路径。
  try { // 确保异常时也关闭并清理临时库。
    await initDatabase(dbPath); // 初始化隔离库。
    const folderId = 'import_11111111-1111-4111-8111-111111111111'; // 符合服务端校验规则的固定重试编号。
    const createdFolder = importFile({ // 首次导入目录节点。
      id: folderId, // 固定重试编号。
      title: '技术文档', // 目录名。
      content: '', // 目录正文必须为空。
      parentId: null, // 根目录。
      isFolder: true, // 创建目录。
    });
    assert.equal(createdFolder.isFolder, true); // 确认为目录节点。
    assert.equal(createdFolder.title, '技术文档'); // 名称正确。
    assert.equal(listDocumentVersions(createdFolder.id).length, 0); // 目录不写历史快照。

    const retriedFolder = importFile({ // 相同编号重试应幂等返回已有目录。
      id: folderId, // 复用原编号。
      title: '技术文档', // 原名称。
      content: '', // 空正文。
      parentId: null, // 原父目录。
      isFolder: true, // 同类型。
    });
    assert.equal(retriedFolder.id, createdFolder.id); // 幂等返回原记录。

    assert.throws(() => { // 目录携带非空正文应拒绝。
      importFile({
        id: 'import_22222222-2222-4222-8222-222222222222', // 合法格式的新编号。
        title: '非法目录',
        content: '<p>不应有正文</p>',
        parentId: null,
        isFolder: true,
      });
    }, FileImportError); // 命中参数校验错误。

    assert.throws(() => { // 相同编号以不同节点类型重试应返回类型冲突。
      importFile({
        id: folderId, // 与已创建的目录编号冲突。
        title: '冲突文档',
        content: '<p>正文</p>',
        parentId: null,
        isFolder: false,
      });
    }, FileImportError); // 命中 409 类型冲突。
  } finally { // 清理隔离环境。
    closeDatabase(); // 释放 SQLite 文件锁。
    fs.rmSync(tempDir, { recursive: true, force: true }); // 删除临时目录。
  }
});
