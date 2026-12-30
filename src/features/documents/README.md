# 文档业务逻辑

维护文档会话、保存队列、草稿存储、模板、导入、反向链接与目录工具，并按子功能组织编辑、历史和回收站逻辑。

- [editor/](editor/README.md) · 编辑器转换、查找替换与图片上传
- [history/](history/README.md) · 历史版本分页与内容对比
- [trash/](trash/README.md) · 回收站列表与恢复逻辑
- [api.ts](api.ts) · 文档领域 API 封装
- [docRef.ts](docRef.ts) · 文档引用解析与构造
- [draftStorage.ts](draftStorage.ts) · 本地未保存草稿持久化
- [folderOptions.ts](folderOptions.ts) · 目录选择项构建工具
- [importFiles.ts](importFiles.ts) · 本地导入文件读取与解析
- [legacyMigration.ts](legacyMigration.ts) · 旧版浏览器存储迁移
- [recentDocs.ts](recentDocs.ts) · 最近访问文档记录
- [saveManager.ts](saveManager.ts) · 文档串行防抖保存队列
- [templates.ts](templates.ts) · 模板前缀与模板目录辅助
- [types.ts](types.ts) · 文档模块共享类型定义
- [useBacklinks.ts](useBacklinks.ts) · 反向链接分页与轮询 Hook
- [useDocumentImport.ts](useDocumentImport.ts) · 文档导入状态编排 Hook
- [useDocuments.ts](useDocuments.ts) · 文档会话与目录状态管理 Hook

[返回上级目录](../README.md)
