/** Electron Builder 配置；只收录构建程序目录并输出未打包程序目录，由组装脚本整理为 T02 便携结构。 */
module.exports = { // 导出供 electron-builder CLI 读取的构建配置。
  appId: 'local.flynote.desktop', // 稳定应用标识，用于单实例与系统识别。
  productName: 'flyNote', // 可执行文件与分发包的简洁可读名称（对应flyNote飞笺）。
  directories: { // 显式隔离程序输入与发布输出。
    app: '.desktop-build', // 仅包含生成的主进程、便携路径模块、后端和前端。
    output: 'release', // 分发包输出目录，不纳入 Git。
  },
  files: [ // 白名单排除源代码、数据库及环境配置。
    'main.cjs', // Electron 主进程入口。
    'preload.cjs', // Electron 受限预加载桥接脚本。
    'icon.png', // 窗口、系统托盘与 Windows 通知复用的应用图标。
    'portablePaths.cjs', // 便携目录布局解析模块。
    'localLanTest.cjs', // 显式本机双实例配置，不包含任何测试资料。
    'server.cjs', // 打包后的内置 Express 后端。
    'client/**/*', // 离线前端静态资源。
    'package.json', // 精简版分发元数据清单。
  ],
  asar: true, // 程序资源封装为只读归档，资料保存在归档外。
  npmRebuild: false, // 现有服务无原生扩展，SQLite 使用 Electron 内置 Node 模块。
  win: { // 当前只发布 Windows x64 免安装便携包。
    icon: 'desktop/icon.ico', // 多分辨率 Windows 应用图标（含 16px 至 256px），嵌入可执行文件资源。
    target: [{ target: 'dir', arch: ['x64'] }], // 输出纯程序目录 win-unpacked/，后续由组装脚本放入便携包的 app/ 子目录。
    signExecutable: false, // 跳过代码签名但保留可执行文件图标与版本元数据写入。
  },
};
