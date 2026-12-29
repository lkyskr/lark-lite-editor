import { Extension, VueRenderer } from '@tiptap/vue-3'; // 引入 TipTap Vue 3 扩展基类与组件渲染器
import Suggestion, { type SuggestionOptions, type SuggestionProps } from '@tiptap/suggestion'; // 引入建议触发插件
import SlashMenuList from './SlashMenuList.vue'; // 引入斜杠菜单 Vue 列表组件
import type { SlashCommandItem } from '../../types/document'; // 引入斜杠命令项接口

/**
 * 全部可用的类飞书斜杠菜单（/）命令清单
 */
export const SLASH_COMMANDS: SlashCommandItem[] = [ // 定义并导出斜杠命令数组
  {
    id: 'paragraph', // 正文 ID
    title: '正文', // 标题
    description: '普通文本段落', // 说明
    keywords: ['text', 'p', 'paragraph', '正文', '段落'], // 关键词
    group: '基础块', // 分组
    iconName: 'pilcrow', // 图标标识
    action: ({ editor, range }) => { // 执行切换正文
      editor.chain().focus().deleteRange(range).setParagraph().run(); // 删除触发词并设为段落
    }, // 动作结束
  },
  {
    id: 'h1', // H1 ID
    title: '一级标题', // 标题
    description: '用于文档主要章节标题', // 说明
    keywords: ['h1', 'heading1', 'title', '标题', '一级'], // 关键词
    group: '基础块', // 分组
    iconName: 'h1', // 图标标识
    action: ({ editor, range }) => { // 执行 H1
      editor.chain().focus().deleteRange(range).setNode('heading', { level: 1 }).run(); // 转为 H1
    }, // 动作结束
  },
  {
    id: 'h2', // H2 ID
    title: '二级标题', // 标题
    description: '用于次级小节标题', // 说明
    keywords: ['h2', 'heading2', 'subtitle', '标题', '二级'], // 关键词
    group: '基础块', // 分组
    iconName: 'h2', // 图标标识
    action: ({ editor, range }) => { // 执行 H2
      editor.chain().focus().deleteRange(range).setNode('heading', { level: 2 }).run(); // 转为 H2
    }, // 动作结束
  },
  {
    id: 'h3', // H3 ID
    title: '三级标题', // 标题
    description: '用于细粒度内容小标题', // 说明
    keywords: ['h3', 'heading3', '标题', '三级'], // 关键词
    group: '基础块', // 分组
    iconName: 'h3', // 图标标识
    action: ({ editor, range }) => { // 执行 H3
      editor.chain().focus().deleteRange(range).setNode('heading', { level: 3 }).run(); // 转为 H3
    }, // 动作结束
  },
  {
    id: 'taskList', // 待办 ID
    title: '待办清单', // 标题
    description: '可勾选的任务列表', // 说明
    keywords: ['todo', 'task', 'checkbox', '待办', '任务'], // 关键词
    group: '列表与任务', // 分组
    iconName: 'task', // 图标标识
    action: ({ editor, range }) => { // 执行待办
      editor.chain().focus().deleteRange(range).toggleTaskList().run(); // 切换待办清单
    }, // 动作结束
  },
  {
    id: 'bulletList', // 无序列表 ID
    title: '无序列表', // 标题
    description: '创建项目符号列表', // 说明
    keywords: ['ul', 'bullet', 'list', '无序', '列表'], // 关键词
    group: '列表与任务', // 分组
    iconName: 'bullet', // 图标标识
    action: ({ editor, range }) => { // 执行无序列表
      editor.chain().focus().deleteRange(range).toggleBulletList().run(); // 切换无序列表
    }, // 动作结束
  },
  {
    id: 'orderedList', // 有序列表 ID
    title: '有序列表', // 标题
    description: '创建带数字编号的列表', // 说明
    keywords: ['ol', 'ordered', 'number', '有序', '编号'], // 关键词
    group: '列表与任务', // 分组
    iconName: 'ordered', // 图标标识
    action: ({ editor, range }) => { // 执行有序列表
      editor.chain().focus().deleteRange(range).toggleOrderedList().run(); // 切换有序列表
    }, // 动作结束
  },
  {
    id: 'callout', // 高亮块 ID
    title: '高亮块', // 标题
    description: '飞书标志性带图标提示框', // 说明
    keywords: ['callout', 'tip', 'note', 'info', '高亮', '提示'], // 关键词
    group: '高级块', // 分组
    iconName: 'callout', // 图标标识
    action: ({ editor, range }) => { // 执行高亮块
      editor.chain().focus().deleteRange(range).insertCallout({ theme: 'blue', emoji: '💡' }).run(); // 插入高亮块
    }, // 动作结束
  },
  {
    id: 'codeBlock', // 代码块 ID
    title: '代码块', // 标题
    description: '支持多语言语法高亮与行号', // 说明
    keywords: ['code', 'pre', 'snippet', '代码'], // 关键词
    group: '高级块', // 分组
    iconName: 'code', // 图标标识
    action: ({ editor, range }) => { // 执行代码块
      editor.chain().focus().deleteRange(range).toggleCodeBlock().run(); // 切换代码块
    }, // 动作结束
  },
  {
    id: 'blockquote', // 引用块 ID
    title: '引用块', // 标题
    description: '强调摘录或补充说明', // 说明
    keywords: ['quote', 'blockquote', '引用'], // 关键词
    group: '高级块', // 分组
    iconName: 'quote', // 图标标识
    action: ({ editor, range }) => { // 执行引用块
      editor.chain().focus().deleteRange(range).toggleBlockquote().run(); // 切换引用块
    }, // 动作结束
  },
  {
    id: 'table', // 表格 ID
    title: '表格', // 标题
    description: '插入 3×4 飞书风格表格', // 说明
    keywords: ['table', 'grid', '表格'], // 关键词
    group: '高级块', // 分组
    iconName: 'table', // 图标标识
    action: ({ editor, range }) => { // 执行表格
      editor.chain().focus().deleteRange(range).insertTable({ rows: 3, cols: 4, withHeaderRow: false }).run(); // 插入 3×4 清爽表格
    }, // 动作结束
  },
  {
    id: 'divider', // 分割线 ID
    title: '分割线', // 标题
    description: '用水平横线分隔内容区块', // 说明
    keywords: ['hr', 'divider', 'line', '分割线'], // 关键词
    group: '高级块', // 分组
    iconName: 'divider', // 图标标识
    action: ({ editor, range }) => { // 执行分割线
      editor.chain().focus().deleteRange(range).setHorizontalRule().run(); // 插入水平线
    }, // 动作结束
  },
  {
    id: 'docRef', // 文档与标题引用 ID（M09）
    title: '引用文档或标题', // 标题
    description: '搜索并插入内部文档或章节链接', // 说明
    keywords: ['ref', 'link', 'doc', 'mention', '引用', '文档', '链接', '标题'], // 关键词
    group: '高级块', // 分组
    iconName: 'link', // 链接图标标识
    action: ({ editor, range }) => { // 删除触发词并唤出文档引用选择弹窗
      editor.chain().focus().deleteRange(range).run(); // 先移除 / 触发文本
      window.dispatchEvent(new CustomEvent('lark:open-doc-ref')); // 通知工作区弹出引用选择器
    }, // 动作结束
  },
]; // 命令清单结束

/**
 * 飞书风格斜杠菜单（/）TipTap Vue 3 扩展
 */
export const SlashCommandExtension = Extension.create({ // 创建并导出斜杠命令扩展
  name: 'slashCommand', // 扩展名称

  addOptions() { // 默认配置选项
    return { // 返回配置对象
      suggestion: { // Suggestion 配置
        char: '/', // 触发字符 /
        startOfLine: false, // 允许任意位置触发
        command: ({ editor, range, props }: { editor: SuggestionProps['editor']; range: SuggestionProps['range']; props: SlashCommandItem }) => { // 命令回调
          props.action({ editor, range }); // 执行命令动作
        }, // command 结束
        items: ({ query }: { query: string }) => { // 实时关键词过滤
          const keyword = query.trim().toLowerCase(); // 标准化搜索词
          if (!keyword) return SLASH_COMMANDS; // 空词展示全部
          return SLASH_COMMANDS.filter( // 过滤匹配项
            (item) =>
              item.title.toLowerCase().includes(keyword) || // 匹配标题
              item.description.toLowerCase().includes(keyword) || // 匹配描述
              item.keywords.some((kw) => kw.toLowerCase().includes(keyword)), // 匹配关键词
          ); // 过滤结束
        }, // items 结束
        render: () => { // 浮动弹窗生命周期钩子
          let component: VueRenderer | null = null; // 持有 VueRenderer 实例
          let popup: HTMLDivElement | null = null; // 持有浮动定位容器

          /**
           * 根据光标矩形动态计算防溢出弹出坐标
           */
          const updatePosition = (clientRect?: (() => DOMRect | null) | null): void => { // 定义坐标计算函数
            if (!popup || !clientRect) return; // 无效时退出
            const rect = clientRect(); // 读取光标矩形
            if (!rect) return; // 空矩形退出
            const menuWidth = 264; // 预设宽度
            const menuHeight = 320; // 预设最大高度
            const left = Math.min(rect.left, window.innerWidth - menuWidth - 16); // 右边缘限制
            const showAbove = rect.bottom + menuHeight > window.innerHeight && rect.top > menuHeight; // 底部空间检测
            const top = showAbove ? rect.top - menuHeight - 8 : rect.bottom + 8; // 动态决定上下弹出
            popup.style.left = `${Math.max(12, left)}px`; // 设置左坐标
            popup.style.top = `${Math.max(12, top)}px`; // 设置顶坐标
          }; // 坐标函数结束

          return { // 返回生命周期对象
            onStart: (props: SuggestionProps<SlashCommandItem>) => { // 触发开始时挂载 Vue 菜单
              component = new VueRenderer(SlashMenuList, { // 使用 VueRenderer 实例化菜单组件
                props, // 传入初始 Props
                editor: props.editor, // 绑定编辑器
              }); // 实例化结束
              popup = document.createElement('div'); // 创建浮动容器
              popup.className = 'slash-menu-portal'; // 绑定定位样式
              if (component.element) popup.appendChild(component.element); // 挂载组件 DOM
              document.body.appendChild(popup); // 挂入 body 顶层
              updatePosition(props.clientRect); // 初始化坐标
            }, // onStart 结束
            onUpdate: (props: SuggestionProps<SlashCommandItem>) => { // 筛选更新时刷新 Props 与坐标
              component?.updateProps(props); // 刷新组件数据
              updatePosition(props.clientRect); // 校准坐标
            }, // onUpdate 结束
            onKeyDown: (props: { event: KeyboardEvent }) => { // 拦截键盘导航与 Esc
              if (props.event.key === 'Escape') { // 按下 Esc 关闭弹窗
                popup?.remove(); // 移除 DOM
                popup = null; // 置空引用
                return true; // 消费事件
              } // Esc 判断结束
              return (component?.ref as { onKeyDown?: (p: { event: KeyboardEvent }) => boolean } | null)?.onKeyDown?.(props) ?? false; // 委派给列表组件
            }, // onKeyDown 结束
            onExit: () => { // 退出斜杠模式时销毁弹窗
              popup?.remove(); // 卸载容器
              popup = null; // 置空引用
              component?.destroy(); // 销毁 Vue 实例
              component = null; // 置空渲染器
            }, // onExit 结束
          }; // 生命周期结束
        }, // render 结束
      } as Partial<SuggestionOptions<SlashCommandItem>>, // 类型断言
    }; // 选项返回结束
  }, // addOptions 结束

  addProseMirrorPlugins() { // 注册 ProseMirror 底层插件
    return [ // 返回插件数组
      Suggestion({ // 创建 Suggestion 实例
        editor: this.editor, // 注入编辑器
        ...this.options.suggestion, // 展开配置
      }), // 实例化结束
    ]; // 数组结束
  }, // addProseMirrorPlugins 结束
}); // 扩展定义结束
