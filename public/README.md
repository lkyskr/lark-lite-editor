# 静态公共资源目录

存放 Vite 构建时原样复制到产物根目录的静态资源。

- `favicon.svg`：FlyNote 浏览器标签页与 Electron 窗口共用的矢量应用图标。

[返回上级目录](../README.md)

## 品牌与图标

产品展示名统一为 **FlyNote飞笺**；npm 包名为小写 `FlyNote`（根目录 package.json 和 package-lock.json 的 name 字段），桌面内部包名为 `FlyNote-desktop`。Windows 主程序与启动器分别为 `FlyNote.exe`、`FlyNote.cmd`。

`favicon.svg` 是唯一矢量设计源：蓝色圆角底板配白色飞行纸笺，表达记录与传递灵感。使用本地浏览器在透明背景下渲染为 512×512 的 `desktop/icon.png`；`desktop/icon.ico` 包含 16、24、32、48、64、128、256 像素的透明 PNG 帧。三种资源必须同步更新，分别供浏览器、桌面窗口/托盘/通知及 Windows 可执行文件使用。

兼容标识保留原值：数据库 `lark_lite.db`、本地存储键、`lark-doc://` 链接、`LARK_*` 环境变量、桌面桥接接口、内部组件/CSS 名称以及真实 GitHub 仓库地址。这些标识不作为品牌文案展示，直接替换会影响已有资料、设置或调用方。
