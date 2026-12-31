<script setup lang="ts">
import { showMessage } from '@/utils/ui/message'; // 引入统一顶部消息，反馈复制结果。
import { computed, onBeforeUnmount, ref, watch } from 'vue'; // 引入 Vue 组合式 API
import { NodeViewContent, NodeViewWrapper, nodeViewProps } from '@tiptap/vue-3'; // 引入 TipTap Vue 3 节点视图工具
import {
  ChevronDown, // 展开与下拉小箭头图标
  ChevronRight, // 折叠态向右箭头图标
  Check, // 选中与复制成功对勾图标
  Copy, // 复制代码图标
  Search, // 语言搜索放大镜图标
  WrapText, // 自动换行图标
} from 'lucide-vue-next'; // 引入 Lucide Vue 3 图标库

const props = defineProps(nodeViewProps); // 声明接收 TipTap 注入的节点视图属性

interface LanguageOption { // 定义语言选项数据结构
  value: string; // lowlight 语言标识
  label: string; // 界面展示名称
  aliases: string[]; // 模糊搜索别名数组
} // 接口结束

const CODE_LANGUAGES: LanguageOption[] = [ // 飞书风格常用编程语言列表
  { value: '', label: 'Plain Text', aliases: ['text', 'txt', 'plain', '纯文本'] }, // 纯文本
  { value: 'javascript', label: 'JavaScript', aliases: ['js', 'node', 'jsx'] }, // JavaScript
  { value: 'typescript', label: 'TypeScript', aliases: ['ts', 'tsx'] }, // TypeScript
  { value: 'python', label: 'Python', aliases: ['py', 'python3'] }, // Python
  { value: 'java', label: 'Java', aliases: ['jdk', 'jvm'] }, // Java
  { value: 'c', label: 'C', aliases: ['clang'] }, // C 语言
  { value: 'cpp', label: 'C++', aliases: ['cxx', 'cc', 'cpp'] }, // C++
  { value: 'csharp', label: 'C#', aliases: ['cs', 'dotnet'] }, // C#
  { value: 'go', label: 'Go', aliases: ['golang'] }, // Go
  { value: 'rust', label: 'Rust', aliases: ['rs'] }, // Rust
  { value: 'sql', label: 'SQL', aliases: ['mysql', 'postgres', 'sqlite'] }, // SQL
  { value: 'bash', label: 'Bash / Shell', aliases: ['sh', 'zsh', 'shell', 'terminal'] }, // Shell
  { value: 'json', label: 'JSON', aliases: ['jsonc'] }, // JSON
  { value: 'xml', label: 'HTML / XML', aliases: ['html', 'svg', 'vue'] }, // HTML/XML
  { value: 'css', label: 'CSS', aliases: ['scss', 'less', 'style'] }, // CSS
  { value: 'yaml', label: 'YAML', aliases: ['yml'] }, // YAML
  { value: 'markdown', label: 'Markdown', aliases: ['md'] }, // Markdown
  { value: 'php', label: 'PHP', aliases: ['php'] }, // PHP
  { value: 'ruby', label: 'Ruby', aliases: ['rb'] }, // Ruby
  { value: 'swift', label: 'Swift', aliases: ['ios'] }, // Swift
  { value: 'kotlin', label: 'Kotlin', aliases: ['kt', 'android'] }, // Kotlin
  { value: 'diff', label: 'Diff', aliases: ['patch', 'git'] }, // Diff
]; // 语言列表结束

const langMenuOpen = ref(false); // 控制语言选择下拉框开关
const langQuery = ref(''); // 维护语言搜索框关键词
const dropdownRef = ref<HTMLDivElement | null>(null); // 持有语言下拉容器 DOM 引用
const searchInputRef = ref<HTMLInputElement | null>(null); // 持有语言搜索框 DOM 引用

const language = computed<string>(() => (props.node.attrs.language as string) || ''); // 当前选中的语言标识
const autoWrap = computed<boolean>(() => Boolean(props.node.attrs.autoWrap)); // 当前自动换行状态
const collapsed = computed<boolean>(() => Boolean(props.node.attrs.collapsed)); // 当前代码体折叠状态

const currentLangLabel = computed<string>(() => { // 计算当前语言展示文案
  const found = CODE_LANGUAGES.find((item) => item.value === language.value); // 查找语言配置
  return found ? found.label : language.value || 'Plain Text'; // 未匹配时回退
}); // 计算结束

const filteredLanguages = computed<LanguageOption[]>(() => { // 按搜索词实时筛选语言列表
  const kw = langQuery.value.trim().toLowerCase(); // 标准化关键词
  if (!kw) return CODE_LANGUAGES; // 空关键词展示全部
  return CODE_LANGUAGES.filter( // 模糊匹配名称、标识或别名
    (item) =>
      item.label.toLowerCase().includes(kw) || // 匹配名称
      item.value.toLowerCase().includes(kw) || // 匹配标识
      item.aliases.some((alias) => alias.toLowerCase().includes(kw)), // 匹配别名
  ); // 过滤结束
}); // 筛选结束

const lineCount = computed<number>(() => { // 实时计算当前代码总行数
  const text = props.node.textContent || ''; // 读取代码纯文本
  return Math.max(1, text.split('\n').length); // 至少保留第 1 行
}); // 行数计算结束

/**
 * 监听外部点击以自动关闭语言下拉框
 */
function handleClickOutside(event: MouseEvent): void { // 定义外部点击检测函数
  if (dropdownRef.value && !dropdownRef.value.contains(event.target as Node)) { // 点击在下拉外部
    langMenuOpen.value = false; // 关闭下拉框
    langQuery.value = ''; // 清空搜索词
  } // 外部判断结束
} // 检测函数结束

watch(langMenuOpen, (open) => { // 监听语言下拉框展开状态，管理全局点击事件与自动聚焦
  if (open) { // 展开时聚焦搜索框并注册监听
    window.setTimeout(() => searchInputRef.value?.focus(), 20); // 延迟聚焦搜索框
    document.addEventListener('mousedown', handleClickOutside); // 注册外部点击监听
  } else { // 关闭时移除监听
    document.removeEventListener('mousedown', handleClickOutside); // 清理监听
  } // 开关判断结束
}); // watch 结束

onBeforeUnmount(() => { // 组件销毁前确保解绑全局事件
  document.removeEventListener('mousedown', handleClickOutside); // 清理事件监听
}); // 生命周期结束

/**
 * 复制当前代码块全部纯文本到剪贴板
 */
async function handleCopyCode(): Promise<void> { // 定义一键复制函数
  const text = props.node.textContent || ''; // 提取纯代码文本
  try { // 优先调用现代剪贴板 API
    await navigator.clipboard.writeText(text); // 写入剪贴板
  } catch { // 降级兼容方案
    const textarea = document.createElement('textarea'); // 创建临时文本域
    textarea.value = text; // 写入内容
    textarea.style.position = 'fixed'; // 移出视口
    textarea.style.opacity = '0'; // 透明不可见
    document.body.appendChild(textarea); // 挂载
    textarea.select(); // 全选
    const succeeded = document.execCommand('copy'); // 获取降级复制结果，避免失败时误报成功。
    if (!succeeded) { // 复制被拒绝时清理节点并反馈手动操作方式。
      textarea.remove(); // 释放临时文本域。
      showMessage('复制失败，请选择代码后按 Ctrl+C 复制', 'error'); // 展示统一失败提示。
      return; // 阻止继续显示成功消息。
    }
    document.body.removeChild(textarea); // 卸载
  } // 降级结束
  showMessage('已拷贝', 'success'); // 成功后通过顶部胶囊统一反馈。
} // 复制函数结束

/**
 * 切换目标编程语言并触发 lowlight 重新语法着色
 */
function handleSelectLanguage(value: string): void { // 定义切换语言函数
  props.updateAttributes({ language: value || null }); // 更新节点语言属性
  langMenuOpen.value = false; // 关闭下拉框
  langQuery.value = ''; // 清空搜索词
} // 切换函数结束
</script>

<template>
  <NodeViewWrapper :class="['lark-codeblock', { 'is-wrap': autoWrap, 'is-collapsed': collapsed }]">
    <div class="lark-codeblock-header" contenteditable="false">
      <button
        type="button"
        class="codeblock-collapse-btn"
        :title="collapsed ? '展开代码块' : '折叠代码块'"
        @click="props.updateAttributes({ collapsed: !collapsed })"
      >
        <ChevronRight v-if="collapsed" :size="14" />
        <ChevronDown v-else :size="14" />
        <span>代码块</span>
        <span v-if="collapsed" class="codeblock-line-badge">共 {{ lineCount }} 行</span>
      </button>

      <div class="codeblock-toolbar-right">
        <div ref="dropdownRef" class="codeblock-lang-anchor">
          <button
            type="button"
            :class="['codeblock-tool-btn', { 'is-active': langMenuOpen }]"
            title="选择编程语言以启用语法高亮"
            @click="langMenuOpen = !langMenuOpen"
          >
            <span>{{ currentLangLabel }}</span>
            <ChevronDown :size="13" />
          </button>

          <div v-if="langMenuOpen" class="codeblock-lang-dropdown">
            <div class="codeblock-lang-search">
              <Search :size="13" class="lang-search-icon" />
              <input
                ref="searchInputRef"
                v-model="langQuery"
                type="text"
                class="lang-search-input"
                placeholder="搜索"
              />
            </div>
            <div class="codeblock-lang-list">
              <div v-if="filteredLanguages.length === 0" class="codeblock-lang-empty">未找到匹配语言</div>
              <button
                v-for="item in filteredLanguages"
                v-else
                :key="item.value || 'plaintext'"
                type="button"
                :class="['codeblock-lang-item', { 'is-selected': item.value === language }]"
                @click="handleSelectLanguage(item.value)"
              >
                <span>{{ item.label }}</span>
                <Check v-if="item.value === language" :size="14" />
              </button>
            </div>
          </div>
        </div>

        <span class="codeblock-tool-divider" />

        <button
          type="button"
          :class="['codeblock-tool-btn', { 'is-active': autoWrap }]"
          title="切换代码自动换行"
          @click="props.updateAttributes({ autoWrap: !autoWrap })"
        >
          <WrapText :size="13" />
          <!-- 文案表示点击后的动作，开启换行时与聊天截图一致显示“取消换行”。 -->
          <span>{{ autoWrap ? '取消换行' : '自动换行' }}</span>
        </button>

        <span class="codeblock-tool-divider" />

        <button
          type="button"
          class="codeblock-tool-btn"
          title="复制代码到剪贴板"
          @click="handleCopyCode"
        >
          <!-- 复制结果统一由顶部消息显示，按钮保持稳定。 -->
          <Copy :size="13" />
          <span>复制</span>
        </button>
      </div>
    </div>

    <div v-if="!collapsed" class="lark-codeblock-body">
      <div class="lark-codeblock-gutter" contenteditable="false" aria-hidden="true">
        <span v-for="n in lineCount" :key="n" class="codeblock-line-num">{{ n }}</span>
      </div>
      <pre class="lark-codeblock-pre"><NodeViewContent as="code" :class="language ? `language-${language}` : ''" /></pre>
    </div>
  </NodeViewWrapper>
</template>
