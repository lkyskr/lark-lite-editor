import { VueNodeViewRenderer } from '@tiptap/vue-3'; // 引入 TipTap Vue 3 节点视图渲染器
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight'; // 引入语法高亮代码块基类
import { common, createLowlight } from 'lowlight'; // 引入常用编程语言语法解析器集合
import CodeBlockNodeView from './CodeBlockNodeView.vue'; // 引入飞书代码块 Vue 视图组件

const lowlightInstance = createLowlight(common); // 初始化包含 30+ 常用编程语言的 lowlight 引擎

/**
 * 集成 lowlight 语法高亮、飞书顶部工具栏与左侧行号的 Vue 3 代码块扩展
 */
export const LarkCodeBlockExtension = CodeBlockLowlight.extend({ // 继承官方高亮代码块并扩展属性与交互
  addAttributes() { // 扩展持久化属性
    return { // 保留父类 language 属性并增加换行与折叠状态
      ...this.parent?.(), // 继承 language 属性解析与渲染逻辑
      autoWrap: { // 自动换行开关属性
        default: false, // 默认关闭
        parseHTML: (el) => el.getAttribute('data-wrap') === 'true', // 从 HTML 恢复
        renderHTML: (attrs) => (attrs.autoWrap ? { 'data-wrap': 'true' } : {}), // 写入属性
      }, // autoWrap 结束
      collapsed: { // 折叠状态属性
        default: false, // 默认展开
        parseHTML: (el) => el.getAttribute('data-collapsed') === 'true', // 从 HTML 恢复
        renderHTML: (attrs) => (attrs.collapsed ? { 'data-collapsed': 'true' } : {}), // 写入属性
      }, // collapsed 结束
    }; // 属性结束
  }, // addAttributes 结束

  addKeyboardShortcuts() { // 在代码块内按 Tab 插入 2 空格缩进
    return { // 返回快捷键映射
      Tab: () => { // 拦截 Tab 键
        if (!this.editor.isActive('codeBlock')) return false; // 非代码块放行
        return this.editor.commands.insertContent('  '); // 插入双空格
      }, // Tab 结束
    }; // 返回结束
  }, // addKeyboardShortcuts 结束

  addNodeView() { // 注册 Vue 3 交互式节点视图
    return VueNodeViewRenderer(CodeBlockNodeView); // 绑定飞书代码块组件
  }, // addNodeView 结束
}).configure({ // 注入 lowlight 引擎
  lowlight: lowlightInstance, // 绑定高亮实例
  defaultLanguage: null, // 新建代码块默认为 Plain Text
}); // 扩展配置结束
