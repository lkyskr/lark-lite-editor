# 文档数据仓库

封装文档、目录树、标签、批量操作、搜索、历史版本、回收站与反向链接的 SQLite 持久化访问；关联写入共享同一事务连接。

- [directory.ts](directory.ts) · 目录树结构与父节点校验查询
- [documents.ts](documents.ts) · 文档读写、版本比对与软硬删除
- [documentBatch.ts](documentBatch.ts) · 在单一事务中复核多选范围并移动或回收，父子同选按子树处理
- [documentTags.ts](documentTags.ts) · 查询有效文档的标签，按文档和标签名称增删关联
- [history.ts](history.ts) · 历史快照写入、分页摘要与按需正文读取
- [queries.ts](queries.ts) · 共享基础查询与行映射工具
- [search.ts](search.ts) · 全文检索索引维护与分页查询
- [trash.ts](trash.ts) · 回收站列表、恢复选址与子树彻底清理
- [backlinks.ts](backlinks.ts) · 逐行解析已保存引用并返回分页来源摘要，不修改旧库格式

[返回上级目录](../README.md)
