# Lark Lite Editor

单人本地类飞书云文档编辑器，基于 **Vue 3 + TipTap 2 + Express 5 + Node.js 原生 SQLite (`node:sqlite`)** 构建，所有文档与图片均保存在本地硬盘。

## 运行环境要求

- **Node.js** 项目文档声明最低版本为 22.5.0。本次在 Windows 上实测 v26.15.1。未在最低版本验证完整工具链，建议使用实测版本。
- **包管理器**：随 Node.js 附带的 `npm`

## 快速安装与启动

```bash
# 1. 安装依赖
npm install

# 2. 在第一个终端启动后端，保持运行
npm run dev:server

# 3. 在项目根目录另开终端，启动 Vite 前端
npm run dev
```

浏览器打开 `http://localhost:5174`。端口占用时，以 Vite 输出的地址为准。

### 默认端口与环境变量

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `API_PORT` | `3001` | 本地 Express API 与静态图片服务端口（仅监听 `127.0.0.1`） |
| `LARK_DATA_DIR` | `./data` | 本地数据库与图片存储根目录（测试或自定义存储路径时可覆盖） |
| `LARK_BACKUP_DIR` | `./backups` | 迁移前冷备份默认输出目录 |

更换后端端口时，在后端终端设置 `API_PORT`，并将 `vite.config.ts` 的 `/api` 和 `/uploads` 两处 target 端口同步改为相同值。重启两个服务后检查文档和图片。

## 常用快捷键

组合键在 macOS 上可用 Cmd 代替 Ctrl。中文输入法选词期间，先用输入法确认或取消候选词，再执行编辑命令。

| 位置 | 按键 | 操作 |
| --- | --- | --- |
| 全局 | Ctrl+K 或 Ctrl+Shift+F | 搜索文档，上下键选择，Enter 打开，Esc 关闭 |
| 文档 | Ctrl+S | 立即提交当前文档的待保存修改 |
| 文档 | Ctrl+F 或 Ctrl+H | 打开查找或替换 |
| 查找框 | Enter 或 Shift+Enter | 下一处或上一处 |
| 替换框 | Enter | 替换当前匹配项 |
| 查找或替换框 | Esc | 关闭面板 |
| 标题 | Enter | 聚焦正文开头 |
| 目录重命名 | Enter 或 Esc | 提交或取消 |
| 正文 | / | 打开块菜单，上下键选择，Enter 插入，Esc 关闭 |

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

### 界面备份与恢复

打开文档，点击右上角「更多」→「备份与恢复」→「立即创建完整备份」。恢复前先保存编辑内容，核对备份时间，再点击「校验并恢复」。恢复会替换当前资料库，系统会先校验副本并备份当前数据。

### 停服冷备份
1. 先正常停止运行中的服务（`Ctrl+C`，程序会自动执行 WAL 安全收尾并关闭连接）。
2. 执行 `npm run backup:pre-migration`，系统会将 `data/lark_lite.db` 与 `data/uploads/` 只读复制到 `backups/pre-migration-<时间戳>/`，并生成包含完整性与图片核对结果的 `manifest.json`。

### 恢复数据
1. 停止当前服务。
2. 将当前 `data/` 目录重命名为备份副本（避免误覆盖）。
3. 从 `backups/pre-migration-<时间戳>/` 复制 `lark_lite.db` 与 `uploads/` 到 `data/` 目录。
4. 按快速启动步骤重新启动后端和前端， 检查文档数、目录与图片显示是否正常。

### 回退至旧版 `sql.js` 驱动
如需回退至迁移前的 `sql.js` 版本：
1. 先导出新增文档，再停止服务并另存整个数据目录。
2. 在独立目录检出旧版基线 `4cbac99` 并执行 `npm ci`。参见[隔离回退记录](docs/sqlite-migration-env.md)。
3. 使用迁移前冷备份副本恢复 `data/` 目录后重启服务。

## 常见问题排查

- **页面提示“无法连接到本地 SQLite 服务”**：确认已分别运行 `npm run dev:server` 和 `npm run dev`，或检查 3001 端口是否被占用（可通过设置 `API_PORT` 更换端口）。
- **提示“多窗口版本冲突”**：同一文档在多个浏览器标签页中先后被编辑，可在冲突弹窗中对比两个版本，选择“另存为副本”、“采用服务端版本”或“确认覆盖服务端”。
- **断网或刷新后发现未保存内容**：未落盘修改已按文档自动保存在本地草稿中，恢复连接后点击顶栏“重试”或重开页面在草稿恢复弹窗中预览并恢复。
- **启动报 `Cannot find module 'node:sqlite'`**：在后端终端运行 `node -v`，检查实际使用的版本，建议切换到已验证的 v26.15.1。
