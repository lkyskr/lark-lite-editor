import { Node, mergeAttributes, VueNodeViewRenderer } from '@tiptap/vue-3'; // 引入 TipTap Vue 3 节点基类与视图渲染器
import CalloutNodeView from './CalloutNodeView.vue'; // 引入飞书高亮块 Vue 节点视图组件
import type { CalloutTheme } from '../../types/document'; // 引入高亮块主题类型

declare module '@tiptap/core' { // 扩展 TipTap 命令类型声明
  interface Commands<ReturnType> { // 注入自定义高亮块命令接口
    callout: { // 高亮块命令命名空间
      insertCallout: (attrs?: { theme?: CalloutTheme; emoji?: string }) => ReturnType; // 插入高亮块命令签名
    }; // 命名空间结束
  } // 命令接口结束
} // 模块声明结束

/**
 * 飞书风格高亮块（Callout）TipTap Vue 3 自定义节点扩展
 */
export const CalloutExtension = Node.create({ // 创建并导出高亮块节点扩展
  name: 'callout', // 定义节点名称
  group: 'block', // 归类为块级节点
  content: 'block+', // 允许内部包含一个或多个块级内容
  defining: true, // 作为独立边界节点防止退格误破坏结构

  addAttributes() { // 定义节点持久化属性
    return { // 返回属性映射配置
      theme: { // 主题色属性
        default: 'blue', // 默认蓝色
        parseHTML: (element) => element.getAttribute('data-theme') || 'blue', // 从 HTML 解析主题
        renderHTML: (attributes) => ({ 'data-theme': attributes.theme }), // 渲染属性
      }, // 主题属性结束
      emoji: { // 图标属性
        default: '💡', // 默认灯泡
        parseHTML: (element) => element.getAttribute('data-emoji') || '💡', // 从 HTML 解析图标
        renderHTML: (attributes) => ({ 'data-emoji': attributes.emoji }), // 渲染属性
      }, // 图标属性结束
    }; // 属性返回结束
  }, // addAttributes 结束

  parseHTML() { // 定义从 HTML 反序列化规则
    return [{ tag: 'div[data-callout="true"]' }]; // 匹配带标识的 div
  }, // parseHTML 结束

  renderHTML({ HTMLAttributes }) { // 定义序列化为静态 HTML 规则
    return ['div', mergeAttributes({ 'data-callout': 'true' }, HTMLAttributes), 0]; // 输出带槽位的 div
  }, // renderHTML 结束

  addNodeView() { // 注册 Vue 3 交互式节点视图
    return VueNodeViewRenderer(CalloutNodeView); // 绑定自定义高亮块 Vue 组件
  }, // addNodeView 结束

  addCommands() { // 注册链式调用命令
    return { // 返回命令对象
      insertCallout: // 插入高亮块命令实现
        (attrs = {}) => // 接收可选主题与图标
        ({ commands }) => // 获取内置命令集
          commands.insertContent({ // 插入高亮块节点结构
            type: this.name, // 指定节点类型
            attrs: { // 初始属性
              theme: attrs.theme || 'blue', // 默认蓝色
              emoji: attrs.emoji || '💡', // 默认图标
            }, // 属性结束
            content: [{ type: 'paragraph' }], // 默认内置空段落
          }), // insertContent 结束
    }; // 命令对象结束
  }, // addCommands 结束
}); // 高亮块节点扩展结束
