<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'; // 导航组件拥有折叠动画计时器，卸载时清理。
import OverflowTooltip from '@/components/common/OverflowTooltip.vue'; // 引入超长标题溢出深色小浮窗。
import ContextMenu, { type ContextMenuEntry } from '@/components/common/ContextMenu.vue'; // 引入通用右键上下文菜单组件。
import {
  MessageCircle, // 消息模块图标（NAV-01）
  Users, // 通讯录模块图标（NAV-01）
  Folder, // 文件传输与共享模块图标（NAV-01）
  FileText, // 云文档与已打开文档图标
  CheckSquare, // 任务模块图标
  Sun, // 暗色下显示切换至浅色的图标。
  Moon, // 浅色下显示切换至暗色的图标。
  SlidersHorizontal, // 设置模块图标（NAV-01）
  PanelLeftClose, // 折叠应用栏图标
  BarChart3, // 我的任务统计图标
  X, // 悬浮关闭单条文档记录图标
  ArrowDown, // 批量关闭历史栏图标
  CirclePlus, // 头像右侧圆圈加号入口。
  Plus, // 收起后使用独立圆形按钮内的简洁加号。
  Send, // 既有群发操作图标。
  Megaphone, // 既有广播操作图标。
} from 'lucide-vue-next'; // 引入 Lucide 图标库
import type { AppModuleKey } from '@/types/document'; // 引入一级应用模块联合类型（NAV-01）
import type { LanCollabAction } from '@/types/lan'; // 加号菜单仅传递现有协作动作，不持有业务表单。

/**
 * 一级应用栏历史区展示的已打开文档条目结构
 */
export interface RailOpenedDoc { // 导出已打开文档条目接口
  id: string; // 文档唯一标识
  title: string; // 文档标题
} // 接口定义结束

const props = defineProps<{ // 声明一级应用栏接收的属性
  theme: string; // 当前主题决定底部按钮图标。
  activeModule: AppModuleKey; // 当前激活的一级模块（回收站归属云文档选中态）
  activeDocId: string; // 当前正在编辑的文档 ID（用于高亮对应历史项）
  isTaskStatsActive: boolean; // 当前是否正处于“我的任务统计”仪表盘
  compact: boolean; // 是否处于 68px 紧凑模式
  resizing?: boolean; // 普通拖动直接跟手，仅跨折叠阈值时启动吸附动画。
  openedDocs: RailOpenedDoc[]; // 所有已打开过的文档列表
  unreadMessageCount?: number; // 消息模块未读总数角标（可选）
  profileName?: string; // 本机用户展示名称（SET-01）
  profileStatus?: 'online' | 'busy' | 'invisible'; // 本机在线状态（SET-01）
}>(); // Props 结束

const emit = defineEmits<{ // 声明向上派发的导航事件
  (e: 'select-module', mod: AppModuleKey): void; // 切换一级业务模块
  (e: 'toggle-theme'): void; // 无参数，通知外层切换并保存主题。
  (e: 'toggle-compact'): void; // 切换宽栏/窄栏模式
  (e: 'open-doc', docId: string): void; // 点击历史项打开对应文档
  (e: 'close-doc', docId: string): void; // 点击悬浮关闭按钮移除单条已打开文档
  (e: 'close-all-docs'): void; // 点击分隔线右侧“↓关闭”清空全部已打开文档记录
  (e: 'open-task-stats'): void; // 快捷打开我的任务统计仪表盘
  (e: 'open-collab', action: LanCollabAction): void; // 由应用层切到消息并打开现有协作弹窗。
}>(); // Emits 结束

const TASK_STATS_HISTORY_KEY = 'lark_lite_task_stats_history_v1'; // 统计历史入口的本地显示偏好键，不涉及任务数据。
const taskStatsHistoryVisible = ref(loadTaskStatsHistoryVisible()); // 访问统计后才显示快捷历史。
const historyContextMenu = ref<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null); // 一级栏历史项右键菜单状态。
const railTransitionLoading = ref(false); // 仅用于区分阈值吸附动画和普通拖动，不改变业务导航状态。
const RAIL_TRANSITION_MS = 220; // 宽度、头像与导航文字共用的过渡时间，单位毫秒。
let railTransitionTimer: ReturnType<typeof setTimeout> | undefined; // 组件拥有的唯一动画结束计时器。

/** 无参数状态回调；折叠形态变化时开启短暂吸附动画，快速反向操作会覆盖上一计时器。 */
watch(() => props.compact, () => {
  clearTimeout(railTransitionTimer); // 反向拖动时不让旧计时器提前关闭新动画。
  railTransitionLoading.value = true; // 同一轮渲染前启用宽度和元素位置过渡。
  createMenu.value = null; // 头像锚点会移动，收起旧菜单以避免悬浮位置脱节。
  /** 无参数计时回调；吸附结束恢复普通拖动的即时响应，无返回值。 */
  railTransitionTimer = setTimeout(() => {
    railTransitionLoading.value = false; // 只结束视觉动画，保留当前折叠状态。
  }, RAIL_TRANSITION_MS); // 与侧栏样式的过渡时长保持一致。
});

/** 无参数卸载回调；释放动画计时器，不修改保存的侧栏宽度。 */
onBeforeUnmount(() => {
  clearTimeout(railTransitionTimer); // 不在已经销毁的组件上更新动画状态。
});
const createMenu = ref<{
  x: number; // 菜单左侧锚点的视口横坐标，单位逻辑像素。
  y: number; // 菜单顶部锚点的视口纵坐标，单位逻辑像素。
  trigger: HTMLElement; // 关闭菜单后返回焦点的加号按钮。
  keyboard: boolean; // 是否由键盘触发，决定首次打开时是否聚焦首项。
} | null>(null); // 当前加号菜单锚点与交互来源。
const createMenuItemList: ContextMenuEntry[] = [ // 只迁移用户指定的三个既有功能。
  {
    id: 'create-group', // 建群入口稳定编号。
    label: '创建群组', // 沿用截图中的创建群组文案。
    icon: Users, // 左侧群组线性图标。
    /** 无参数点击回调；请求现有建群弹窗，不创建默认群或自动发送。 */
    onClick: () => {
      emit('open-collab', 'create_group'); // 业务逻辑继续留在消息模块。
    },
  },
  {
    id: 'mass-send', // 群发入口编号。
    label: '群发', // 保留现有功能名称。
    icon: Send, // 群发线性图标。
    /** 无参数点击回调；请求现有独立群发弹窗，不自动发送。 */
    onClick: () => {
      emit('open-collab', 'mass_send'); // 复用原收件人选择与提交路径。
    },
  },
  {
    id: 'broadcast', // 广播入口编号。
    label: '广播', // 保留现有功能名称。
    icon: Megaphone, // 广播线性图标。
    /** 无参数点击回调；请求现有广播弹窗，不新增其他入口。 */
    onClick: () => {
      emit('open-collab', 'broadcast'); // 实际发送仍需用户确认。
    },
  },
];

/** event 为加号按钮点击；根据按钮视口位置开关菜单，并复用公共菜单的键盘、外点关闭和防溢出行为。 */
function handleToggleCreateMenu(event: MouseEvent): void {
  if (createMenu.value) { // 再次点击同一加号关闭菜单。
    createMenu.value = null; // 卸载浮层并清理公共菜单监听。
    return; // 不重新打开。
  }
  const trigger = event.currentTarget as HTMLElement; // 当前原生加号按钮，用于定位及返回焦点。
  const rect = trigger.getBoundingClientRect(); // 在紧凑模式和宽栏模式下均按真实按钮定位。
  createMenu.value = {
    x: rect.right + 4, // 菜单紧靠小号加号右侧展开。
    y: rect.top + 3, // 与参考菜单略向下对齐。
    trigger, // 保留来源按钮，支持 Escape 后回焦。
    keyboard: event.detail === 0, // 键盘触发的 click 没有鼠标点击计数。
  }; // 保留原公共菜单的屏幕防溢出定位。
}

/** 读取统计历史入口偏好；浏览器存储不可用时沿用默认显示行为。 */
function loadTaskStatsHistoryVisible(): boolean {
  try {
    return localStorage.getItem(TASK_STATS_HISTORY_KEY) === 'visible'; // 仅在访问过统计页后显示快捷记录。
  } catch {
    return true; // 存储受限时仍允许使用导航入口。
  }
}

/**
 * 更新统计历史入口显示状态并记住选择，不修改当前页面和任务数据。
 * @param visible 是否显示统计历史入口。
 */
function setTaskStatsHistoryVisible(visible: boolean): void {
  taskStatsHistoryVisible.value = visible; // 立即更新显示状态。
  try {
    localStorage.setItem(TASK_STATS_HISTORY_KEY, visible ? 'visible' : 'hidden'); // 刷新页面后保留关闭选择。
  } catch {
    // 偏好保存失败时保留本次会话状态，不阻断导航或关闭操作。
  }
}

/** 关闭统计历史入口，仍可从任务模块的仪表盘重新访问。 */
function handleCloseTaskStats(): void {
  setTaskStatsHistoryVisible(false); // 只隐藏快捷入口，保留全部任务数据。
}

/** 批量关闭文档和统计历史入口，由父组件处理文档历史列表。 */
function handleCloseAllHistory(): void {
  handleCloseTaskStats(); // 先关闭本组件拥有的统计入口。
  emit('close-all-docs'); // 通知工作区清理文档记录，不删除文档。
}

/**
 * 在一级栏最近打开文档项上右键时弹出上下文菜单，支持关闭当前记录或关闭全部记录（NAV-04）。
 * @param doc 当前右键的已打开文档摘要。
 * @param event 原生右键鼠标事件。
 */
function handleOpenDocContextMenu(doc: RailOpenedDoc, event: MouseEvent): void {
  event.preventDefault(); // 阻止浏览器默认右键菜单。
  historyContextMenu.value = { // 设置浮层坐标与菜单项。
    x: event.clientX, // 水平对齐鼠标位置。
    y: event.clientY, // 垂直对齐鼠标位置。
    items: [ // 构造关闭单项与批量关闭操作。
      { // 单项关闭记录。
        id: 'close-single', // 菜单项标识。
        label: '关闭此记录', // 菜单文案。
        icon: X, // 关闭图标。
        onClick: () => { // 触发单项关闭。
          emit('close-doc', doc.id); // 通知工作区移除该快捷记录。
        },
      },
      { // 批量清空全部历史记录。
        id: 'close-all', // 菜单项标识。
        label: '关闭全部记录', // 菜单文案。
        icon: ArrowDown, // 清空图标。
        onClick: () => { // 触发批量关闭。
          handleCloseAllHistory(); // 清空全部快捷记录而不删除原文档。
        },
      },
    ],
  };
}

/** 关闭一级栏历史项右键菜单。 */
function handleCloseContextMenu(): void {
  historyContextMenu.value = null; // 清空菜单状态以卸载浮层。
}

// 重新进入个人仪表盘时恢复历史项；关闭入口不改变激活状态，因此不会立即重新显示。
watch(() => props.isTaskStatsActive, (active) => {
  if (active) {
    setTaskStatsHistoryVisible(true); // 新的统计访问重新加入历史区。
  }
});
</script>

<template>
  <nav
    :class="['lark-app-rail', { 'is-compact': compact, 'is-resizing': resizing, 'is-transitioning': railTransitionLoading }]"
    :style="{ '--rail-transition-duration': `${RAIL_TRANSITION_MS}ms` }"
    aria-label="应用导航"
  >
    <div v-if="profileName" class="rail-profile-header">
      <button
        type="button"
        class="rail-profile-chip"
        :title="`${profileName}（点击进入个人设置）`"
        @click="emit('select-module', 'settings')"
      >
        <span class="rail-profile-avatar">
          {{ profileName.slice(0, 1) }}
          <span :class="['rail-status-dot', `is-${profileStatus || 'online'}`]" />
        </span>
      </button>
      <!-- 与截图一致：只保留头像及其右侧的圆圈加号，不展示用户名字。 -->
      <button
        type="button"
        class="rail-create-btn"
        aria-label="新建与发送"
        aria-haspopup="menu"
        :aria-expanded="Boolean(createMenu)"
        @click="handleToggleCreateMenu"
      >
        <component :is="compact ? Plus : CirclePlus" :size="18" />
      </button>
    </div>

    <div class="rail-module-list">
      <button
        type="button"
        :class="['rail-btn', { 'is-active': activeModule === 'messages' }]"
        :aria-pressed="activeModule === 'messages'"
        title="消息"
        @click="emit('select-module', 'messages')"
      >
        <span class="rail-icon-wrap">
          <MessageCircle :size="19" class="rail-icon" />
          <span v-if="(unreadMessageCount ?? 0) > 0" class="rail-badge">
            {{ (unreadMessageCount ?? 0) > 99 ? '99+' : unreadMessageCount }}
          </span>
        </span>
        <span class="rail-label">消息</span>
      </button>

      <button
        type="button"
        :class="['rail-btn', { 'is-active': activeModule === 'contacts' }]"
        :aria-pressed="activeModule === 'contacts'"
        title="通讯录"
        @click="emit('select-module', 'contacts')"
      >
        <Users :size="19" class="rail-icon" />
        <span class="rail-label">通讯录</span>
      </button>

      <button
        type="button"
        :class="['rail-btn', { 'is-active': activeModule === 'files' }]"
        :aria-pressed="activeModule === 'files'"
        title="文件"
        @click="emit('select-module', 'files')"
      >
        <Folder :size="19" class="rail-icon" />
        <span class="rail-label">文件</span>
      </button>

      <button
        type="button"
        :class="['rail-btn', { 'is-active': activeModule === 'docs' }]"
        :aria-pressed="activeModule === 'docs'"
        title="云文档"
        @click="emit('select-module', 'docs')"
      >
        <FileText :size="19" class="rail-icon" />
        <span class="rail-label">云文档</span>
      </button>

      <button
        type="button"
        :class="['rail-btn', { 'is-active': activeModule === 'tasks' }]"
        :aria-pressed="activeModule === 'tasks' && !isTaskStatsActive"
        title="任务"
        @click="emit('select-module', 'tasks')"
      >
        <CheckSquare :size="19" class="rail-icon" />
        <span class="rail-label">任务</span>
      </button>


    </div>

    <!-- 历史操作栏上提至模块入口下方，附带分隔线与批量关闭入口 -->
    <div v-if="openedDocs.length || taskStatsHistoryVisible" class="rail-history-section">
      <div class="rail-divider-row">
        <span class="rail-divider-line" />
        <button
          v-if="!compact && (openedDocs.length > 0 || taskStatsHistoryVisible)"
          type="button"
          class="rail-clear-all-btn"
          title="关闭所有历史记录"
          @click="handleCloseAllHistory"
        >
          <ArrowDown :size="12" />
          <span>关闭</span>
        </button>
      </div>

      <div class="rail-history-list">
        <div
          v-for="doc in openedDocs"
          :key="doc.id"
          :class="['rail-history-item', { 'is-current': activeModule === 'docs' && activeDocId === doc.id }]"
          @contextmenu="handleOpenDocContextMenu(doc, $event)"
        >
          <button
            type="button"
            class="rail-btn rail-history-btn"
            @click="emit('open-doc', doc.id)"
          >
            <FileText :size="18" class="rail-icon rail-icon-blue" />
            <OverflowTooltip
              v-if="!compact"
              class="rail-wide-text rail-ellipsis"
              :text="doc.title || '无标题文档'"
              placement="right"
              anchor-selector=".rail-history-item"
            />
            <OverflowTooltip
              v-else
              class="rail-label rail-ellipsis"
              :text="doc.title || '无标题文档'"
              placement="right"
              anchor-selector=".rail-history-item"
              :always-show="(doc.title || '文档').length > 3"
            >
              {{ (doc.title || '文档').slice(0, 3) }}
            </OverflowTooltip>
          </button>

          <button
            type="button"
            class="rail-item-close-btn"
            :title="`关闭「${doc.title || '无标题文档'}」`"
            aria-label="关闭此文档记录"
            @click.stop="emit('close-doc', doc.id)"
          >
            <X :size="13" />
          </button>
        </div>

        <!-- 统计入口复用历史行结构，提供独立关闭按钮，避免嵌套按钮影响键盘操作。 -->
        <div v-if="taskStatsHistoryVisible" class="rail-history-item">
          <button
            type="button"
            :class="['rail-btn rail-history-btn rail-stats-btn', { 'is-active': isTaskStatsActive }]"
            title="我的任务统计"
            @click="emit('open-task-stats')"
          >
            <BarChart3 :size="18" class="rail-icon rail-icon-purple" />
            <span class="rail-label">{{ compact ? '统计' : '我的任务统计' }}</span>
          </button>
          <!-- 关闭只移除导航历史；阻止冒泡，避免意外触发上层点击操作。 -->
          <button
            type="button"
            class="rail-item-close-btn"
            title="关闭「我的任务统计」"
            aria-label="关闭我的任务统计记录"
            @click.stop="handleCloseTaskStats"
          >
            <X :size="13" />
          </button>
        </div>
      </div>
    </div>

    <div class="rail-bottom-fold">
      <!-- 将全局操作固定在导航底部，收窄后保留图标。 -->
      <button type="button" class="rail-btn" title="切换主题" @click="emit('toggle-theme')">
        <Sun v-if="theme === 'dark'" :size="17" />
        <Moon v-else :size="17" />
        <span class="rail-label">主题</span>
      </button>
      <button
        type="button"
        :class="['rail-btn', { 'is-active': activeModule === 'settings' }]"
        :aria-pressed="activeModule === 'settings'"
        title="设置"
        @click="emit('select-module', 'settings')"
      >
        <SlidersHorizontal :size="19" class="rail-icon" />
        <span class="rail-label">设置</span>
      </button>
      <button
        type="button"
        class="rail-btn rail-fold-btn"
        :aria-expanded="!compact"
        :aria-label="compact ? '展开应用栏' : '收起应用栏'"
        :title="compact ? '展开应用栏' : '收起应用栏'"
        @click="emit('toggle-compact')"
      >
        <PanelLeftClose :size="16" :class="['rail-icon', { 'is-rotated': compact }]" />
        <span class="rail-label">{{ compact ? '展开' : '折叠' }}</span>
      </button>
    </div>

    <ContextMenu
      v-if="createMenu"
      :x="createMenu.x"
      :y="createMenu.y"
      :items="createMenuItemList"
      :return-focus="createMenu.trigger"
      :toggle-trigger="true"
      :focus-on-open="createMenu.keyboard"
      variant="rail"
      @close="createMenu = null"
    />
    <ContextMenu
      v-if="historyContextMenu"
      :x="historyContextMenu.x"
      :y="historyContextMenu.y"
      :items="historyContextMenu.items"
      @close="handleCloseContextMenu"
    />
  </nav>
</template>
