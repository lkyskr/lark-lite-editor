# 文档模块界面

按文档模块的页面与子功能组织目录侧栏、编辑区、历史版本、回收站及相关弹窗。

- `DocumentDropZone.vue`：仅在云文档主页和编辑工作区挂载的文件接收区域，展示“上传到 云盘”提示，不注册窗口级拖放监听；文档侧栏通过自身根节点绑定相同区域事件。
- `DocumentUploadPanel.vue`：拖入后的右下角非模态队列，展示真实请求上传比例和速度，支持暂停、继续、折叠、关闭及成功后主动打开文档。

- [sidebar/](sidebar/README.md) · 文档目录树侧栏
- [editor/](editor/README.md) · 文档编辑页与编辑器附属工具
- [history/](history/README.md) · 历史版本查看与对比视图
- [trash/](trash/README.md) · 回收站页面
- [modals/](modals/README.md) · 文档搜索、模板、导入、引用、反向链接与批量操作弹窗

[返回上级目录](../README.md)
