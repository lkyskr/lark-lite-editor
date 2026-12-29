import { Extension } from '@tiptap/core'; // 注册纯视图扩展，保持文档模式不变。
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'; // 跟随编辑事务维护折叠位置与光标。
import { Decoration, DecorationSet } from '@tiptap/pm/view'; // 用装饰隐藏节点，避免写入正文或导出文件。

/** 标题后的折叠区间，使用 ProseMirror 文档偏移。 */
interface Section {
  start: number; // 标题节点之前的位置。
  from: number; // 标题结束后第一个正文块的起点。
  to: number; // 首个同级或更高标题之前，或文档末尾。
}

const key = new PluginKey<Section[]>('headingFold'); // 每个编辑器单独保存当前折叠区间。

/** 提供顶层标题折叠按钮，跳转到隐藏区域时自动展开，保存和导出保留全部节点。 */
export const HeadingFold = Extension.create({
  name: 'headingFold', // 扩展唯一名称。
  /** 无参生成当前编辑器的折叠插件数组，不改动正文。 */
  addProseMirrorPlugins() { // 随编辑器创建与销毁，不额外监听全局事件。
    return [new Plugin<Section[]>({ // 由编辑器管理每个文档的视图状态。
      key, // 使用独立键传递折叠操作。
      state: { // 折叠状态跟随文档位置变化。
        /** 无参初始化折叠区间，返回空数组，默认全部展开。 */
        init: () => [], // 首次加载展示所有内容。
        /** 将事务 tr 应用于旧区间 previous，返回映射后的区间，正文替换时移除失效标题。 */
        apply(tr, previous) { // 只为已折叠标题维护位置。
          const toggle = tr.getMeta(key) as number | undefined; // 用户点击的标题位置，零也是有效位置。
          if (!tr.docChanged && toggle === undefined && !tr.selectionSet) return previous; // 无关事务复用已有区间。
          const starts = new Set<number>(); // 收集仍存在的折叠标题。
          for (const section of previous) { // section 是上次状态中的单个折叠范围。
            const mapped = tr.mapping.mapResult(section.start); // 根据插入、删除调整标题起点。
            if (!mapped.deleted) starts.add(mapped.pos); // 切换文档或删除标题后丢弃旧状态。
          }
          if (toggle !== undefined && !starts.delete(toggle)) starts.add(toggle); // 已折叠则取消，否则加入。
          const sections: Section[] = []; // 计算本次事务后的实际隐藏区间。
          for (const start of starts) { // start 为新的标题起点。
            const heading = tr.doc.nodeAt(start); // 检查标题是否已经转换为其他块。
            if (heading?.type.name !== 'heading') continue; // 非标题不再折叠。
            const from = start + heading.nodeSize; // 跳过标题自身。
            let to = from; // 从紧邻正文开始查找边界。
            while (to < tr.doc.content.size) { // 仅扫描顶层兄弟，列表和表格保持整体。
              const next = tr.doc.nodeAt(to); // 下一完整块。
              if (!next || (next.type.name === 'heading' && next.attrs.level <= heading.attrs.level)) break; // 遇到同级或更高标题停止。
              to += next.nodeSize; // 纳入当前正文或次级标题。
            }
            const head = tr.selection.head; // 当前跳转或输入的目标位置。
            if (tr.selectionSet && head >= start && head < to && toggle === undefined) continue; // 大纲或查找命中时展开目标和隐藏它的祖先。
            if (to > from) sections.push({ start, from, to }); // 仅保存包含正文的区间。
          }
          return sections; // 交由视图生成折叠装饰。
        },
      },
      props: { // 编辑区视图专用属性。
        /** 根据 state 中的折叠区间生成装饰集合，仅影响显示。 */
        decorations(state) { // 按文档顺序处理各个顶层块。
          const sections = key.getState(state) ?? []; // 当前折叠范围。
          const marks: Decoration[] = []; // 收集隐藏样式和按钮。
          // 遍历顶层块 node，按起点 pos 与下标 index 追加装饰，无返回值。
          state.doc.forEach((node, pos, index) => { // node 为顶层块，pos 是文档起点，index 为同级下标；回调只收集装饰，无返回值。
            // section 表示一个已折叠范围，返回当前块是否被其覆盖，不修改状态。
            if (sections.some(section => pos >= section.from && pos < section.to)) { // 祖先折叠时不展示子按钮。
              marks.push(Decoration.node(pos, pos + node.nodeSize, { class: 'heading-fold-hidden' })); // 用临时类隐藏完整块。
              return; // 跳过隐藏区域内的标题控件。
            }
            if (node.type.name !== 'heading') return; // 普通正文不显示按钮。
            const next = state.doc.maybeChild(index + 1); // 查看标题后有无可折叠内容。
            if (!next || (next.type.name === 'heading' && next.attrs.level <= node.attrs.level)) return; // 空章节不展示无效操作。
            // section 为已折叠区间，返回它是否由当前标题控制。
            const folded = sections.some(section => section.start === pos); // 确定图标及辅助提示。
            // view 为编辑视图，getPos 返回按钮实时偏移，回调创建并返回不参与正文序列化的按钮。
            marks.push(Decoration.widget(pos + 1, (view, getPos) => { // 按钮放在标题内部，保持顶层块与手柄下标一致。
              const button = document.createElement('button'); // 使用原生按钮支持键盘激活。
              button.type = 'button'; // 不提交外层表单。
              button.className = 'heading-fold-toggle'; // 应用独立的折叠控件样式。
              button.title = folded ? '展开章节' : '折叠章节'; // 提供可读的操作提示。
              button.setAttribute('aria-expanded', String(!folded)); // 同步无障碍展开状态。
              // event 为鼠标按下事件，阻止焦点提前移动，无返回值。
              button.onmousedown = event => event.preventDefault(); // 避免浏览器改变选区。
              // 无参响应按钮激活，派发仅影响视图和选区的事务，无返回值。
              button.onclick = () => { // 从当前视图获取最新位置。
                const at = getPos(); // 标题正文起点。
                if (at === undefined) return; // 已移除的按钮不操作。
                const tr = view.state.tr.setMeta(key, at - 1); // 由标题内部位置还原顶层起点。
                tr.setSelection(TextSelection.create(tr.doc, at)); // 光标移至可见标题，避免继续编辑隐藏内容。
                view.dispatch(tr); // 更新折叠显示，不生成正文历史。
              };
              return button; // 由 ProseMirror 管理按钮挂载和销毁。
            }, { side: -1, key: 'fold-' + pos + '-' + folded })); // 按钮位于光标左侧，同位置与状态复用 DOM。
          });
          return DecorationSet.create(state.doc, marks); // 返回独立于正文的显示层。
        },
      },
    })];
  },
});
