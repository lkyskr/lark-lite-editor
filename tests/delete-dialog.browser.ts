/** 验证公共删除弹窗的纯文本标题、取消及确认语义。 */
import { showConfirm, showPrompt } from '../src/utils/ui/dialog'; // 使用生产公共入口。
import '../src/styles/common/theme.css'; // 应用真实主题。
import '../src/styles/common/dialogs.css'; // 使用公共弹窗样式。
/** condition 为验收条件，失败时抛出诊断。 */
function verify(condition: unknown): void {
  if (!condition) {
    throw new Error('公共删除确认弹窗回归'); // 交由运行器报告。
  }
}
/** 无参数，沿公共入口验证危险确认和既有输入弹窗。 */
async function run(): Promise<void> {
  const title = '是否删除：<img src=x onerror=alert(1)>长文档名称？'; // 覆盖用户标题注入及换行边界。
  const canceled = showConfirm('删除的内容将进入回收站，可在回收站恢复。', { title, danger: true, confirmText: '删除' }); // 实际挂载危险确认。
  const dialog = document.querySelector<HTMLDialogElement>('.app-dialog')!; // 当前原生模态框。
  verify(dialog.open && dialog.querySelector('h3')!.textContent === title && !dialog.querySelector('img')); // 标题仅按纯文本展示。
  verify(dialog.querySelector('button[value=confirm]')!.textContent === '删除'); // 操作名称准确。
  verify(document.activeElement === dialog.querySelector('.app-dialog-cancel')); // 默认聚焦取消。
  verify(getComputedStyle(dialog.querySelector('button[value=confirm]')!).backgroundColor === 'rgb(245, 74, 69)'); // 实际危险色来自主题。
  dialog.querySelector<HTMLButtonElement>('.app-dialog-close')!.click(); // 右上角关闭。
  verify(await canceled === false); // 关闭不得删除。
  const accepted = showConfirm('进入回收站', { title: '是否删除：测试？', danger: true, confirmText: '删除' }); // 重新打开实际确认。
  document.querySelector<HTMLButtonElement>('.app-dialog button[value=confirm]')!.click(); // 用户明确确认。
  verify(await accepted === true); // 只有删除按钮确认。
  const ordinary = showConfirm('普通操作'); // 未传选项的旧调用。
  verify(!document.querySelector('.app-dialog')!.classList.contains('is-danger')); // 旧确认沿用原样式。
  document.querySelector<HTMLButtonElement>('.app-dialog-cancel')!.click(); // 取消普通操作。
  verify(await ordinary === false); // 兼容旧取消语义。
  const prompt = showPrompt('新建文件夹', '原名称'); // 验证公共输入入口。
  verify(document.querySelector<HTMLInputElement>('.app-dialog-input')!.value === '原名称'); // 保留初始输入值。
  document.querySelector<HTMLButtonElement>('.app-dialog button[value=confirm]')!.click(); // 正常提交输入。
  verify(await prompt === '原名称'); // 新参数不改变输入返回值。
}
/** 无参数成功回调，仅完整验收后报告通过。 */
void run().then(() => {
  document.body.dataset.result = 'passed'; // 通知隔离运行器。
}).catch((error: unknown) => { // error 为验收失败原因。
  document.body.dataset.result = 'failed'; // 明确失败。
  document.body.textContent = String(error); // 输出纯文本诊断。
});
