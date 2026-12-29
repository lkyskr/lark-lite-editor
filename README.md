# Lark Lite Editor

单人本地类飞书云文档编辑器，基于 **Vue 3 + TipTap 2 + Express 5 + Node.js 原生 SQLite (`node:sqlite`)** 构建，所有文档与图片均保存在本地硬盘。

## 运行环境要求

- **Node.js**：最低 `>= 22.5.0`（需内置 `node:sqlite` 模块），推荐 Node.js 22 LTS / 24 LTS / 26+（64 位）
- **包管理器**：随 Node.js 附带的 `npm`

## 快速安装与启动

```bash
# 1. 安装依赖
npm install

# 2. 同时启动本地后端 API（3001）与前端开发服务（5174）
npm run dev
```

启动后访问浏览器：`http://localhost:5174`

### 默认端口与环境变量

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `API_PORT` | `3001` | 本地 Express API 与静态图片服务端口（仅监听 `127.0.0.1`） |
| `LARK_DATA_DIR` | `./data` | 本地数据库与图片存储根目录（测试或自定义存储路径时可覆盖） |
| `LARK_BACKUP_DIR` | `./backups` | 迁移前冷备份默认输出目录 |

## 本地数据位置

- 数据库文件：`data/lark_lite.db`（WAL 模式下运行期伴生 `lark_lite.db-wal`、`lark_lite.db-shm`）
- 上传图片目录：`data/uploads/`
- 以上目录与 `backups/` 均已通过 `.gitignore` 排除，不会被误提交至 Git 仓库。

## 常用工程命令

```bash
# 前后端统一类型检查与生产构建
npm run check

# 运行全部自动化测试（保存恢复回归测试 + 数据库集成测试）
npm test

# 仅运行保存与恢复回归测试
npm run test:save

# 仅运行数据库集成测试
npm run test:db

# 执行冷备份并核对数据库完整性、目录与图片引用
npm run backup:pre-migration
```

## 备份、恢复与驱动回退

### 备份数据
1. 先正常停止运行中的服务（`Ctrl+C`，程序会自动执行 WAL 安全收尾并关闭连接）。
2. 执行 `npm run backup:pre-migration`，系统会将 `data/lark_lite.db` 与 `data/uploads/` 只读复制到 `backups/pre-migration-<时间戳>/`，并生成包含完整性与图片核对结果的 `manifest.json`。

### 恢复数据
1. 停止当前服务。
2. 将当前 `data/` 目录重命名为备份副本（避免误覆盖）。
3. 从 `backups/pre-migration-<时间戳>/` 复制 `lark_lite.db` 与 `uploads/` 到 `data/` 目录。
4. 重新启动 `npm run dev` 检查文档数、目录与图片显示是否正常。

### 回退至旧版 `sql.js` 驱动
如需回退至迁移前的 `sql.js` 版本：
1. 停止服务，导出或另存切换后新增的文档。
2. 使用 `git log --oneline` 定位 `sql.js` 基线提交（例如迁移前的提交），通过 `git checkout <提交号>` 回退源码并执行 `npm install`。
3. 使用迁移前冷备份副本恢复 `data/` 目录后重启服务。

## 常见问题排查

- **页面提示“无法连接到本地 SQLite 服务”**：确认已通过 `npm run dev` 同时启动前后端，或检查 3001 端口是否被占用（可通过设置 `API_PORT` 更换端口）。
- **提示“多窗口版本冲突”**：同一文档在多个浏览器标签页中先后被编辑，可在冲突弹窗中对比两个版本，选择“另存为副本”、“采用服务端版本”或“确认覆盖服务端”。
- **断网或刷新后发现未保存内容**：未落盘修改已按文档自动保存在本地草稿中，恢复连接后点击顶栏“重试”或重开页面在草稿恢复弹窗中预览并恢复。
- **启动报 `Cannot find module 'node:sqlite'`**：说明当前 Node.js 版本低于 `22.5.0`，请升级至 Node.js 22 LTS 或更高版本。
