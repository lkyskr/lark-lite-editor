<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'; // 引入 Vue 组合式 API
import {
  FileText, // 文档图标
  Folder, // 文件夹图标
  MoreHorizontal, // 更多操作图标
  RotateCcw, // 恢复图标
  Trash2, // 彻底删除与空状态图标
  PanelLeft, // 侧边栏展开图标
  Sun, // 浅色模式图标
  Moon, // 暗黑模式图标
  Check, // 复选框勾选图标
  Minus, // 复选框半选图标
} from 'lucide-vue-next'; // 引入 Lucide 图标库
import type { DocItem } from '../types/document'; // 引入文档/文件夹节点类型

/**
 * 回收站顶层条目展示结构
 */
export interface TrashTopEntry { // 导出回收站顶层条目接口
  item: DocItem; // 顶层被删节点对象
  childCount: number; // 包含的已删子孙节点数量
  originalParentExists: boolean; // 原父目录是否仍在正常目录树中
} // 接口定义结束

const RETENTION_DAYS = 30; // 回收站默认保留天数展示常量（30 天）

const props = defineProps<{ // 声明回收站页面组件属性
  entries: TrashTopEntry[]; // 回收站顶层条目列表
  activeFolders: DocItem[]; // 当前正常存在的文件夹列表（原父目录缺失时供选择恢复位置）
  busy: boolean; // 是否正在执行加载、恢复或彻底删除操作
  feedback: string | null; // 操作结果提示文案
  sidebarOpen: boolean; // 左侧目录栏当前是否展开
  theme: 'light' | 'dark'; // 当前主题模式
}>(); // Props 定义结束

const emit = defineEmits<{ // 声明向父组件 App 派发的事件
  (e: 'toggle-sidebar'): void; // 切换侧边栏展开/收起
  (e: 'toggle-theme'): void; // 切换浅色/暗黑主题
  (e: 'restore-items', payload: { entries: TrashTopEntry[]; targetParentId?: string | null }): void; // 恢复单个或多个条目
  (e: 'purge-items', items: DocItem[]): void; // 彻底删除单个或多个条目
  (e: 'clear-feedback'): void; // 关闭操作提示横幅
}>(); // Emits 定义结束

const selectedIds = ref<Set<string>>(new Set()); // 当前勾选的回收站条目 ID 集合
const openMenuId = ref<string | null>(null); // 当前展开“...”下拉菜单的条目 ID
const menuPosition = ref<{ top: number; right: number }>({ top: 0, right: 24 }); // 悬浮操作菜单的屏幕定位坐标
const pendingRestoreEntries = ref<TrashTopEntry[] | null>(null); // 原父目录缺失时暂存待选目标位置的恢复条目
const chosenRestoreParentId = ref<string>(''); // 恢复位置弹窗中用户选中的目标目录 ID（空串表示根目录）

const hasSelection = computed<boolean>(() => selectedIds.value.size > 0); // 是否存在至少一条选中项
const isAllSelected = computed<boolean>(() => ( // 是否已全选全部条目
  props.entries.length > 0 && props.entries.every((e) => selectedIds.value.has(e.item.id)) // 所有条目均在集合中
)); // 全选状态计算结束
const isIndeterminate = computed<boolean>(() => ( // 是否处于部分选中的半选状态
  selectedIds.value.size > 0 && !isAllSelected.value // 选中数大于 0 且未全选
)); // 半选状态计算结束

const selectedEntries = computed<TrashTopEntry[]>(() => ( // 计算当前选中的完整条目数组
  props.entries.filter((e) => selectedIds.value.has(e.item.id)) // 按选中 ID 过滤
)); // 选中条目计算结束

watch( // 当回收站条目列表变化时，自动剔除已不存在的过期选中 ID
  () => props.entries, // 监听条目列表变化
  (nextEntries) => { // 列表更新回调
    const validIds = new Set(nextEntries.map((e) => e.item.id)); // 构建有效 ID 集合
    const nextSelected = new Set<string>(); // 新建过滤后的选中集合
    for (const id of selectedIds.value) { // 遍历旧选中集合
      if (validIds.has(id)) nextSelected.add(id); // 仅保留仍存在的 ID
    } // 遍历结束
    if (nextSelected.size !== selectedIds.value.size) { // 存在失效项时更新集合
      selectedIds.value = nextSelected; // 回写选中集合
    } // 更新判断结束
    if (openMenuId.value && !validIds.has(openMenuId.value)) { // 若菜单对应条目已移除则关闭菜单
      openMenuId.value = null; // 关闭菜单
    } // 菜单清理结束
  }, // 回调结束
); // watch 结束

/**
 * 计算单个条目在回收站中的剩余保留天数文案（默认 30 天）
 */
function formatRemainingDays(deletedAt?: number | null): string { // 定义剩余天数格式化函数
  if (!deletedAt) return `${RETENTION_DAYS} 天`; // 无删除时间时兜底显示 30 天
  const elapsedMs = Math.max(0, Date.now() - deletedAt); // 计算已过去毫秒数
  const elapsedDays = Math.floor(elapsedMs / (24 * 60 * 60 * 1000)); // 换算为已过去天数
  const remaining = Math.max(1, RETENTION_DAYS - elapsedDays); // 计算剩余天数（至少显示 1 天）
  return `${remaining} 天`; // 返回格式化结果
} // 剩余天数格式化结束

/**
 * 将删除时间戳格式化为易读的本地日期时间
 */
function formatDeletedTime(deletedAt?: number | null): string { // 定义删除时间格式化函数
  if (!deletedAt) return '-'; // 缺失时返回短横线
  return new Date(deletedAt).toLocaleString('zh-CN', { // 按中文习惯格式化
    year: 'numeric', // 年份
    month: '2-digit', // 两位月份
    day: '2-digit', // 两位日期
    hour: '2-digit', // 两位小时
    minute: '2-digit', // 两位分钟
    hour12: false, // 24 小时制
  }); // 格式化结束
} // 删除时间格式化结束

/**
 * 切换单行的复选框选中状态
 */
function toggleSelectRow(id: string): void { // 定义单行选中切换函数
  const next = new Set(selectedIds.value); // 拷贝集合以触发响应式更新
  if (next.has(id)) next.delete(id); // 已选则取消
  else next.add(id); // 未选则加入
  selectedIds.value = next; // 更新选中集合
} // 单行选中结束

/**
 * 切换全选或取消全选所有回收站条目
 */
function toggleSelectAll(): void { // 定义全选切换函数
  if (isAllSelected.value) { // 已全选则清空
    selectedIds.value = new Set(); // 清空选中集合
  } else { // 未全选则选中全部条目
    selectedIds.value = new Set(props.entries.map((e) => e.item.id)); // 填充全部 ID
  } // 判断结束
} // 全选切换结束

/**
 * 点击某行右侧“...”按钮打开或关闭操作下拉菜单
 */
function handleToggleRowMenu(event: MouseEvent, id: string): void { // 定义行菜单开关函数
  event.stopPropagation(); // 阻止冒泡触发全局关闭监听
  if (openMenuId.value === id) { // 点击同一行则收起
    openMenuId.value = null; // 清空菜单 ID
    return; // 结束
  } // 判重结束
  const triggerEl = event.currentTarget as HTMLElement | null; // 获取触发按钮 DOM
  if (triggerEl) { // 根据按钮位置计算浮层坐标
    const rect = triggerEl.getBoundingClientRect(); // 读取按钮视口矩形
    const estimatedMenuHeight = 96; // 预估两项菜单总高度
    const openUpward = rect.bottom + estimatedMenuHeight + 12 > window.innerHeight; // 判断底部空间是否不足
    menuPosition.value = { // 设置菜单位置
      top: openUpward ? Math.max(12, rect.top - estimatedMenuHeight - 4) : rect.bottom + 6, // 贴近按钮上方或下方
      right: Math.max(12, window.innerWidth - rect.right), // 与按钮右边缘对齐
    }; // 坐标赋值结束
  } // 位置计算结束
  openMenuId.value = id; // 记录当前展开菜单的行 ID
} // 行菜单开关结束

/**
 * 发起恢复流程：若所有目标原父目录均存在则直接恢复，否则弹出目标目录选择窗
 */
function triggerRestore(entries: TrashTopEntry[]): void { // 定义恢复入口函数
  openMenuId.value = null; // 先关闭行内菜单
  if (entries.length === 0 || props.busy) return; // 空列表或忙碌态退出
  const hasMissingParent = entries.some((e) => !e.originalParentExists); // 检查是否存在原父目录缺失项
  if (hasMissingParent) { // 原父目录缺失时引导用户选择恢复目标位置
    pendingRestoreEntries.value = entries; // 暂存待恢复条目
    chosenRestoreParentId.value = ''; // 默认选中根目录
    return; // 等待弹窗确认
  } // 缺失判断结束
  emit('restore-items', { entries }); // 原父目录均存在，直接恢复至原位置
} // 恢复入口结束

/**
 * 确认恢复位置弹窗并提交恢复事件
 */
function confirmRestoreTarget(): void { // 定义确认恢复目标函数
  const entries = pendingRestoreEntries.value; // 读取暂存条目
  if (!entries) return; // 无暂存退出
  const targetParentId = chosenRestoreParentId.value || null; // 空串转为根目录 null
  pendingRestoreEntries.value = null; // 关闭选择弹窗
  emit('restore-items', { entries, targetParentId }); // 派发带目标目录的恢复事件
} // 确认恢复目标结束

/**
 * 发起彻底删除流程（交由父组件查询影响范围并二次确认）
 */
function triggerPurge(entries: TrashTopEntry[]): void { // 定义彻底删除入口函数
  openMenuId.value = null; // 关闭行内菜单
  if (entries.length === 0 || props.busy) return; // 空列表或忙碌态退出
  emit('purge-items', entries.map((e) => e.item)); // 派发彻底删除事件
} // 彻底删除入口结束

/**
 * 点击页面空白处或按下 Escape 键关闭行操作菜单
 */
function handleWindowClick(): void { // 定义全局点击关闭菜单函数
  if (openMenuId.value !== null) openMenuId.value = null; // 收起已打开的菜单
} // 全局点击处理结束

/**
 * 监听 Escape 键关闭菜单或弹窗
 */
function handleWindowKeydown(event: KeyboardEvent): void { // 定义全局按键监听函数
  if (event.key === 'Escape') { // 按下 Esc 键
    openMenuId.value = null; // 关闭行操作菜单
    pendingRestoreEntries.value = null; // 关闭恢复目标选择窗
  } // 按键判断结束
} // 全局按键监听结束

const openMenuEntry = computed<TrashTopEntry | null>(() => ( // 查找当前打开菜单对应的完整条目
  openMenuId.value ? (props.entries.find((e) => e.item.id === openMenuId.value) ?? null) : null // 匹配条目或空
)); // 菜单条目计算结束

onMounted(() => { // 挂载时注册全局关闭监听
  window.addEventListener('click', handleWindowClick); // 绑定点击关闭
  window.addEventListener('keydown', handleWindowKeydown); // 绑定 Esc 关闭
}); // 挂载钩子结束

onBeforeUnmount(() => { // 卸载时移除全局监听
  window.removeEventListener('click', handleWindowClick); // 解绑点击
  window.removeEventListener('keydown', handleWindowKeydown); // 解绑按键
}); // 卸载钩子结束
</script>

<template>
  <div class="trash-page">
    <header class="trash-page-header">
      <div class="trash-header-left">
        <button
          v-if="!sidebarOpen"
          type="button"
          class="topbar-icon-btn"
          title="展开侧边栏"
          @click="emit('toggle-sidebar')"
        >
          <PanelLeft :size="16" />
        </button>
        <h1 class="trash-page-title">回收站</h1>
      </div>

      <div class="trash-header-right">
        <button
          type="button"
          class="topbar-icon-btn"
          :title="theme === 'light' ? '切换到暗黑模式' : '切换到浅色模式'"
          @click="emit('toggle-theme')"
        >
          <Moon v-if="theme === 'light'" :size="16" />
          <Sun v-else :size="16" />
        </button>
      </div>
    </header>

    <div v-if="feedback" class="trash-feedback-bar">
      <span>{{ feedback }}</span>
      <button type="button" class="trash-feedback-close" @click="emit('clear-feedback')">关闭</button>
    </div>

    <div class="trash-page-body">
      <div v-if="busy && entries.length === 0" class="trash-empty-state">
        <span>正在加载回收站...</span>
      </div>

      <div v-else-if="entries.length === 0" class="trash-empty-state">
        <Trash2 :size="40" class="trash-empty-icon" />
        <div class="trash-empty-title">回收站为空</div>
        <div class="trash-empty-desc">删除的文档和文件夹会暂存于此，可随时恢复或彻底删除</div>
      </div>

      <div v-else class="trash-table">
        <div :class="['trash-table-header', { 'has-selection': hasSelection }]">
          <div class="trash-col-check">
            <button
              type="button"
              :class="['trash-checkbox', { 'is-checked': isAllSelected || isIndeterminate, 'is-visible': hasSelection }]"
              :aria-label="isAllSelected ? '取消全选' : '全选'"
              @click="toggleSelectAll"
            >
              <Check v-if="isAllSelected" :size="12" :stroke-width="3" />
              <Minus v-else-if="isIndeterminate" :size="12" :stroke-width="3" />
            </button>
          </div>
          <div class="trash-col-name">名称</div>
          <div class="trash-col-time">删除时间</div>
          <div class="trash-col-remain">剩余时间</div>
          <div class="trash-col-action"></div>
        </div>

        <div class="trash-table-rows">
          <div
            v-for="entry in entries"
            :key="entry.item.id"
            :class="[
              'trash-row',
              {
                'is-selected': selectedIds.has(entry.item.id),
                'is-menu-open': openMenuId === entry.item.id,
                'has-selection': hasSelection,
              },
            ]"
          >
            <div class="trash-col-check">
              <button
                type="button"
                :class="['trash-checkbox', { 'is-checked': selectedIds.has(entry.item.id) }]"
                :aria-label="`选择 ${entry.item.title || '未命名文档'}`"
                @click.stop="toggleSelectRow(entry.item.id)"
              >
                <Check v-if="selectedIds.has(entry.item.id)" :size="12" :stroke-width="3" />
              </button>
            </div>

            <div class="trash-col-name" @click="toggleSelectRow(entry.item.id)">
              <span :class="['trash-item-badge', entry.item.isFolder ? 'is-folder' : 'is-doc']">
                <Folder v-if="entry.item.isFolder" :size="14" />
                <FileText v-else :size="14" />
              </span>
              <span class="trash-item-title">{{ entry.item.title || '未命名文档' }}</span>
              <span v-if="entry.childCount > 0" class="trash-item-tag">含 {{ entry.childCount }} 个子项</span>
            </div>

            <div class="trash-col-time">{{ formatDeletedTime(entry.item.deletedAt) }}</div>
            <div class="trash-col-remain">{{ formatRemainingDays(entry.item.deletedAt) }}</div>

            <div class="trash-col-action">
              <button
                type="button"
                class="trash-more-btn"
                title="更多操作"
                :disabled="busy"
                @click="handleToggleRowMenu($event, entry.item.id)"
              >
                <MoreHorizontal :size="16" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div v-if="hasSelection" class="trash-bottom-bar">
      <button
        type="button"
        :class="['trash-checkbox', { 'is-checked': isAllSelected || isIndeterminate }]"
        :aria-label="isAllSelected ? '取消全选' : '全选'"
        @click="toggleSelectAll"
      >
        <Check v-if="isAllSelected" :size="12" :stroke-width="3" />
        <Minus v-else-if="isIndeterminate" :size="12" :stroke-width="3" />
      </button>

      <button
        type="button"
        class="trash-batch-btn is-restore"
        :disabled="busy"
        @click="triggerRestore(selectedEntries)"
      >
        恢复
      </button>

      <button
        type="button"
        class="trash-batch-btn is-purge"
        :disabled="busy"
        @click="triggerPurge(selectedEntries)"
      >
        彻底删除
      </button>

      <span class="trash-batch-count">已选 {{ selectedIds.size }} 项</span>
    </div>

    <Teleport to="body">
      <div
        v-if="openMenuEntry"
        class="trash-action-menu"
        :style="{ top: `${menuPosition.top}px`, right: `${menuPosition.right}px` }"
        @click.stop
      >
        <button
          type="button"
          class="trash-action-menu-item"
          :disabled="busy"
          @click="triggerRestore([openMenuEntry])"
        >
          <RotateCcw :size="15" />
          <span>恢复</span>
        </button>
        <button
          type="button"
          class="trash-action-menu-item is-danger"
          :disabled="busy"
          @click="triggerPurge([openMenuEntry])"
        >
          <Trash2 :size="15" />
          <span>彻底删除</span>
        </button>
      </div>
    </Teleport>

    <div
      v-if="pendingRestoreEntries"
      class="lark-modal-backdrop"
      @click.self="pendingRestoreEntries = null"
    >
      <div class="lark-modal-card" style="max-width: 440px" role="dialog" aria-modal="true" aria-label="选择恢复位置">
        <div class="lark-modal-header">
          <h3>选择恢复位置</h3>
          <button type="button" class="topbar-action-btn" @click="pendingRestoreEntries = null">取消</button>
        </div>
        <p class="lark-modal-desc">
          部分待恢复项的原父目录已不存在或仍在回收站中，请选择要恢复到的目标目录：
        </p>
        <select v-model="chosenRestoreParentId" class="trash-restore-select">
          <option value="">根目录</option>
          <option v-for="folder in activeFolders" :key="folder.id" :value="folder.id">
            📁 {{ folder.title }}
          </option>
        </select>
        <div class="draft-candidate-actions" style="margin-top: 16px">
          <button type="button" class="topbar-action-btn" @click="pendingRestoreEntries = null">取消</button>
          <button type="button" class="topbar-action-btn is-primary" :disabled="busy" @click="confirmRestoreTarget">
            确认恢复
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
