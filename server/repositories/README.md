# 数据访问

封装目录、文档、搜索、历史和回收站查询。关联写入共享事务连接。

- [directory.ts](directory.ts)
- [documents.ts](documents.ts)
- [documentBatch.ts](documentBatch.ts) · 在单一事务中复核多选范围并移动或回收，父子同选按子树处理
- [documentTags.ts](documentTags.ts) · 查询有效文档的标签，按文档和标签名称增删关联
- [history.ts](history.ts)
- [queries.ts](queries.ts)
- [search.ts](search.ts)
- [trash.ts](trash.ts)
- [backlinks.ts](backlinks.ts) · 逐行解析已保存引用并返回分页来源摘要，不修改旧库格式

[返回上级目录](../README.md)
