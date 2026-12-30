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
- [folderImport.ts](folderImport.ts) · 将所选文件夹的路径映射到导入目录，按引用上传并复用相对路径图片
- [folderExport.ts](folderExport.ts) · 批量导出目录层级与本库图片为标准 ZIP，重写相对路径、处理同级重名并汇总失败清单
- [zipBuilder.ts](zipBuilder.ts) · 零依赖标准无压缩 ZIP 打包器，支持 UTF-8 中文路径与二进制资源
- [types.ts](types.ts) · 导入队列和工作区回调契约
- [templates.ts](templates.ts) · 块插入和新建文档共用的预置模板，以及自定义模板的标题标记
- [useBacklinks.ts](useBacklinks.ts) · 来源分页、修订刷新及旧请求隔离，弹窗显式启停资源
- [api.ts](api.ts) · 批量目录操作、反向链接摘要和文档标签读写请求，复用统一客户端

[返回上级目录](../README.md)
