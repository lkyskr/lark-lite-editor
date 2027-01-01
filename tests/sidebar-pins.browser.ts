/** 验证置顶文档跨目录展示及取消后恢复原归属，不访问实际资料库。 */
import { createApp, h, nextTick, ref } from 'vue'; // 挂载真实侧栏并推进更新。
import Sidebar from '../src/components/documents/sidebar/Sidebar.vue'; // 生产目录组件。
import type { DocItem } from '../src/types/document'; // 使用现有持久化契约。

/** id 为编号，parentId 为原目录，pinned 为置顶状态，返回合成节点。 */
function node(id: string, parentId: string | null, pinned: boolean): DocItem {
  return { id, parentId, pinned, title: id, icon: '📄', content: '', isFolder: id === 'folder', createdAt: 1, updatedAt: 1 }; // 全部数据仅存在当前页面。
}
/** condition 为验收条件，失败时抛出诊断。 */
function verify(condition: unknown): void {
  if (!condition) {
    throw new Error('置顶文档展示或原目录恢复失败'); // 由运行器报告失败。
  }
}
/** 无参数，沿生产侧栏入口验证状态转换。 */
async function run(): Promise<void> {
  const documents = ref([node('folder', null, false), node('nested-pin', 'folder', true), node('root-pin', null, true), node('normal', 'folder', false)]); // 混合根级与子级置顶。
  const root = document.createElement('div'); // 当前夹具容器。
  document.body.append(root); // 提供真实DOM。
  let selected = ''; // 记录打开事件。
  const app = createApp({
    /** 无参数渲染回调，传入最新文档状态和现有选择入口。 */
    render: () => h(Sidebar, {
      documents: documents.value, activeDocId: 'nested-pin', isOpen: true, isHomeActive: false, isTrashActive: false,
      /** id 为选择目标，只记录而不打开真实文档。 */
      onSelectDoc: (id: string) => { selected = id; },
      /** id 为用户操作的文档，模拟应用层成功保存后回传状态。 */
      onTogglePin: (id: string) => {
        documents.value = documents.value.map((item) => item.id === id ? { ...item, pinned: !item.pinned } : item); // 复用组件真实事件链。
      },
    }),
  }); // 不复制生产目录逻辑。
  app.mount(root); // 使用实际递归目录组件。
  await nextTick(); // 等待目录绘制。
  const list = root.querySelector('.sidebar-doc-list')!; // 实际置顶与目录滚动区域。
  const boundary = Array.from(list.querySelectorAll('.sidebar-section-label')).find((item) => item.textContent?.includes('知识库目录'))!; // 原目录分区起点。
  const pinned = Array.from(list.querySelectorAll<HTMLButtonElement>('.tree-row-title')).find((item) => item.textContent?.includes('nested-pin'))!; // 子目录置顶条目。
  verify(Boolean(boundary.compareDocumentPosition(pinned) & Node.DOCUMENT_POSITION_PRECEDING)); // 置顶条目必须位于知识库目录上方。
  verify(list.textContent!.split('nested-pin').length === 2); // 原目录不重复展示。
  pinned.click(); // 实际打开置顶文档。
  verify(selected === 'nested-pin'); // 原选择入口保持有效。
  pinned.closest('.sidebar-tree-row')!.querySelector<HTMLButtonElement>('button[title="取消置顶"]')!.click(); // 通过生产按钮取消置顶。
  await nextTick(); // 等待恢复原目录。
  const restored = Array.from(list.querySelectorAll('.tree-row-title')).find((item) => item.textContent?.includes('nested-pin'))!; // 恢复的子节点。
  verify(Boolean(boundary.compareDocumentPosition(restored) & Node.DOCUMENT_POSITION_FOLLOWING)); // 取消后出现在原目录区。
  verify(documents.value.find((item) => item.id === 'nested-pin')!.parentId === 'folder'); // 原父目录保持持久化语义。
  documents.value = documents.value.map((item) => item.id === 'root-pin' ? { ...item, deletedAt: 2 } : item); // 模拟回收站刷新。
  await nextTick(); // 等待删除状态回显。
  verify(!list.textContent!.includes('root-pin')); // 回收站不保留置顶入口。
  app.unmount(); // 释放组件状态。
  root.remove(); // 清理本次DOM。
}
/** 无参数成功回调，全部验收通过才报告。 */
void run().then(() => {
  document.body.dataset.result = 'passed'; // 通知运行器。
}).catch((error: unknown) => { // error 为断言或生产运行异常。
  document.body.dataset.result = 'failed'; // 标记失败。
  document.body.textContent = String(error); // 纯文本诊断。
});
