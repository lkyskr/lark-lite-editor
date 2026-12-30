<script setup lang="ts">
import { isImeKey } from '../../../utils/ui/keyboard'; // 识别输入法正在处理的按键，避免误触发编辑命令。
import { showMessage } from '../../../utils/ui/message'; // 引入统一顶部消息，显示全部替换结果。
import { nextTick, ref, watch } from 'vue'; // 引入 Vue 组合式 API
import type { Editor } from '@tiptap/vue-3'; // 引入 TipTap 编辑器类型
import { ChevronDown, ChevronUp, Replace, ReplaceAll, Search, X } from 'lucide-vue-next'; // 引入图标
import {
  findMatchesInEditor, // 查找全部匹配项
  focusEditorMatch, // 滚动并选中匹配项
  replaceAllMatches, // 单事务全部替换
  replaceSingleMatch, // 单个替换
  type EditorTextMatch, // 匹配区间类型
} from '../../../features/documents/editor/findReplace'; // 引入查找替换核心工具（E01）

const props = defineProps<{ // 声明组件接收属性
  editor: Editor | null; // 当前编辑器实例
  isOpen: boolean; // 是否显示查找替换条
  focusReplace?: boolean; // 打开时是否直接聚焦替换输入框
}>(); // Props 结束

const emit = defineEmits<{ // 声明派发事件
  (e: 'close'): void; // 关闭查找替换条
}>(); // Emits 结束

const findInputRef = ref<HTMLInputElement | null>(null); // 查找输入框引用
const replaceInputRef = ref<HTMLInputElement | null>(null); // 替换输入框引用
const findQuery = ref(''); // 查找关键词
const replaceText = ref(''); // 替换目标文本
const caseSensitive = ref(false); // 是否区分大小写
const matches = ref<EditorTextMatch[]>([]); // 当前文档全部匹配区间
const activeIndex = ref(0); // 当前激活匹配下标

/**
 * 重新扫描当前文档并更新匹配总数，可选自动跳转到当前下标
 */
function refreshMatches(shouldFocusMatch = true): void { // 定义刷新匹配函数
  if (!props.editor || !findQuery.value) { // 无编辑器或空词时清空
    matches.value = []; // 清空列表
    activeIndex.value = 0; // 重置下标
    return; // 退出
  } // 判空结束
  const found = findMatchesInEditor(props.editor, findQuery.value, caseSensitive.value); // 执行全量扫描
  matches.value = found; // 更新匹配数组
  if (found.length === 0) { // 无匹配项
    activeIndex.value = 0; // 重置下标
    return; // 退出
  } // 空结果结束
  if (activeIndex.value >= found.length) activeIndex.value = 0; // 越界回绕
  if (shouldFocusMatch) { // 定位高亮当前命中项
    focusEditorMatch(props.editor, found[activeIndex.value]); // 选中并滚动居中
  } // 定位结束
} // 刷新匹配函数结束

watch( // 面板打开时自动聚焦输入框并刷新匹配
  () => props.isOpen, // 监听开关状态
  async (open) => { // 回调
    if (!open) return; // 关闭时不处理
    await nextTick(); // 等待 DOM 挂载
    if (props.focusReplace) replaceInputRef.value?.focus(); // Ctrl+H 聚焦替换框
    else findInputRef.value?.focus(); // Ctrl+F 聚焦查找框
    findInputRef.value?.select(); // 选中已有关键词便于直接改写
    refreshMatches(true); // 刷新匹配
  }, // 回调结束
); // watch 结束

watch([findQuery, caseSensitive], () => { // 查找词或大小写开关变更时实时刷新匹配
  activeIndex.value = 0; // 重置到首处匹配
  refreshMatches(true); // 重新扫描并定位
}); // watch 结束

/**
 * 跳转到上一处或下一处匹配（E01）
 */
function navigateMatch(step: 1 | -1): void { // 定义上下匹配跳转函数
  if (!props.editor || matches.value.length === 0) return; // 无匹配项退出
  const total = matches.value.length; // 总数
  activeIndex.value = (activeIndex.value + step + total) % total; // 循环上下切换
  focusEditorMatch(props.editor, matches.value[activeIndex.value]); // 定位选中目标
} // 跳转函数结束

/**
 * 替换当前选中的单个匹配项并自动跳至下一处（E01）
 */
function handleReplaceOne(): void { // 定义单个替换处理函数
  if (!props.editor || matches.value.length === 0) return; // 无匹配项退出
  const current = matches.value[activeIndex.value]; // 获取当前命中区间
  if (!current) return; // 判空保护
  replaceSingleMatch(props.editor, current, replaceText.value); // 执行保留格式的单个替换
  refreshMatches(true); // 重新扫描并定位下一处
} // 单个替换处理结束

/**
 * 单事务替换全部匹配项，保留相邻格式且支持一次 Ctrl+Z 撤销（E01）
 */
function handleReplaceAll(): void { // 定义全部替换处理函数
  if (!props.editor || !findQuery.value) return; // 判空退出
  const count = replaceAllMatches(props.editor, findQuery.value, replaceText.value, caseSensitive.value); // 执行单事务全部替换
  refreshMatches(false); // 刷新剩余匹配数
  showMessage(count > 0 ? `已替换 ${count} 处（可按 Ctrl+Z 一次撤销）` : '未找到可替换内容', count > 0 ? 'success' : 'info'); // 反馈提示
} // 全部替换处理结束

/** 处理查找框按键 event，回车定位下一处，配合 Shift 定位上一处，无返回值。 */
function handleFindKeydown(event: KeyboardEvent): void {
  if (isImeKey(event)) { // 输入法选词不触发跳转。
    return; // 保留系统默认操作。
  }
  if (event.key === 'Enter') { // 仅处理匹配跳转，退出由面板统一处理。
    event.preventDefault(); // 阻止默认行为
    navigateMatch(event.shiftKey ? -1 : 1); // Shift+Enter 上一处，否则下一处
  } // 分支结束
} // 键盘处理结束
</script>

<template>
  <!-- 输入框与操作按钮共用退出入口，候选词选择期间保留输入法的 Escape 行为。 -->
  <div
    v-if="isOpen"
    class="find-replace-bar"
    role="region"
    aria-label="文档内查找与替换"
    @keydown.esc="!isImeKey($event) && emit('close')"
  >
    <div class="find-replace-row">
      <div class="find-input-wrap">
        <Search :size="13" class="search-icon" />
        <input
          ref="findInputRef"
          v-model="findQuery"
          type="text"
          class="find-replace-input"
          placeholder="查找当前文档内容..."
          @keydown="handleFindKeydown"
        />
        <span class="find-match-counter">
          {{ matches.length > 0 ? `${activeIndex + 1} / ${matches.length}` : '0 项' }}
        </span>
      </div>

      <button
        type="button"
        :class="['topbar-icon-btn', { 'is-active': caseSensitive }]"
        title="区分大小写"
        @click="caseSensitive = !caseSensitive"
      >
        Aa
      </button>
      <button type="button" class="topbar-icon-btn" title="上一处 (Shift+Enter)" :disabled="matches.length === 0" @click="navigateMatch(-1)">
        <ChevronUp :size="15" />
      </button>
      <button type="button" class="topbar-icon-btn" title="下一处 (Enter)" :disabled="matches.length === 0" @click="navigateMatch(1)">
        <ChevronDown :size="15" />
      </button>
      <button type="button" class="topbar-icon-btn" title="关闭 (Esc)" @click="emit('close')">
        <X :size="15" />
      </button>
    </div>

    <div class="find-replace-row">
      <div class="find-input-wrap">
        <Replace :size="13" class="search-icon" />
        <!-- 选词时保留回车及 Esc，普通回车才阻止默认行为并执行替换。 -->
        <input
          ref="replaceInputRef"
          v-model="replaceText"
          type="text"
          class="find-replace-input"
          placeholder="替换为..."
          @keydown.enter="!isImeKey($event) && ($event.preventDefault(), handleReplaceOne())"
        />
      </div>

      <button type="button" class="topbar-action-btn" :disabled="matches.length === 0" @click="handleReplaceOne">
        <Replace :size="13" />
        <span>替换</span>
      </button>
      <button type="button" class="topbar-action-btn" :disabled="matches.length === 0" @click="handleReplaceAll">
        <ReplaceAll :size="13" />
        <span>全部替换</span>
      </button>
    </div>

  </div>
</template>
