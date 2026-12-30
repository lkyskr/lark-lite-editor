/** Electron Builder 配置；只收录构建程序目录，严禁打包真实资料库。 */
module.exports = { // 导出供 electron-builder CLI 读取的构建配置。
  appId: 'local.lark-lite.editor', // 稳定应用标识，用于单实例与系统识别。
  productName: 'Lark Lite Editor', // ZIP 与可执行文件的可读名称。
  directories: { // 显式隔离程序输入与发布输出。
    app: '.desktop-build', // 仅包含生成的主进程、后端和前端。
    output: 'release', // 分发包输出目录，不纳入 Git。
  },
  files: ['main.cjs', 'server.cjs', 'client/**/*', 'package.json'], // 白名单排除源代码、数据库及环境配置。
  asar: true, // 程序资源封装为只读归档，资料保存在归档外。
  npmRebuild: false, // 现有服务无原生扩展，SQLite 使用 Electron 内置 Node 模块。
  win: { // 当前只发布 Windows x64 免安装 ZIP。
    target: [{ target: 'zip', arch: ['x64'] }], // 解压即可运行，不依赖系统安装器。
    signAndEditExecutable: false, // 当前未配置发布签名证书，不执行可执行文件签名。
  },
};
