/** 粘贴入口只保留编辑器支持的格式，并将一次文字粘贴隔离为一个撤销步骤。 */
import { Extension } from '@tiptap/core'; // 注册无持久化状态的编辑器行为。
import { Plugin } from '@tiptap/pm/state'; // 在默认解析完成后接收整个粘贴切片。
import { closeHistory } from '@tiptap/pm/history'; // 显式分开粘贴前后的编辑记录，避免 500 毫秒内合并。

/** 可保留的文字样式；字体、字号、缩进、定位及 Office 的 mso 属性交由主题统一管理。 */
const TEXT_STYLE_LIST = ['color', 'background-color', 'font-weight', 'font-style', 'text-decoration'];
/** 结构属性覆盖表格、列表及本应用复制的自定义节点；其余属性不从外部带入。 */
const ATTRIBUTE_LIST = [
  'href', 'src', 'alt', 'title', 'colspan', 'rowspan', 'colwidth', 'start',
  'data-type', 'data-checked', 'data-callout', 'data-theme', 'data-emoji',
  'data-scale', 'data-align', 'data-caption', 'data-pm-slice',
];

/**
 * 清理剪贴板 HTML，在离线文档中处理，避免加载外部资源或执行脚本。
 * @param html 浏览器提供的 HTML 片段，可能包含网页布局或 Office 样式。
 * @returns 保留语义结构和支持样式的 HTML，后续仍由编辑器 schema 解析。
 */
export function cleanClipboardHTML(html: string): string {
  const clipboardDocument = new DOMParser().parseFromString(html, 'text/html'); // 惰性解析，不插入活动页面。
  // 脚本、样式和不可编辑的嵌入对象整棵移除，防止其文本成为正文。
  for (const element of clipboardDocument.querySelectorAll('script,style,meta,link,iframe,object,embed,svg,math')) {
    element.remove(); // 过滤节点只影响本次粘贴副本。
  }
  // 逐项重建属性，保留语义标签；未知标签随后由 schema 降级为可支持内容。
  for (const element of clipboardDocument.body.querySelectorAll('*')) {
    const style = element.getAttribute('style'); // 删除属性前暂存源文字样式。
    const sourceClass = element.getAttribute('class') ?? ''; // 暂存代码语言，外部布局类仍会被删除。
    const styleElement = clipboardDocument.createElement('span'); // 用浏览器 CSS 解析器过滤非法声明。
    styleElement.setAttribute('style', style ?? ''); // 缺省无样式，不引入默认字体或尺寸。
    for (const attribute of Array.from(element.attributes)) {
      // 移除事件、类、ID 及布局属性，避免宿主页 CSS 和外部行为干扰。
      if (!ATTRIBUTE_LIST.includes(attribute.name)) {
        element.removeAttribute(attribute.name);
      }
    }
    for (const property of TEXT_STYLE_LIST) {
      const value = styleElement.style.getPropertyValue(property); // 仅取允许的格式，不复制整个 style。
      if (value) {
        element.setAttribute('style', `${element.getAttribute('style') ?? ''}${property}:${value};`);
      }
    }
    // 代码语言由 class 表示，只恢复 language-* 标记，其余网页类名丢弃。
    if (element.tagName === 'CODE') {
      const language = /(?:^|\s)language-([\w+-]+)/.exec(sourceClass);
      if (language) {
        element.setAttribute('class', `language-${language[1]}`);
      }
    }
  }
  return clipboardDocument.body.innerHTML; // 不执行额外编辑事务，保持整段粘贴原子性。
}

/** 文字粘贴复用默认解析和粘贴规则；支持 Ctrl/Cmd+Shift+V 强制纯文本粘贴（DOC-08）；图片文件仍由组件的上传队列优先处理。 */
export const Clipboard = Extension.create({
  name: 'clipboard', // 稳定的扩展名称，用于编辑器装配。
  /** 无参创建插件列表；由编辑器管理插件的装配与销毁。 */
  addProseMirrorPlugins() {
    let forcePlainTextUntil = 0; // 记录 Ctrl/Cmd+Shift+V 纯文本粘贴快捷键有效截止时间戳（毫秒）。
    return [new Plugin({
      props: {
        transformPastedHTML: cleanClipboardHTML, // 在 schema 解析前清理外部格式。
        handleDOMEvents: {
          /** 记录 Ctrl/Cmd+Shift+V 按键窗口，确保随后的原生 paste 事件强制按纯文本插入（DOC-08）。 */
          keydown(_view, event) {
            if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'v') { // 命中纯文本粘贴快捷键。
              forcePlainTextUntil = Date.now() + 400; // 400ms 窗口覆盖系统派发 paste 事件的延迟。
            }
            return false; // 交由浏览器触发原生 paste 事件以读取剪贴板。
          },
          /** 在纯文本粘贴窗口内拦截富文本 HTML，仅插入 text/plain 内容（DOC-08）。 */
          paste(view, event) {
            if (Date.now() > forcePlainTextUntil) { // 默认粘贴（Ctrl+V）继续走清洗后的富文本流程。
              return false; // 不拦截默认粘贴。
            }
            forcePlainTextUntil = 0; // 消费本次纯文本粘贴标记。
            const plainText = event.clipboardData?.getData('text/plain') ?? ''; // 读取剪贴板纯文本。
            if (!plainText) { // 无纯文本内容时交回默认流程（例如图片粘贴）。
              return false; // 允许其他处理器接管。
            }
            event.preventDefault(); // 阻止富文本 HTML 粘贴。
            view.pasteText(plainText); // 以纯文本方式插入并保持独立撤销步骤。
            return true; // 已完成纯文本粘贴。
          },
        },
        /** view 为当前视图，_event 为已解析的原生事件，slice 为完整内容切片；返回是否消费粘贴。 */
        handlePaste(view, _event, slice) {
          // 空切片交还默认逻辑，避免空剪贴板删除当前选区。
          if (!slice.size) {
            return false;
          }
          // 单次替换保留选区语义；元数据继续触发 TipTap 的自动链接等粘贴规则。
          view.dispatch(closeHistory(view.state.tr)
            .replaceSelection(slice)
            .setMeta('paste', true)
            .setMeta('uiEvent', 'paste')
            .scrollIntoView());
          return true; // 已插入内容，阻止默认处理再次插入。
        },
      },
      /** transactionList 为本轮事务，_oldState 为旧状态，newState 为最新状态；返回不改正文的历史边界。 */
      appendTransaction(transactionList, _oldState, newState) {
        // 在粘贴及其追加规则结束后关闭分组，使紧接着的打字可以独立撤销。
        if (transactionList.some((transaction) => transaction.getMeta('paste'))) {
          return closeHistory(newState.tr).setMeta('addToHistory', false);
        }
        return null; // 普通输入保持原来的历史分组规则。
      },
    })];
  },
});
