import { Node, mergeAttributes, VueNodeViewRenderer } from '@tiptap/vue-3'; // 使用 Vue 节点视图编辑图片，存储仍采用 img。
import ImageNodeView from './ImageNodeView.vue'; // 图片排版控件仅在编辑器中渲染。

declare module '@tiptap/core' { // 扩展 TipTap 命令类型声明
  interface Commands<ReturnType> { // 注入图片插入命令接口
    customImage: { // 自定义图片命令命名空间
      insertImage: (options: { src: string; alt?: string }) => ReturnType; // 插入图片命令签名
    }; // 命名空间结束
  } // 命令接口结束
} // 模块声明结束

/**
 * 轻量级本地图片节点扩展（支持本地文件上传与剪贴板截图粘贴）
 */
export const ImageNodeExtension = Node.create({ // 创建并导出图片节点扩展
  name: 'customImage', // 节点名称
  group: 'block', // 作为独立块级元素展示
  draggable: true, // 允许块级拖拽

  addAttributes() { // 定义图片持久化属性
    return { // 返回属性配置
      src: { default: null }, // 图片地址或本地路径
      alt: { default: '文档图片' }, // 图片替代文本
      'data-scale': { default: null }, // 图片宽度占正文的百分比，旧图缺省时沿用自然宽度。
      'data-align': { default: null }, // 水平对齐方式，缺省靠左。
      'data-caption': { default: null }, // 独立于替代文本的可见说明。
    }; // 属性配置结束
  }, // addAttributes 结束

  /** 无参返回图片编辑视图的渲染器，不改变持久化 HTML 结构。 */
  addNodeView() { // 使用当前节点的属性更新接口。
    return VueNodeViewRenderer(ImageNodeView); // 复用 TipTap 提供的选中、拖动和销毁机制。
  },

  parseHTML() { // 定义从 HTML 解析图片的规则
    return [{ tag: 'img[src]' }]; // 匹配带有 src 的 img 标签
  }, // parseHTML 结束

  renderHTML({ HTMLAttributes }) { // 定义渲染为 HTML 的规则
    return ['img', mergeAttributes({ class: 'lark-doc-image' }, HTMLAttributes)]; // 输出带样式类的图片标签
  }, // renderHTML 结束

  addCommands() { // 注册插入图片链式命令
    return { // 返回命令对象
      insertImage: // 插入图片命令实现
        (options) => // 接收 src 和可选 alt
        ({ commands }) => // 从上下文获取内置命令
          commands.insertContent({ // 在光标处插入图片节点
            type: this.name, // 指定节点类型为 customImage
            attrs: options, // 写入图片属性
          }), // insertContent 结束
    }; // 命令对象结束
  }, // addCommands 结束
}); // 图片节点扩展结束
