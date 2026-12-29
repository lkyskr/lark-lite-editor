import { TableView } from '@tiptap/extension-table'; // 继承原有列宽调整与表格渲染。
import type { Node } from '@tiptap/pm/model'; // 声明表格文档节点。
import type { EditorView, ViewMutationRecord } from '@tiptap/pm/view'; // 编辑视图和 DOM 变化记录。
import { TextSelection } from '@tiptap/pm/state'; // 将表格命令定位到实际操作的表格。
import { closeHistory } from '@tiptap/pm/history'; // 让每次增行、增列和移动都能独立撤销。
import { addColumnAfter, addRowAfter, moveTableColumn, moveTableRow, TableMap } from '@tiptap/pm/tables'; // 复用编辑器已有的表格事务。

/** 在可调列宽的表格外围加入行列排序条和末尾添加按钮，临时控件不参与文档序列化。 */
export class SortableTableView extends TableView {
  private readonly view: EditorView; // 当前编辑视图，随表格节点销毁。
  private readonly controls = document.createElement('div'); // 承载不属于表格正文的按钮。
  private readonly line = document.createElement('div'); // 拖动期间显示目标边界。
  private drag: { row: boolean; from: number; table: Node } | null = null; // row 区分行列，from 是零基源下标，table 用于检测拖动期间的内容变化。

  /** 用 table 节点、最小列宽 cellMinWidth（像素）和编辑视图 view 初始化表格，创建局部控件并绑定拖放。 */
  constructor(table: Node, cellMinWidth: number, view: EditorView) {
    super(table, cellMinWidth); // 保留原生表格、列组和可编辑 tbody。
    this.view = view; // 供后续操作提交事务。
    this.controls.contentEditable = 'false'; // 控件不接收正文输入。
    this.controls.className = 'table-edges'; // 限定控件样式作用范围。
    this.dom.append(this.controls); // 放在 table 之外，避免被识别为单元格。
    this.controls.append(this.line); // 指示线默认没有尺寸。
    for (const row of [true, false]) { // row 为真创建纵向行手柄，否则创建横向列手柄。
      const label = row ? '行' : '列'; // 当前方向的中文提示。
      const grip = document.createElement('button'); // 整条边缘可拖动，按实际指针坐标确定来源。
      grip.type = 'button'; // 禁止触发表单提交。
      grip.className = row ? 'edge-rows' : 'edge-columns'; // 左侧移动行，顶部移动列。
      grip.setAttribute('aria-label', '拖动排序' + label); // 键盘和辅助技术可识别方向。
      // event 为原生拖动开始事件，记录来源并阻止编辑器接管，不返回数据。
      grip.ondragstart = event => { // 只允许从当前表格的边缘开始拖动。
        event.stopPropagation(); // 不触发整表拖动。
        const from = this.indexAt(row, event); // 由实际行高或列宽推算起点。
        if (grip.disabled || from < 0 || !event.dataTransfer) { // 无效位置或不兼容结构。
          event.preventDefault(); // 拒绝拖动。
          return; // 保持内容不变。
        }
        this.drag = { row, from, table: this.node }; // 冻结源表和行列序号。
        event.dataTransfer.effectAllowed = 'move'; // 仅允许移动。
      };
      // 无参处理拖动结束或 Esc 取消，清除本次状态，无返回值。
      grip.ondragend = () => this.finish(); // 在表外释放时也清理。
      const add = document.createElement('button'); // 末尾快速增行或增列按钮。
      add.type = 'button'; // 不提交外层表单。
      add.title = '末尾添加一' + label; // 说明新增位置。
      add.className = row ? 'edge-add-row' : 'edge-add-column'; // 下方增行，右侧增列。
      add.textContent = '+'; // 与编辑器现有加号入口一致。
      // 无参响应点击，执行末尾插入，无返回值。
      add.onclick = () => this.apply(row); // 命令根据表格最后一个单元格计算位置。
      this.controls.append(grip, add); // 控件仅创建一次。
    }
    this.syncGrips(); // 初次加载时同步合并状态。
    // event 为表格范围内的拖动事件，预览目标边界，不写正文，无返回值。
    this.dom.ondragover = event => { // 仅处理本表发起的行列拖动。
      if (!this.drag) return; // 保留普通文本和图片拖动能力。
      event.preventDefault(); // 允许浏览器在此触发放置事件。
      event.stopPropagation(); // 阻止外层编辑器插入拖动内容。
      const { row, from } = this.drag; // row 决定方向，from 决定目标指示线位于前端还是后端。
      const to = this.indexAt(row, event); // 获取目标行或列序号。
      this.line.hidden = to < 0 || to === from; // 同位置和无效落点不显示指示线。
      if (this.line.hidden) return; // 不读取无效的 DOM 位置。
      const target = row ? this.table.rows[to] : this.table.rows[0].cells[to]; // 对应整行或首行中的列。
      const edge = row ? target.offsetTop + (to > from ? target.offsetHeight : 0) : target.offsetLeft + (to > from ? target.offsetWidth : 0); // 目标远离源的一侧，单位像素。
      this.line.className = row ? 'edge-line-row' : 'edge-line-column'; // 分别绘制水平线和竖线。
      this.line.style.top = (this.table.offsetTop + (row ? edge : 0)) + 'px'; // 以表格外框为基准定位纵坐标。
      this.line.style.left = (this.table.offsetLeft + (row ? 0 : edge)) + 'px'; // 以表格外框为基准定位横坐标。
    };
    // event 为最终放置事件，冻结来源后校验目标，最多提交一次排序，无返回值。
    this.dom.ondrop = event => { // 仅在本表内释放才移动。
      if (!this.drag) return; // 外部拖入交由原有编辑器处理。
      event.preventDefault(); // 不执行原生文本放置。
      event.stopPropagation(); // 禁止重复提交。
      const { row, from, table: source } = this.drag; // row 表示方向，from 为源下标，source 为开始时的表格。
      const to = this.indexAt(row, event); // 使用释放时下标。
      this.finish(); // 先清理拖动状态，再更新表格。
      if (source === this.node && to >= 0 && to !== from) this.apply(row, from, to); // 只操作未发生变化的表格。
    };
  }

  /** 按 row 方向和 event 的客户区坐标查找行列下标，未命中返回 -1，无副作用。 */
  private indexAt(row: boolean, event: DragEvent): number {
    const cells: Element[] = row ? Array.from(this.table.rows) : Array.from(this.table.rows[0].cells); // 取实际渲染的行或第一行各列。
    // element 为遍历的行或单元格，返回坐标是否落入其范围，无副作用。
    return cells.findIndex(element => { // 按布局判断，兼容不等宽列与多行内容。
      const rect = element.getBoundingClientRect(); // 读取当前视口中的边界，单位像素。
      return row ? event.clientY >= rect.top && event.clientY < rect.bottom : event.clientX >= rect.left && event.clientX < rect.right; // 只匹配操作方向。
    });
  }

  /** 无参同步拖动条可用状态和禁用原因，不修改文档，无返回值。 */
  private syncGrips(): void {
    const map = TableMap.get(this.node); // 获取表格矩阵，同一合并单元格会占多个位置。
    const merged = new Set(map.map).size !== map.map.length; // 发现跨行或跨列时统一禁用排序。
    for (const grip of this.controls.querySelectorAll<HTMLButtonElement>('[aria-label]')) { // grip 为顶部或左侧的拖动按钮。
      grip.disabled = merged; // 合并表格仍可使用末尾加号。
      grip.draggable = !merged; // 禁止启动不支持的操作。
      grip.title = merged ? '含合并单元格，请拆分后再排序' : grip.getAttribute('aria-label')!; // 明确提示禁用原因。
    }
  }

  /** 无参取消指示线和来源快照，无返回值，不改变表格内容。 */
  private finish(): void {
    this.drag = null; // 清除源表引用。
    this.line.hidden = true; // 隐藏临时落点。
  }

  /** row 决定操作方向，from 和 to 是排序起止下标，省略时追加一行或一列。提交独立事务，无返回值。 */
  private apply(row: boolean, from?: number, to?: number): void {
    const map = TableMap.get(this.node); // 读取当前表格网格。
    const start = this.view.posAtDOM(this.contentDOM, 0); // 表格第一行前的文档位置。
    const pos = start + map.map[map.map.length - 1] + 1; // 最后一个逻辑单元格内部的起始位置。
    const tr = this.view.state.tr; // 先定位到当前操作的表格，避免误操作其他表格。
    tr.setSelection(TextSelection.near(tr.doc.resolve(pos))); // 即使原光标位于表外，命令也能找到正确表格。
    this.view.dispatch(tr); // 此事务仅改变选区，不产生正文历史。
    const command = from === undefined || to === undefined // 省略位置代表追加，提供位置代表排序。
      ? (row ? addRowAfter : addColumnAfter) // 复用末尾单元格后的插入命令。
      : (row ? moveTableRow : moveTableColumn)({ from, to, select: false }); // 维持原有表头类型与单元格内容。
    // change 为表格命令产生的事务，独立记录并提交，无返回值。
    command(this.view.state, change => this.view.dispatch(closeHistory(change))); // 一次撤销整个操作。
    this.view.focus(); // 恢复编辑器键盘快捷键。
  }

  /** 依据新节点 node 更新表格并同步排序能力，返回原视图是否可复用。 */
  update(node: Node): boolean {
    if (!super.update(node)) return false; // 不兼容类型由编辑器重建。
    this.syncGrips(); // 合并或拆分后立即更新排序状态。
    return true; // 沿用原视图。
  }

  /** 检查 event 是否来自边缘控件，返回真时跳过正文的选区和拖动处理，不阻止浏览器原生事件。 */
  stopEvent(event: Event): boolean {
    return this.controls.contains(event.target as globalThis.Node); // 仅隔离控件，单元格仍保留原有编辑能力。
  }

  /** 判断 mutation 是否为工具区域的变化，返回真时无需重解析正文。 */
  ignoreMutation(mutation: ViewMutationRecord): boolean {
    return this.controls.contains(mutation.target) || super.ignoreMutation(mutation); // 落点和按钮样式不进入正文事务。
  }
}
