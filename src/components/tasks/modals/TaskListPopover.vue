<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'; // 引入 Vue 组合式 API
import { Check, Plus } from 'lucide-vue-next'; // 引入选中对勾与新建加号图标
import type { TaskListItem } from '../../../types/task'; // 引入清单类型

const props = defineProps<{ // 声明单元格所属清单浮层属性
  taskId: string; // 当前任务 ID
  currentListId: string; // 当前所属清单 ID
  lists: TaskListItem[]; // 全部可选清单
  anchorRect: { left: number; top: number; bottom: number; width: number }; // 单元格视口坐标
}>(); // Props 结束

const emit = defineEmits<{ // 声明向上派发事件
  (e: 'close'): void; // 关闭浮层
  (e: 'select', payload: { taskId: string; listId: string }): void; // 选中已有清单
  (e: 'create-and-select', payload: { taskId: string; name: string }): void; // 搜索无匹配时直接新建清单并分配
}>(); // Emits 结束

const popoverRef = ref<HTMLElement | null>(null); // 浮层根引用
const inputRef = ref<HTMLInputElement | null>(null); // 搜索输入框引用
const query = ref(''); // 搜索或新建清单输入值

const filteredLists = computed<TaskListItem[]>(() => { // 按关键词过滤清单
  const q = query.value.trim().toLowerCase(); // 清洗关键词
  if (!q) return props.lists; // 无关键词返回全部
  return props.lists.filter((item) => item.name.toLowerCase().includes(q)); // 模糊匹配名称
}); // filteredLists 结束

const canCreateNew = computed<boolean>(() => { // 输入了不重名的新名称时显示快速新建项
  const trimmed = query.value.trim(); // 清洗输入
  if (!trimmed) return false; // 空输入不新建
  return !props.lists.some((item) => item.name.toLowerCase() === trimmed.toLowerCase()); // 避免同名重复
}); // canCreateNew 结束

const popoverStyle = computed<Record<string, string>>(() => { // 防溢出定位样式
  const popWidth = Math.max(220, Math.min(280, props.anchorRect.width + 24)); // 贴合单元格宽度
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280; // 视口宽
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800; // 视口高
  const left = Math.max(12, Math.min(props.anchorRect.left, vw - popWidth - 12)); // 横向防溢出
  const top = vh - props.anchorRect.bottom >= 220 // 下方足够时向下展开
    ? props.anchorRect.bottom + 6 // 单元格正下方
    : Math.max(12, props.anchorRect.top - 220); // 单元格上方
  return { left: `${left}px`, top: `${top}px`, width: `${popWidth}px` }; // 返回样式
}); // popoverStyle 结束

/**
 * 在输入框按回车时优先选择唯一匹配项或新建清单并分配
 */
function handleEnter(event: KeyboardEvent): void { // 定义回车提交函数
  if (event.isComposing) return; // 避免输入法选词误提交
  const trimmed = query.value.trim(); // 清洗输入
  if (!trimmed) return; // 空值忽略
  if (canCreateNew.value) { // 创建新清单并立即绑定到该任务
    emit('create-and-select', { taskId: props.taskId, name: trimmed }); // 派发新建并分配
    emit('close'); // 关闭浮层
  } else if (filteredLists.value.length > 0) { // 命中已有清单直接选中首项
    emit('select', { taskId: props.taskId, listId: filteredLists.value[0].id }); // 派发选择
    emit('close'); // 关闭浮层
  } // 分支结束
} // 回车结束

/**
 * 点击浮层外部关闭
 */
function handleDocumentMouseDown(event: MouseEvent): void { // 定义外部点击检测
  const target = event.target as Node | null; // 点击节点
  if (popoverRef.value && target && !popoverRef.value.contains(target)) { // 落在浮层外
    emit('close'); // 关闭浮层
  } // 判断结束
} // 检测结束

/**
 * 按 Esc 键关闭
 */
function handleDocumentKeyDown(event: KeyboardEvent): void { // 定义按键关闭
  if (event.key === 'Escape') emit('close'); // Esc 关闭
} // 按键结束

onMounted(() => { // 挂载后聚焦输入框并绑定关闭监听
  inputRef.value?.focus(); // 自动聚焦搜索框
  window.setTimeout(() => { // 延迟一帧避免打开点击误关
    document.addEventListener('mousedown', handleDocumentMouseDown); // 绑定点击
    document.addEventListener('keydown', handleDocumentKeyDown); // 绑定按键
  }, 0); // 延迟结束
}); // 挂载结束

onBeforeUnmount(() => { // 卸载清理监听
  document.removeEventListener('mousedown', handleDocumentMouseDown); // 解绑点击
  document.removeEventListener('keydown', handleDocumentKeyDown); // 解绑按键
}); // 卸载结束
</script>

<template>
  <div ref="popoverRef" class="task-inline-popover task-list-popover" :style="popoverStyle" @click.stop>
    <input
      ref="inputRef"
      v-model="query"
      type="text"
      class="task-list-pop-input"
      maxlength="40"
      placeholder="搜索或新建清单"
      @keydown.enter="handleEnter"
    />

    <div class="task-list-pop-options">
      <button
        v-for="item in filteredLists"
        :key="item.id"
        type="button"
        :class="['task-list-pop-option', { 'is-selected': item.id === currentListId }]"
        @click="emit('select', { taskId, listId: item.id }); emit('close')"
      >
        <span class="task-list-dot" :style="{ backgroundColor: item.color }" />
        <span class="task-list-pop-name">{{ item.name }}</span>
        <Check v-if="item.id === currentListId" :size="15" class="task-list-pop-check" />
      </button>

      <button
        v-if="canCreateNew"
        type="button"
        class="task-list-pop-option is-create"
        @click="emit('create-and-select', { taskId, name: query.trim() }); emit('close')"
      >
        <Plus :size="14" />
        <span>新建清单「{{ query.trim() }}」</span>
      </button>
    </div>
  </div>
</template>
