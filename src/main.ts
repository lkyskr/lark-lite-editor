import { createApp } from 'vue'; // 引入 Vue 3 应用创建入口函数
import App from './App.vue'; // 引入根应用组件
import './styles/index.css'; // 引入全局飞书风格浅色/暗黑双主题样式表

createApp(App).mount('#root'); // 创建 Vue 3 实例并挂载到 index.html 的 #root 容器
