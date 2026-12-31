/** 便携版目录组装脚本的类型声明文件，供 TypeScript 严格检查与自动化测试引用。 */

/** 便携目录组装入参契约。 */
export interface AssemblePortableOptions {
  appSourceDir: string; // electron-builder 输出的纯程序源目录路径。
  outputDir: string; // 目标便携目录输出路径。
  version: string; // 当前构建版本号字符串。
  exeName?: string; // 可选主程序可执行文件名，默认为 flyNote.exe。
}

/** 便携目录组装完成后返回的路径清单契约。 */
export interface AssemblePortableResult {
  portableRoot: string; // 组装后的便携根目录路径。
  appDir: string; // 位于便携根目录下的 app/ 程序目录路径。
  dataDir: string; // 同级 data/ 数据库根目录路径。
  uploadsDir: string; // 同级 data/uploads/ 图片目录路径。
  backupsDir: string; // 同级 backups/ 备份目录路径。
  userDataDir: string; // 同级 userData/ 配置与草稿目录路径。
  launcherPath: string; // 根目录快捷启动脚本路径。
  readmePath: string; // 根目录便携说明文档路径。
}

/**
 * 生成 Windows 便携根目录批处理启动脚本正文。
 * @param exeName 主程序可执行文件名。
 * @returns CRLF 换行的批处理脚本正文。
 */
export function buildLauncherScript(exeName?: string): string;

/** exeName 为程序名，返回仅启用显式 A/B 模式的 CRLF 批处理内容，无文件副作用。 */
export function buildDualLauncherScript(exeName?: string): string;

/**
 * 生成便携版根目录使用与迁移说明文本。
 * @param version 当前构建版本号。
 * @param exeName 主程序可执行文件名。
 * @returns UTF-8 说明文本。
 */
export function buildPortableReadme(version: string, exeName?: string): string;

/**
 * 组装标准 T02 便携目录结构（app/ + 同级 data/、backups/、userData/）。
 * @param options 组装参数。
 * @returns 组装后的路径清单 Promise。
 */
export function assemblePortableBundle(options: AssemblePortableOptions): Promise<AssemblePortableResult>;

/**
 * 将已组装的便携目录打包为 Windows ZIP 归档文件。
 * @param portableDir 便携目录路径。
 * @param zipPath 目标 ZIP 压缩包路径。
 * @returns 压缩完成后的空 Promise。
 */
export function createPortableZip(portableDir: string, zipPath: string): Promise<void>;
