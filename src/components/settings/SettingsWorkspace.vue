<script setup lang="ts">
// 使用应用层统一的拖动与宽度保存逻辑。
import SidebarResize from '@/components/layout/SidebarResize.vue';
/** 局域网工作台统一设置中心（覆盖 SET-01 个人资料、SET-02 网络设备、SET-03 文件传输、SET-04 通知快捷键、SET-05 隐私存储、SET-06 数值边界）。 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'; // 表单自动保存及离页清理使用组件生命周期。
import {
  FolderDown, // 文件传输分类图标。
  RefreshCw, // 刷新诊断图标。
} from 'lucide-vue-next'; // 引入 Lucide 图标库。
import { chooseLocalFolderApi } from '@/api/lanApi'; // 通过本地接口选择网页版保存目录。
import ActionButton from '@/components/common/ActionButton.vue'; // 引入统一公共按钮组件。
import type {
  LanDevice, // 设备在线状态类型。
  LanDiagnosticsResInfo,
  LanNetworkInterface,
  LanSameNamePolicy,
  LanSelfStatus,
  LanSettings,
  UpdateLanSettingsReqParams,
} from '@/types/lan'; // 引入共享局域网设置类型。

/** 设置中心左侧分类页签标识。 */
type SettingsTabKey = 'profile' | 'network' | 'transfer' | 'notification' | 'privacy'; // 五大设置分类。

/** 设置表单聚合模型（与 LanSettings 可编辑字段对应）。 */
interface SettingsFormData {
  displayName: string; // 个人显示姓名。
  department: string; // 所属部门。
  status: LanSelfStatus; // 本机在线状态。
  autoReplyText: string; // 离开自动回复文案。
  selectedInterface: string; // 选中网卡名称。
  autoDiscover: boolean; // 自动发现开关。
  scanIntervalSec: number; // 扫描刷新间隔（秒）。
  customSubnets: string; // 自定义跨网段。
  saveDir: string; // 默认保存目录。
  sameNamePolicy: LanSameNamePolicy; // 同名文件策略。
  speedLimitMbps: number; // 传输限速（MB/s）。
  autoAcceptStarred: boolean; // 星标自动接收。
  enableDesktopNotification: boolean; // 桌面通知开关。
  enableSound: boolean; // 提示音开关。
  closeToTray: boolean; // 关闭到托盘开关。
  launchAtLogin: boolean; // 开机自启配置。
  notifyOnlineChange: boolean; // 上下线提醒开关。
  doNotDisturb: boolean; // 全局免打扰开关。
  screenshotShortcut: string; // 截图快捷键。
  hideNotificationPreview: boolean; // 隐藏通知正文。
  allowWindowNudge: boolean; // 允许窗口震动。
  starredOnlyTransfer: boolean; // 仅星标可发起传输。
  historyRetentionDays: number; // 历史保留天数。
}

/** 初始表单模板，供尚未加载或重置表单时深拷贝使用。 */
const _initSettingsFormData: SettingsFormData = {
  displayName: '', // 默认空姓名待加载填充。
  department: '研发部', // 默认部门。
  status: 'online', // 默认在线。
  autoReplyText: '', // 默认无自动回复。
  selectedInterface: '', // 默认自动选网卡。
  autoDiscover: true, // 默认开启发现。
  scanIntervalSec: 15, // 默认 15 秒。
  customSubnets: '', // 默认无自定义网段。
  saveDir: '', // 默认接收目录。
  sameNamePolicy: 'rename', // 默认自动重命名。
  speedLimitMbps: 0, // 默认不限速。
  autoAcceptStarred: false, // 默认手动确认。
  enableDesktopNotification: true, // 默认开启通知。
  enableSound: true, // 默认开启提示音。
  closeToTray: true, // 默认关闭到托盘。
  launchAtLogin: false, // 默认不自启。
  notifyOnlineChange: false, // 默认不提醒上下线。
  doNotDisturb: false, // 默认关闭免打扰。
  screenshotShortcut: 'Ctrl+Shift+A', // 默认截图快捷键。
  hideNotificationPreview: false, // 默认展示正文。
  allowWindowNudge: true, // 默认允许震动。
  starredOnlyTransfer: false, // 默认允许所有设备发起传输。
  historyRetentionDays: 0, // 默认永久保留。
};

/** 接收工作区注入的只读设置与诊断数据。 */
const props = defineProps<{
  settings: LanSettings | null; // 当前持久化配置。
  interfaceList: LanNetworkInterface[]; // 本机实时网卡列表。
  diagnostics: LanDiagnosticsResInfo | null; // 网络诊断摘要。
  saving: boolean; // 保存提交加载态。
  devices: LanDevice[]; // 真实设备列表，底部统计在线数量。
  scanning: boolean; // 正在扫描时禁止重复点击。
  onSave: (patch: UpdateLanSettingsReqParams) => Promise<boolean>; // 返回持久化是否成功，供自动保存状态及重试使用。
}>();

/** 向父级工作区派发保存、诊断刷新与主题切换事件。 */
const emit = defineEmits<{
  (event: 'refresh-diagnostics'): void; // 刷新网络诊断信息。
  (event: 'scan'): void; // 无参请求父级刷新真实设备列表。
  (event: 'open-backup'): void; // 快捷打开本地 SQLite 备份与恢复弹窗。
}>();

// 当前选中的设置分类页签。
const activeTab = ref<SettingsTabKey>('profile'); // 默认进入个人资料设置。

// 聚合的设置表单响应式状态。
const settingsFormData = ref<SettingsFormData>(structuredClone(_initSettingsFormData)); // 使用深拷贝避免引用污染。

// 是否展开网络诊断面板。
const diagnosticsVisible = ref(false); // 点击“网络诊断”按钮展开。

// 本地实时表单校验错误提示（用于拦截空姓名与负数边界 SET-01 / SET-06）。
const formErrorText = ref(''); // 空串表示无错误。

const AUTO_SAVE_DELAY_MS = 600; // 文本输入停止六百毫秒后合并提交，避免逐字写库与重启网络。
const autoSaveText = ref('修改后自动保存'); // 所有设置页共用的非阻塞持久化状态。
let autoSaveTimer: ReturnType<typeof setTimeout> | undefined; // 当前组件拥有的唯一输入防抖定时器。
let saveRequested = false; // 记录当前请求期间是否又发生了用户编辑。
let autoSaveLoading = false; // 当前组件自身的串行保存锁，不阻止用户继续修改。
let submittedFormData: SettingsFormData | null = null; // 当前请求的表单快照，用于区分回显规范化与用户新输入。
let persistedSettings: LanSettings | null = null; // 已确认的持久化基线，组件卸载后仍可完成最后一次串行提交。
let settingsDisposed = false; // 原生目录选择等迟到结果不能重新启动已卸载表单。

// onlineCount 为当前非离线设备数，随扫描结果变化自动重算。
// 计算在线数，无参，返回设备总数，不改变原始列表。
const onlineCount = computed(() => {
  // device 为单台设备，返回其是否在线或忙碌。
  return props.devices.filter((device) => device.status !== 'offline').length; // 仅统计可见的在线设备。
});

/** 选择接收目录，无参，无返回值。取消保留旧值，系统错误显示在表单中。 */
async function chooseSaveFolder(): Promise<void> {
  try { // 等待用户完成原生目录选择。
    const folder = await chooseLocalFolderApi(); // 桌面与本地网页版共用目录选择入口。
    if (folder && !settingsDisposed) { // 取消或离页后的迟到结果不修改设置。
      settingsFormData.value.saveDir = folder; // 采用系统选择的实际保存路径。
      formErrorText.value = ''; // 清理之前的选择错误。
      saveRequested = true; // 原生按钮不触发 input/change，显式登记这次修改。
      void handleSubmitSettings(); // 目录选择完成后立即自动保存。
    }
  } catch (error) { // error 为系统选择器或本地服务返回的错误。
    formErrorText.value = error instanceof Error ? error.message : '无法选择文件夹'; // 明确展示失败原因。
  }
}

// 根据持久化配置构建可编辑表单副本。
function syncFormFromSettings(source: LanSettings | null): void {
  if (!source) { // 尚未加载时重置为默认模板。
    settingsFormData.value = structuredClone(_initSettingsFormData); // 深拷贝初值。
    return; // 结束。
  }
  settingsFormData.value = structuredClone({ // 从已保存配置深拷贝表单值。
    displayName: source.displayName,
    department: source.department,
    status: source.status,
    autoReplyText: source.autoReplyText,
    selectedInterface: source.selectedInterface,
    autoDiscover: source.autoDiscover,
    scanIntervalSec: source.scanIntervalSec,
    customSubnets: source.customSubnets,
    saveDir: source.saveDir,
    sameNamePolicy: source.sameNamePolicy,
    speedLimitMbps: source.speedLimitMbps,
    autoAcceptStarred: source.autoAcceptStarred,
    enableDesktopNotification: source.enableDesktopNotification,
    enableSound: source.enableSound,
    closeToTray: source.closeToTray,
    launchAtLogin: source.launchAtLogin,
    notifyOnlineChange: source.notifyOnlineChange,
    doNotDisturb: source.doNotDisturb,
    screenshotShortcut: source.screenshotShortcut,
    hideNotificationPreview: source.hideNotificationPreview,
    allowWindowNudge: source.allowWindowNudge,
    starredOnlyTransfer: source.starredOnlyTransfer,
    historyRetentionDays: source.historyRetentionDays,
  });
  formErrorText.value = ''; // 清空旧提示。
}

/** nextSettings 为新持久化配置，previousSettings 为上次配置；合并未再编辑字段，不启动保存或覆盖较新的输入。 */
watch(() => props.settings, (nextSettings, previousSettings) => {
  persistedSettings = nextSettings; // 保存服务端确认的基线，卸载后的尾部提交不再依赖 props 更新。
  if (!nextSettings || !previousSettings) { // 初次加载沿用现有完整表单构建逻辑。
    syncFormFromSettings(nextSettings); // 默认值不会触发任何自动提交。
    return; // 尚无历史基线可供逐字段合并。
  }
  for (const key of Object.keys(_initSettingsFormData) as (keyof SettingsFormData)[]) { // key 仅包含可编辑设置字段。
    if (settingsFormData.value[key] === (submittedFormData ? submittedFormData[key] : previousSettings[key])) { // 当前请求期间只回显未再改动字段，改回旧值同样属于新编辑。
      Object.assign(settingsFormData.value, { [key]: nextSettings[key] }); // 采用服务端规范化值，保留请求期间的新输入。
    }
  }
}, { immediate: true });

// 计算当前选中网卡对应的本机 IPv4 地址。
const selectedInterfaceIp = computed<string>(() => {
  const name = settingsFormData.value.selectedInterface; // 读取表单当前选中网卡名。
  const matched = name ? props.interfaceList.find((item) => item.name === name) : props.interfaceList[0]; // 匹配网卡。
  return matched?.address ?? '127.0.0.1'; // 返回 IPv4 地址。
});

/**
 * 无参数；校验自动保存表单，返回是否可提交；非法输入保留在当前页并展示原因，不修改持久化值。
 */
function validateSettingsForm(): boolean {
  const form = settingsFormData.value; // 读取表单快照。
  if (!form.displayName.trim()) { // 拦截空姓名（SET-01）。
    formErrorText.value = '姓名不能为空，请填写个人显示姓名'; // 展示可读提示。
    return false; // 保留当前页和输入，不覆盖旧值。
  }
  if (!Number.isFinite(form.scanIntervalSec) || form.scanIntervalSec < 5) { // 拦截非法或负数刷新间隔（SET-06）。
    formErrorText.value = '扫描刷新间隔需为大于等于 5 的非负整数（秒）'; // 展示边界提示。
    return false; // 保留当前页，等待用户修正。
  }
  if (!Number.isFinite(form.speedLimitMbps) || form.speedLimitMbps < 0) { // 拦截负数限速（SET-06）。
    formErrorText.value = '传输限速不能为负数（0 表示不限速）'; // 展示边界提示。
    return false; // 不将非法限速持久化。
  }
  if (!Number.isFinite(form.historyRetentionDays) || form.historyRetentionDays < 0) { // 拦截负数历史保留天数（SET-06）。
    formErrorText.value = '历史保留天数不能为负数（0 表示永久保留）'; // 展示边界提示。
    return false; // 保留用户输入供修正。
  }
  formErrorText.value = ''; // 清空错误提示。
  return true; // 服务端继续执行完整的范围与业务校验。
}

/** 无参数；立即排空已登记的修改，返回完成 Promise；仅提交变化字段，失败保留输入等待重试。 */
async function handleSubmitSettings(): Promise<void> {
  clearTimeout(autoSaveTimer); // 失焦、离页或即时控件操作不再等待防抖。
  autoSaveTimer = undefined; // 标记没有延迟任务。
  if (autoSaveLoading || !props.settings) { // 已有请求时由其完成后处理最新修改。
    return; // 不并发提交或提交默认空表单。
  }
  autoSaveLoading = true; // 本组件串行处理用户修改。
  try { // 请求完成前允许继续输入，下一轮只保存最新字段。
    while (saveRequested) { // 合并等待期间发生的多次修改。
      saveRequested = false; // 当前快照即将覆盖已登记修改。
      if (!validateSettingsForm()) { // 输入中间态不得覆盖正确的持久化配置。
        autoSaveText.value = '尚未保存，请修正输入'; // 状态和具体错误同时保留。
        return; // 用户下一次修改会重新触发自动保存。
      }
      submittedFormData = { ...settingsFormData.value }; // 固定这一轮提交基线，便于响应合并。
      /** key 为可编辑字段；仅保留与已保存配置不同的字段，避免覆盖其他页面修改。 */
      const entryList = Object.entries(submittedFormData).filter(([key, value]) => value !== persistedSettings?.[key as keyof SettingsFormData]); // value 为字段当前基本类型值。
      if (entryList.length === 0) { // 失焦紧随输入保存时不重复请求。
        autoSaveText.value = '已自动保存'; // 当前表单已与持久化配置一致。
        continue; // 若没有新输入则结束循环。
      }
      autoSaveText.value = '正在自动保存…'; // 不阻塞表单编辑。
      const saved = await props.onSave(Object.fromEntries(entryList)); // 通过应用层已有领域方法提交差量。
      await nextTick(); // 等待父级配置响应回显再判断下一轮差异。
      if (!saved) { // 网络或服务端校验失败，输入不清空、不假报成功。
        formErrorText.value = '自动保存失败，修改后会再次保存，也可以点击重试'; // 提供可操作反馈。
        autoSaveText.value = '自动保存失败'; // 保留状态直到成功。
        return; // 不无限循环重试失败请求。
      }
      if (settingsDisposed && persistedSettings) { // 卸载后 Vue 已停止同步 props，手动推进成功补丁基线。
        persistedSettings = { ...persistedSettings, ...Object.fromEntries(entryList) }; // 保证尾部修改即使改回旧值也不会被漏掉。
      }
      autoSaveText.value = '已自动保存'; // 仅成功响应后标记完成。
    }
  } finally { // 成功、校验失败和请求完成均解除本组件锁。
    submittedFormData = null; // 不让下次外部刷新误用旧提交快照。
    autoSaveLoading = false; // 允许后续修改发起保存。
  }
}

/** event 为表单输入事件；文本合并保存，开关与下拉立即保存，输入法组词期间不提交，无返回值。 */
function handleSettingsInput(event: Event): void {
  if (event instanceof InputEvent && event.isComposing) { // 避免保存中文输入法尚未确认的组词。
    return; // compositionend 或 change 会登记最终值。
  }
  saveRequested = true; // 标记有新的用户修改，服务端回显不会调用此入口。
  autoSaveText.value = '等待自动保存…'; // 明确区分尚未持久化和成功。
  clearTimeout(autoSaveTimer); // 后续字符更新同一个防抖窗口。
  const target = event.target; // 区分可立即确定值的控件。
  if (event.type === 'change' || target instanceof HTMLSelectElement
    || (target instanceof HTMLInputElement && target.type === 'checkbox')) { // 开关、选择和失焦均立即提交。
    void handleSubmitSettings(); // 异步保存不阻塞控件操作。
    return; // 不再额外安排定时器。
  }
  /** 无参数计时回调；停止输入后提交最新快照，返回值忽略。 */
  autoSaveTimer = setTimeout(() => {
    void handleSubmitSettings(); // 页面内的输入合并为一次请求。
  }, AUTO_SAVE_DELAY_MS); // 使用唯一防抖间隔。
}

/** 无参数；手动重试最近保留的输入，不需要重新输入字段，无返回值。 */
function handleRetryAutoSave(): void {
  saveRequested = true; // 失败后重新登记当前表单。
  void handleSubmitSettings(); // 继续复用差量、校验和串行链路。
}

/** event 为关闭/刷新事件；先提交延迟修改，在未完成时触发浏览器离开保护，无返回值。 */
function handleSettingsBeforeUnload(event: BeforeUnloadEvent): void {
  void handleSubmitSettings(); // 先开始保存尚在防抖窗口内的修改。
  if (autoSaveLoading || props.saving) { // 不宣称异步请求可以在页面销毁后可靠完成。
    event.preventDefault(); // 提醒用户等待自动保存结束再退出。
    event.returnValue = ''; // 兼容 Chromium 的离开确认机制。
  }
}

/** 无参数挂载回调；仅设置页面存活期间注册关闭保护，无返回值。 */
onMounted(() => {
  window.addEventListener('beforeunload', handleSettingsBeforeUnload); // 防止关闭丢失防抖中的输入。
});

/** 无参数卸载回调；切换模块时立即提交有效修改，队列由应用层继续持有，无返回值。 */
onBeforeUnmount(() => {
  settingsDisposed = true; // 阻止尚未结束的原生目录选择重新登记修改。
  window.removeEventListener('beforeunload', handleSettingsBeforeUnload); // 移除当前页面的原生监听。
  void handleSubmitSettings(); // 消费最后一笔输入并清除定时器，避免切页丢失修改。
});


/**
 * 打开或刷新网络诊断卡片（SET-02）。
 */
function handleOpenDiagnostics(): void {
  diagnosticsVisible.value = true; // 展开诊断面板。
  emit('refresh-diagnostics'); // 请求后端最新网卡与设备统计。
}
</script>

<template>
  <section class="lan-settings-page" aria-label="工作台设置">
    <!-- 左侧设置分类导航 -->
    <aside class="lan-settings-nav" aria-label="设置分类">
      <div class="lan-settings-nav-title">设置</div>
      <button
        type="button"
        :class="['lan-settings-nav-btn', { 'is-active': activeTab === 'profile' }]"
        @click="activeTab = 'profile'"
      >
        <span>个人资料</span>
      </button>
      <button
        type="button"
        :class="['lan-settings-nav-btn', { 'is-active': activeTab === 'network' }]"
        @click="activeTab = 'network'"
      >
        <span>网络与设备</span>
      </button>
      <button
        type="button"
        :class="['lan-settings-nav-btn', { 'is-active': activeTab === 'transfer' }]"
        @click="activeTab = 'transfer'"
      >
        <span>文件传输</span>
      </button>
      <button
        type="button"
        :class="['lan-settings-nav-btn', { 'is-active': activeTab === 'notification' }]"
        @click="activeTab = 'notification'"
      >
        <span>通知与快捷键</span>
      </button>
      <button
        type="button"
        :class="['lan-settings-nav-btn', { 'is-active': activeTab === 'privacy' }]"
        @click="activeTab = 'privacy'"
      >
        <span>隐私与存储</span>
      </button>
      <!-- 底部固定展示实际网络状态和扫描入口。 -->
      <footer class="lan-network-summary">
        <span>● {{ selectedInterfaceIp }}<br />{{ onlineCount }} 台在线</span>
        <ActionButton type="button" :disabled="scanning" @click="emit('scan')">
          {{ scanning ? '扫描中' : '扫描' }}
        </ActionButton>
      </footer>
    </aside>
    <!-- 拖动边界与左侧菜单同步显示。 -->
    <SidebarResize />

    <!-- 右侧配置表单主区 -->
    <div class="lan-settings-main">
      <header class="lan-settings-header">
        <div>
          <h2 class="lan-settings-title">
            {{
              activeTab === 'profile'
                ? '个人资料'
                : activeTab === 'network'
                  ? '网络与设备'
                  : activeTab === 'transfer'
                    ? '文件传输'
                    : activeTab === 'notification'
                      ? '通知与快捷键'
                      : '隐私与存储'
            }}
          </h2>
          <!-- 所有页签统一展示真实保存状态，不再要求用户点击保存按钮。 -->
          <span
            class="lan-settings-save-status"
            role="status"
            aria-live="polite"
          >{{ autoSaveText }}</span>
        </div>
        <div v-if="activeTab === 'privacy'" class="lan-settings-header-actions">
          <ActionButton type="button" @click="emit('open-backup')">
            备份与恢复
          </ActionButton>
        </div>
      </header>

      <div v-if="formErrorText" class="lan-settings-error" role="alert">
        {{ formErrorText }}
        <ActionButton v-if="autoSaveText === '自动保存失败'" @click="handleRetryAutoSave">
          重试
        </ActionButton>
      </div>

      <div
        class="lan-settings-content"
        @input="handleSettingsInput"
        @change="handleSettingsInput"
        @compositionend="handleSettingsInput"
      >
        <!-- 1. 个人资料（SET-01） -->
        <div v-if="activeTab === 'profile'" class="lan-settings-group">
          <label class="lan-field">
            <span class="lan-field-label">显示姓名（必填）</span>
            <input
              v-model="settingsFormData.displayName"
              type="text"
              class="lan-input"
              maxlength="32"
              placeholder="请输入对外显示的姓名"
            />
          </label>
          <label class="lan-field">
            <span class="lan-field-label">所属部门</span>
            <input
              v-model="settingsFormData.department"
              type="text"
              class="lan-input"
              maxlength="40"
              placeholder="例如：研发部 / 产品部"
            />
          </label>
          <label class="lan-field">
            <span class="lan-field-label">在线状态</span>
            <select v-model="settingsFormData.status" class="lan-input">
              <option value="online">在线（接收发现并正常收发）</option>
              <option value="busy">忙碌（保留连接能力，提示对方忙碌）</option>
              <option value="invisible">隐身（停止主动广播在线状态）</option>
            </select>
          </label>
          <label class="lan-field">
            <span class="lan-field-label">离开自动回复</span>
            <textarea
              v-model="settingsFormData.autoReplyText"
              class="lan-input lan-textarea"
              rows="3"
              maxlength="200"
              placeholder="可选：填写忙碌或离开时的自动回复内容"
            />
          </label>
        </div>

        <!-- 2. 网络与设备（SET-02） -->
        <div v-else-if="activeTab === 'network'" class="lan-settings-group">
          <label class="lan-field">
            <span class="lan-field-label">绑定局域网网卡</span>
            <select v-model="settingsFormData.selectedInterface" class="lan-input">
              <option value="">自动选择首个可用网卡</option>
              <option v-for="iface in interfaceList" :key="`${iface.name}-${iface.address}`" :value="iface.name">
                {{ iface.name }}（{{ iface.address }}）
              </option>
            </select>
          </label>
          <label class="lan-checkbox-field">
            <input v-model="settingsFormData.autoDiscover" type="checkbox" />
            <span>开启局域网 UDP 自动设备发现</span>
          </label>
          <label class="lan-field">
            <span class="lan-field-label">自动刷新间隔（秒，最小值 5）</span>
            <input
              v-model.number="settingsFormData.scanIntervalSec"
              type="number"
              class="lan-input"
              min="5"
              max="3600"
            />
          </label>
          <label class="lan-field">
            <span class="lan-field-label">跨网段探测列表（逗号分隔，如 10.0.0.0/24）</span>
            <input
              v-model="settingsFormData.customSubnets"
              type="text"
              class="lan-input"
              placeholder="留空仅发现当前子网"
            />
          </label>
          <div class="lan-diag-actions">
            <ActionButton type="button" @click="handleOpenDiagnostics">
              <RefreshCw :size="14" />
              <span>网络诊断</span>
            </ActionButton>
          </div>
          <div v-if="diagnosticsVisible && diagnostics" class="lan-diag-card">
            <div class="lan-diag-title">网络与设备诊断（实时）</div>
            <div class="lan-diag-grid">
              <span>当前网卡：{{ diagnostics.selectedInterface }}</span>
              <span>本机 IP：{{ diagnostics.localIp }}</span>
              <span>本地服务端口：{{ diagnostics.servicePort }}</span>
              <span>UDP 发现监听：{{ diagnostics.udpBound ? `已绑定 (${diagnostics.udpPort})` : '未绑定（降级模式）' }}</span>
              <span>通讯录设备总数：{{ diagnostics.totalDevices }} 台</span>
              <span>当前在线设备：{{ diagnostics.onlineDevices }} 台</span>
            </div>
          </div>
        </div>

        <!-- 3. 文件传输（SET-03） -->
        <div v-else-if="activeTab === 'transfer'" class="lan-settings-group">
          <label class="lan-field">
            <span class="lan-field-label">保存目录</span>
            <!-- 原生选择目录，长路径可悬停查看全文。 -->
            <button
              type="button"
              class="lan-input lan-folder-picker"
              :title="settingsFormData.saveDir"
              @click="chooseSaveFolder"
            >
              <span>{{ settingsFormData.saveDir || '选择文件夹' }}</span>
              <FolderDown :size="16" />
            </button>
          </label>
          <label class="lan-field">
            <span class="lan-field-label">同名文件</span>
            <select v-model="settingsFormData.sameNamePolicy" class="lan-input">
              <option value="rename">自动重命名</option>
              <option value="overwrite">覆盖同名文件</option>
              <option value="ask">每次接收时询问</option>
            </select>
          </label>
          <label class="lan-field">
            <span class="lan-field-label">传输限速（MB/s，0 表示不限速）</span>
            <input
              v-model.number="settingsFormData.speedLimitMbps"
              type="number"
              class="lan-input"
              min="0"
              step="0.5"
            />
          </label>
          <label class="lan-checkbox-field">
            <input v-model="settingsFormData.autoAcceptStarred" type="checkbox" />
            <span>星标联系人自动接收</span>
          </label>
        </div>

        <!-- 4. 通知与快捷键（SET-04） -->
        <div v-else-if="activeTab === 'notification'" class="lan-settings-group">
          <label class="lan-checkbox-field">
            <input v-model="settingsFormData.enableDesktopNotification" type="checkbox" />
            <span>启用桌面系统通知</span>
          </label>
          <label class="lan-checkbox-field">
            <input v-model="settingsFormData.enableSound" type="checkbox" />
            <span>启用新消息与任务提示音</span>
          </label>
          <label class="lan-checkbox-field">
            <input v-model="settingsFormData.closeToTray" type="checkbox" />
            <span>关闭主窗口时最小化到系统托盘继续后台收发</span>
          </label>
          <label class="lan-checkbox-field">
            <input v-model="settingsFormData.launchAtLogin" type="checkbox" />
            <span>开机自动启动工作台（配置项）</span>
          </label>
          <label class="lan-checkbox-field">
            <input v-model="settingsFormData.notifyOnlineChange" type="checkbox" />
            <span>设备上下线状态变更提醒</span>
          </label>
          <label class="lan-checkbox-field">
            <input v-model="settingsFormData.doNotDisturb" type="checkbox" />
            <span>开启全局免打扰（静默接收消息）</span>
          </label>
          <label class="lan-field">
            <span class="lan-field-label">截图快捷键（配置展示）</span>
            <input
              v-model="settingsFormData.screenshotShortcut"
              type="text"
              class="lan-input"
              placeholder="例如 Ctrl+Shift+A"
            />
          </label>
        </div>

        <!-- 5. 隐私与存储（SET-05） -->
        <div v-else class="lan-settings-group">
          <label class="lan-checkbox-field">
            <input v-model="settingsFormData.hideNotificationPreview" type="checkbox" />
            <span>桌面通知中隐藏消息正文（防窥模式）</span>
          </label>
          <label class="lan-checkbox-field">
            <input v-model="settingsFormData.allowWindowNudge" type="checkbox" />
            <span>允许同事向我发送窗口震动提醒</span>
          </label>
          <label class="lan-checkbox-field">
            <input v-model="settingsFormData.starredOnlyTransfer" type="checkbox" />
            <span>仅允许星标联系人向我发起文件传输</span>
          </label>
          <label class="lan-field">
            <span class="lan-field-label">本地聊天历史保留天数（0 表示永久保留）</span>
            <input
              v-model.number="settingsFormData.historyRetentionDays"
              type="number"
              class="lan-input"
              min="0"
              max="3650"
            />
          </label>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.lan-settings-page {
  display: flex;
  height: 100%;
  width: 100%;
  background-color: var(--bg-page);
  color: var(--text-primary);
  overflow: hidden;
}

.lan-settings-nav {
  width: var(--sidebar-width, 284px); /* 使用统一的可拖动宽度。 */
  flex-shrink: 0;
  border-right: 1px solid var(--border-color);
  background-color: var(--bg-sidebar);
  overflow: auto; /* 小窗口允许滚动到扫描按钮。 */
  padding: 16px 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.lan-settings-nav-title {
  font-size: 16px;
  font-weight: 600;
  padding: 4px 10px 12px;
  color: var(--text-primary);
}

.lan-settings-nav-btn {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 12px 10px; /* 设置项保持原型的点击高度。 */
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 13px;
  cursor: pointer;
  text-align: left;
  transition: background-color 120ms ease, color 120ms ease;
}

.lan-settings-nav-btn:hover {
  background-color: var(--bg-hover);
  color: var(--text-primary);
}

.lan-settings-nav-btn.is-active {
  background-color: var(--bg-active);
  color: var(--brand-primary);
  font-weight: 600;
}

.lan-settings-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  height: 100%;
}

.lan-settings-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 18px 24px 14px;
  border-bottom: 1px solid var(--border-color);
  flex-wrap: wrap;
}

.lan-settings-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
}

/* 自动保存状态为次级信息，各页签共享，不抢占表单操作空间。 */
.lan-settings-save-status {
  display: block; /* 状态另起一行，避免挤压标题。 */
  margin-top: 4px; /* 标题与状态保持紧凑间距。 */
  font-size: 12px; /* 使用辅助字号。 */
  color: var(--text-secondary); /* 跟随明暗主题辅助色。 */
}

.lan-network-summary {
  margin-top: auto; /* 推至菜单底部。 */
  display: flex; /* 状态和操作并排。 */
  align-items: center; /* 按钮垂直居中。 */
  justify-content: space-between; /* 两端对齐。 */
  border-top: 1px solid var(--border-color); /* 分隔网络信息。 */
  padding-top: 12px; /* 留出呼吸空间。 */
  font-size: 12px; /* 次级信息字号。 */
  line-height: 1.7; /* 区分地址和设备数。 */
  color: var(--text-secondary); /* 使用主题辅助色。 */
}

.lan-settings-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.lan-settings-error {
  margin: 12px 24px 0;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--danger-color);
  background-color: var(--bg-surface);
  color: var(--danger-color);
  font-size: 13px;
}

.lan-settings-content {
  flex: 1;
  overflow-y: auto;
  padding: 22px 2.5%; /* 内容和标题栏留出边距。 */
}

.lan-settings-group {
  padding: 16px; /* 字段组内边距。 */
  border: 1px solid var(--border-color); /* 围合配置项。 */
  border-radius: 12px; /* 与原型的表单圆角一致。 */
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.lan-field {
  display: flex; /* 标签和控件横向排列。 */
  align-items: center; /* 标签居中。 */
  justify-content: space-between; /* 控件靠右对齐。 */
  flex-wrap: wrap; /* 空间不足时控件另起一行。 */
  gap: 10px; /* 避免挤压标签。 */
}

.lan-field-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
}

.lan-input {
  width: min(100%, 260px); /* 长路径有足够空间，窄屏不溢出。 */
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background-color: var(--bg-surface);
  color: var(--text-primary);
  font-size: 13px;
  outline: none;
}

.lan-input:focus {
  border-color: var(--brand-primary);
}

.lan-textarea {
  resize: vertical;
  min-height: 72px;
}

.lan-checkbox-field {
  flex-direction: row-reverse; /* 勾选框统一在右侧。 */
  justify-content: space-between; /* 文案靠左。 */
  min-height: 32px; /* 保持舒适点击区域。 */
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--text-primary);
  cursor: pointer;
}

.lan-diag-actions {
  display: flex;
  gap: 8px;
}

.lan-diag-card {
  padding: 12px 14px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background-color: var(--bg-sidebar);
}

.lan-diag-title {
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 8px;
}

.lan-diag-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 6px 14px;
  font-size: 12px;
  color: var(--text-secondary);
}

.lan-folder-picker {
  display: flex; /* 目录图标和路径并排。 */
  justify-content: space-between; /* 图标靠右。 */
  cursor: pointer; /* 明示可选文件夹。 */
}
.lan-folder-picker span {
  overflow: hidden; /* 路径过长时不挤压图标。 */
  text-overflow: ellipsis; /* 长路径显示省略号。 */
  white-space: nowrap; /* 避免撑高表单。 */
}
</style>
