/** 构建桌面分发输入；无参数，失败抛错；仅写入隔离构建目录，不接触资料库。 */
import { build } from 'esbuild'; // 将服务端及 Express 依赖打包为 Electron 可加载的 CommonJS。
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'; // 读取版本信息并复制必要程序资源。
import path from 'node:path'; // 根据脚本位置定位仓库，避免依赖调用时工作目录。
import { fileURLToPath } from 'node:url'; // 将模块 URL 转成 Windows 路径。

const projectRoot = fileURLToPath(new URL('../', import.meta.url)); // 仓库根目录，不包含用户资料。
const outputDirectory = path.join(projectRoot, '.desktop-build'); // 仅用于生成程序文件的中间目录。
const packageInfo = JSON.parse(await readFile(path.join(projectRoot, 'package.json'), 'utf8')); // 当前源码版本来源。
await mkdir(outputDirectory, { recursive: true }); // 创建构建目录，保留失败现场供排查。
await build({ // 打包后端运行时；Node 内置 SQLite 由 Electron 提供。
  entryPoints: [path.join(projectRoot, 'server/index.ts')], // 后端唯一启动入口。
  outfile: path.join(outputDirectory, 'server.cjs'), // 主进程加载的内置服务。
  bundle: true, // 将第三方运行依赖收进程序，无需安装 node_modules。
  platform: 'node', // 保持 Node 内置模块为运行时导入。
  format: 'cjs', // 与 Electron 主进程入口格式一致。
  target: 'node22', // 不使用超出内置 Node 22 的编译语法。
  define: { // 在构建期注入与 package.json 一致的应用版本号，避免运行时硬编码。
    'process.env.LARK_APP_VERSION': JSON.stringify(packageInfo.version), // 供局域网发现广播等模块读取。
  },
});
await cp(path.join(projectRoot, 'dist'), path.join(outputDirectory, 'client'), { recursive: true }); // 复制已通过检查的前端产物。
await cp(path.join(projectRoot, 'desktop/main.cjs'), path.join(outputDirectory, 'main.cjs')); // 复制主进程启动入口。
await cp(path.join(projectRoot, 'desktop/preload.cjs'), path.join(outputDirectory, 'preload.cjs')); // 复制受限预加载桥接脚本。
await cp(path.join(projectRoot, 'desktop/icon.png'), path.join(outputDirectory, 'icon.png')); // 复制应用与系统托盘图标。
await cp(path.join(projectRoot, 'desktop/portablePaths.cjs'), path.join(outputDirectory, 'portablePaths.cjs')); // 复制便携目录解析模块。
await cp(path.join(projectRoot, 'desktop/localLanTest.cjs'), path.join(outputDirectory, 'localLanTest.cjs')); // 同时分发显式双实例配置，正式启动默认关闭。
await writeFile(path.join(outputDirectory, 'package.json'), JSON.stringify({ // 写入只含程序元数据的分发清单。
  name: 'flynote-desktop', // 稳定的内部应用名称。
  version: packageInfo.version, // 与仓库发布版本保持一致。
  main: 'main.cjs', // Electron 原生启动入口。
  description: 'flyNote飞笺 本地优先轻量级办公套件', // Windows 程序描述。
  author: 'flyNote', // 分发元数据，不含个人信息。
}, null, 2)); // 使用双空格缩进便于检查构建结果。
