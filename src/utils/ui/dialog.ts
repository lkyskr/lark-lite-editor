import { showMessage } from './message'; // 引入全局消息胶囊，统一通知展示。
import type { ConfirmDialogOptions } from '@/types/dialog'; // 共享确认弹窗展示参数。

/** 统一应用弹窗，使用原生 dialog 的焦点约束、Escape 关闭和关闭后焦点恢复能力。 */

/**
 * 显示统一样式的对话框。
 * @param kind 弹窗类型：输入、确认或通知。
 * @param message 以纯文本展示的说明，保留换行，避免插入用户 HTML。
 * @param initialValue 输入框初始值，仅输入弹窗使用。
 * @param options 可选标题、确认文字和危险样式，动态内容按纯文本赋值。
 * @returns 确认时返回输入内容或空字符串，取消时返回 null；创建期间 DOM 异常会使 Promise 拒绝。
 * 副作用：临时挂载顶层模态框，关闭后移除全部节点及其事件监听。
 */
async function openDialog(kind: 'prompt' | 'confirm' | 'alert', message: string, initialValue = '', options: ConfirmDialogOptions = {}): Promise<string | null> {
  const dialog = document.createElement('dialog'); // 创建顶层模态框，避免被历史记录或其他遮罩挡住。
  dialog.className = 'app-dialog'; // 绑定统一卡片样式，沿用当前主题变量。
  dialog.classList.toggle('is-danger', Boolean(options.danger)); // 危险确认复用统一结构，按需切换样式。
  dialog.innerHTML = `
    <form method="dialog" class="app-dialog-form">
      <div class="lark-modal-header">
        <h3></h3>
        <button type="submit" value="cancel" class="app-dialog-close" aria-label="关闭">×</button>
      </div>
      <p class="lark-modal-desc"></p>
      <input class="app-dialog-input" type="text" autocomplete="off" />
      <div class="app-dialog-actions">
        <button type="submit" value="cancel" class="topbar-action-btn app-dialog-cancel">取消</button>
        <button type="submit" value="confirm" class="topbar-action-btn is-primary">确定</button>
      </div>
    </form>`; // 仅写入固定结构；动态文案随后通过文本属性赋值，防止 HTML 注入。
  const title = dialog.querySelector('h3')!; // 获取标题节点，用于显示弹窗用途。
  const description = dialog.querySelector('p')!; // 获取正文节点，用于安全展示调用方文案。
  const input = dialog.querySelector('input')!; // 获取输入节点，保留空字符串与取消的区别。
  const cancel = dialog.querySelector<HTMLButtonElement>('.app-dialog-cancel')!; // 获取取消按钮，通知弹窗仅保留确认操作。
  title.textContent = kind === 'prompt' ? (message.includes('文件夹') ? '新建文件夹' : message.includes('版本名称') ? '另存为版本' : '设置链接') : kind === 'confirm' ? '操作确认' : '提示'; // 根据现有入口提供简短标题。
  title.textContent = options.title ?? title.textContent; // 动态名称通过纯文本赋值，避免HTML注入。
  const confirm = dialog.querySelector<HTMLButtonElement>('button[value="confirm"]')!; // 公共确认按钮。
  confirm.textContent = options.confirmText ?? '确定'; // 普通调用保持原有文案。
  dialog.setAttribute('aria-label', title.textContent); // 为辅助技术提供与可见标题一致的名称。
  description.textContent = message; // 使用纯文本呈现完整操作说明与换行。
  input.hidden = kind !== 'prompt'; // 确认与通知不显示输入控件。
  input.value = initialValue; // 保留旧调用传入的默认文件夹名、版本名或链接。
  input.setAttribute('aria-label', message); // 让输入控件获得明确的可访问名称。
  input.placeholder = message.includes('链接') ? '请输入链接地址' : '请输入名称'; // 提供与参考图一致的浅灰输入提示。
  input.addEventListener('keydown', (event) => { // event 为输入键盘事件；无返回值，仅在非输入法确认的 Enter 时提交输入。
    if (event.key !== 'Enter' || event.isComposing) return; // 保留普通按键及中文输入法候选词确认行为。
    event.preventDefault(); // 避免表单把第一个关闭按钮当作默认提交按钮。
    dialog.close('confirm'); // 将输入框 Enter 明确映射为确认操作。
  }); // 输入监听随临时节点移除而释放。
  cancel.hidden = kind === 'alert'; // 通知只需一个确认按钮。
  (kind === 'prompt' ? input : cancel.hidden ? dialog.querySelector<HTMLButtonElement>('.is-primary')! : cancel).autofocus = true; // 输入时聚焦字段；有风险的确认默认聚焦取消。
  document.body.append(dialog); // 挂载到页面根部，继承全局主题变量。
  return new Promise((resolve) => { // 等待用户关闭；resolve 接收确认字符串或取消空值，且不会抛出业务异常。
    dialog.addEventListener('close', () => { // 关闭回调无参数无返回值，统一处理按钮和 Escape 产生的关闭事件。
      const result = dialog.returnValue === 'confirm' ? input.value : null; // 只有明确确认才提交输入，关闭叉号和 Escape 均视为取消。
      dialog.remove(); // 清理临时 DOM，监听器随节点一并释放。
      resolve(result); // 通知调用方继续原有业务流程。
    }, { once: true }); // 单次关闭后立即释放回调。
    dialog.showModal(); // 进入浏览器顶层并约束焦点，使底层编辑器暂时不可交互。
    if (kind === 'prompt') input.select(); // 选中默认名称，方便直接键入替换。
  }); // 返回等待用户选择的 Promise。
}

/** 输入弹窗：message 为说明，initialValue 为默认文本；返回输入或取消 null，临时挂载模态框，DOM 异常向上传递。 */
export function showPrompt(message: string, initialValue = ''): Promise<string | null> {
  return openDialog('prompt', message, initialValue); // 复用统一弹窗并保持 prompt 的空值语义。
}

/** message 为说明，options 为可选标题、按钮文字和危险样式；返回是否确认，关闭或取消返回false，DOM异常向上传递。 */
export async function showConfirm(message: string, options: ConfirmDialogOptions = {}): Promise<boolean> {
  return (await openDialog('confirm', message, '', options)) !== null; // 可选展示参数不改变确认和取消语义。
}

/** 通知入口：message 为纯文本；返回立即完成的 Promise<void>，显示非阻塞胶囊，DOM 异常向上传递。 */
export async function showAlert(message: string): Promise<void> {
  showMessage(message, /失败|无法|限制|错误|损坏/.test(message) ? 'error' : /^已|成功/.test(message) ? 'success' : 'info'); // 沿用原有入口，将通知统一显示为顶部消息。
}
