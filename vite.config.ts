import { defineConfig } from 'vite'; // 引入 Vite 配置定义函数
import vue from '@vitejs/plugin-vue'; // 引入 Vue 3 官方 Vite 插件

export default defineConfig({ // 导出 Vite 构建与开发服务器配置
  plugins: [vue()], // 启用 Vue 3 单文件组件编译与热更新插件
  server: { // 开发服务器配置项
    port: 5174, // 默认端口 5174，被占用时自动顺延
    open: false, // 禁止自动弹出系统默认浏览器
    proxy: { // 配置本地开发代理，将 API 与上传图片请求转发给 SQLite 后端
      '/api': { // 转发全部 REST API 请求
        target: 'http://127.0.0.1:3001', // 指向本地 Express + SQLite 服务
        changeOrigin: true, // 修改请求源头
      }, // /api 代理结束
      '/uploads': { // 转发本地硬盘图片静态访问请求
        target: 'http://127.0.0.1:3001', // 指向本地 Express 静态文件服务
        changeOrigin: true, // 修改请求源头
      }, // /uploads 代理结束
    }, // proxy 结束
  }, // 开发服务器配置结束
}); // 配置对象导出结束
