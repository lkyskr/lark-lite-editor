# 文档业务逻辑

维护文档会话、保存队列、草稿存储、模板、导入导出、反向链接与目录工具，并按子功能组织编辑、历史和回收站逻辑；文档接口统一在 `src/api/documentApi.ts`，文档共享类型统一在 `src/types/document.ts`。

`useDocumentImport` 不再安装全局窗口拖放监听，只向云文档区域公开 DOM 事件方法。区域松开后固定目标并自动上传，手动文件选择仍先确认；继续使用 Markdown/TXT 校验、文件夹文档及相对图片解析。进度按真实 JSON 请求上传比例折算源文件字节，速度为实际请求体字节/秒，只有服务端成功响应才标记完成。暂停中止本轮文档、目录和资源请求，继续使用相同编号重新提交当前文档；已成功项与目录/图片缓存不重复处理。暂停队列阻止整库恢复，防止继续时引用失效缓存。关闭在途面板只隐藏，重新拖入可找回原队列，不覆盖或追加到在途批次；完成后关闭释放 File 引用。

- [editor/](editor/README.md) · 编辑器转换、查找替换与图片上传
- [history/](history/README.md) · 历史版本分页与内容对比
- [trash/](trash/README.md) · 回收站列表与恢复逻辑
- [docRef.ts](docRef.ts) · 文档引用解析与构造
- [draftStorage.ts](draftStorage.ts) · 本地未保存草稿持久化
- [droppedFolder.ts](droppedFolder.ts) · 拖入本地文件夹的递归遍历与相对路径绑定工具
- [folderImport.ts](folderImport.ts) · 文件夹导入会话与相对资源解析
- [folderOptions.ts](folderOptions.ts) · 目录选择项构建工具
- [importFiles.ts](importFiles.ts) · 本地导入文件读取与解析
- [legacyMigration.ts](legacyMigration.ts) · 旧版浏览器存储迁移
- [recentDocs.ts](recentDocs.ts) · 最近访问文档记录
- [saveManager.ts](saveManager.ts) · 文档串行防抖保存队列
- [templates.ts](templates.ts) · 编辑器块插入预置内容片段
- [useBacklinks.ts](useBacklinks.ts) · 反向链接分页与轮询 Hook
- [useDocumentActions.ts](useDocumentActions.ts) · 文档目录 CRUD、按需加载、保存切换、草稿恢复与冲突处理 Hook
- [useDocumentImport.ts](useDocumentImport.ts) · 文档导入状态编排 Hook
- [useDocuments.ts](useDocuments.ts) · 文档会话与目录状态管理 Hook
- [useOpenedDocs.ts](useOpenedDocs.ts) · 左侧已打开文档历史栏与最近浏览管理 Hook
- [zipBuilder.ts](zipBuilder.ts) · UTF-8 ZIP 打包工具
- [pdfExport.ts](pdfExport.ts) · K07 PDF 分页打印 HTML 净化、防横向裁切样式与宽表格检测
- [docxExport.ts](docxExport.ts) · K08 零依赖 OOXML Word (.docx) 导出器，支持标题、列表、表格、代码块、内嵌图片与特殊节点可读降级
- [useDocumentExport.ts](useDocumentExport.ts) · K11-K14 当前文档多格式导出、顶部进度重试、下载确认与右下角任务面板编排 Hook
- [homeHelpers.ts](homeHelpers.ts) · 飞书风格云文档主页的时间格式化、位置路径与页签筛选排序工具

[返回上级目录](../README.md)
