# 文档管理

useDocuments 管理文档状态，保存队列、本地草稿、旧数据迁移和引用各自独立。

- [docRef.ts](docRef.ts)
- [folderOptions.ts](folderOptions.ts) · 供导入和文档筛选按稳定编号选择目录，沿父链显示完整路径
- [draftStorage.ts](draftStorage.ts)
- [legacyMigration.ts](legacyMigration.ts)
- [recentDocs.ts](recentDocs.ts)
- [saveManager.ts](saveManager.ts)
- [useDocuments.ts](useDocuments.ts)
- [useDocumentImport.ts](useDocumentImport.ts) · 全局拖入监听、确认和逐项导入队列，工作区显式启动和释放
- [importFiles.ts](importFiles.ts) · 文件类型、体积限制及 UTF-8 文本转换
- [types.ts](types.ts) · 导入队列和工作区回调契约
- [templates.ts](templates.ts) · 块插入和新建文档共用的预置模板，以及自定义模板的标题标记
- [useBacklinks.ts](useBacklinks.ts) · 来源分页、修订刷新及旧请求隔离，弹窗显式启停资源
- [api.ts](api.ts) · 批量目录操作、反向链接摘要和文档标签读写请求，复用统一客户端

[返回上级目录](../README.md)
