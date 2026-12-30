<script setup lang="ts">
/** 局域网工作台统一设置中心（覆盖 SET-01 个人资料、SET-02 网络设备、SET-03 文件传输、SET-04 通知快捷键、SET-05 隐私存储、SET-06 数值边界）。 */
import { computed, ref, watch } from 'vue'; // 引入响应式与监听器工具。
import {
  Bell, // 通知与快捷键分类图标。
  FolderDown, // 文件传输分类图标。
  Moon, // 暗黑主题图标。
  Network, // 网络与设备分类图标。
  RefreshCw, // 刷新诊断图标。
  Shield, // 隐私与存储分类图标。
  Sun, // 浅色主题图标。
  User, // 个人资料分类图标。
} from 'lucide-vue-next'; // 引入 Lucide 图标库。
import ActionButton from '@/components/common/ActionButton.vue'; // 引入统一公共按钮组件。
import type {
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
  theme: 'light' | 'dark'; // 当前明暗主题。
}>();

/** 向父级工作区派发保存、诊断刷新与主题切换事件。 */
const emit = defineEmits<{
  (event: 'save', patch: UpdateLanSettingsReqParams): void; // 提交完整表单补丁。
  (event: 'refresh-diagnostics'): void; // 刷新网络诊断信息。
  (event: 'toggle-theme'): void; // 切换全局明暗主题。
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

// 服务端配置更新后同步回显到表单。
watch(() => props.settings, (nextSettings) => {
  syncFormFromSettings(nextSettings); // 保持表单与已保存配置一致。
}, { immediate: true });

// 计算当前选中网卡对应的本机 IPv4 地址。
const selectedInterfaceIp = computed<string>(() => {
  const name = settingsFormData.value.selectedInterface; // 读取表单当前选中网卡名。
  const matched = name ? props.interfaceList.find((item) => item.name === name) : props.interfaceList[0]; // 匹配网卡。
  return matched?.address ?? '127.0.0.1'; // 返回 IPv4 地址。
});

/**
 * 校验表单必填项与数值边界后提交保存（SET-01 / SET-06）。
 */
function handleSubmitSettings(): void {
  const form = settingsFormData.value; // 读取表单快照。
  if (!form.displayName.trim()) { // 拦截空姓名（SET-01）。
    formErrorText.value = '姓名不能为空，请填写个人显示姓名'; // 展示可读提示。
    activeTab.value = 'profile'; // 自动定位到个人资料页签。
    return; // 终止提交，不覆盖旧值。
  }
  if (!Number.isFinite(form.scanIntervalSec) || form.scanIntervalSec < 5) { // 拦截非法或负数刷新间隔（SET-06）。
    formErrorText.value = '扫描刷新间隔需为大于等于 5 的非负整数（秒）'; // 展示边界提示。
    activeTab.value = 'network'; // 自动定位到网络页签。
    return; // 终止提交。
  }
  if (!Number.isFinite(form.speedLimitMbps) || form.speedLimitMbps < 0) { // 拦截负数限速（SET-06）。
    formErrorText.value = '传输限速不能为负数（0 表示不限速）'; // 展示边界提示。
    activeTab.value = 'transfer'; // 自动定位到文件传输页签。
    return; // 终止提交。
  }
  if (!Number.isFinite(form.historyRetentionDays) || form.historyRetentionDays < 0) { // 拦截负数历史保留天数（SET-06）。
    formErrorText.value = '历史保留天数不能为负数（0 表示永久保留）'; // 展示边界提示。
    activeTab.value = 'privacy'; // 自动定位到隐私与存储页签。
    return; // 终止提交。
  }
  formErrorText.value = ''; // 清空错误提示。
  emit('save', structuredClone(form)); // 派发深拷贝后的配置补丁。
}

/**
 * 还原当前表单为上次已保存的配置。
 */
function handleResetForm(): void {
  syncFormFromSettings(props.settings); // 深拷贝恢复已保存值。
}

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
        <User :size="16" />
        <span>个人资料</span>
      </button>
      <button
        type="button"
        :class="['lan-settings-nav-btn', { 'is-active': activeTab === 'network' }]"
        @click="activeTab = 'network'"
      >
        <Network :size="16" />
        <span>网络与设备</span>
      </button>
      <button
        type="button"
        :class="['lan-settings-nav-btn', { 'is-active': activeTab === 'transfer' }]"
        @click="activeTab = 'transfer'"
      >
        <FolderDown :size="16" />
        <span>文件传输</span>
      </button>
      <button
        type="button"
        :class="['lan-settings-nav-btn', { 'is-active': activeTab === 'notification' }]"
        @click="activeTab = 'notification'"
      >
        <Bell :size="16" />
        <span>通知与快捷键</span>
      </button>
      <button
        type="button"
        :class="['lan-settings-nav-btn', { 'is-active': activeTab === 'privacy' }]"
        @click="activeTab = 'privacy'"
      >
        <Shield :size="16" />
        <span>隐私与存储</span>
      </button>
    </aside>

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
          <p class="lan-settings-subtitle">
            设备编号：{{ settings?.deviceId || '初始化中…' }} · 当前本机 IP：{{ selectedInterfaceIp }}
          </p>
        </div>
        <div class="lan-settings-header-actions">
          <ActionButton type="button" @click="emit('toggle-theme')">
            <Sun v-if="theme === 'dark'" :size="14" />
            <Moon v-else :size="14" />
            <span>{{ theme === 'dark' ? '浅色主题' : '暗黑主题' }}</span>
          </ActionButton>
          <ActionButton type="button" @click="emit('open-backup')">
            备份与恢复
          </ActionButton>
        </div>
      </header>

      <div v-if="formErrorText" class="lan-settings-error" role="alert">
        {{ formErrorText }}
      </div>

      <div class="lan-settings-content">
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
            <span class="lan-field-label">默认文件保存目录</span>
            <input
              v-model="settingsFormData.saveDir"
              type="text"
              class="lan-input"
              placeholder="请输入本机默认接收目录路径"
            />
          </label>
          <label class="lan-field">
            <span class="lan-field-label">同名文件冲突处理策略</span>
            <select v-model="settingsFormData.sameNamePolicy" class="lan-input">
              <option value="rename">自动重命名（追加序号）</option>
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
            <span>自动接收星标联系人发来的文件</span>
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

      <!-- 底部固定操作条 -->
      <footer class="lan-settings-footer">
        <ActionButton type="button" :disabled="saving" @click="handleResetForm">
          重置更改
        </ActionButton>
        <ActionButton type="button" class="is-primary" :disabled="saving" @click="handleSubmitSettings">
          {{ saving ? '保存中…' : '保存设置' }}
        </ActionButton>
      </footer>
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
  width: 210px;
  flex-shrink: 0;
  border-right: 1px solid var(--border-color);
  background-color: var(--bg-sidebar);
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
  padding: 9px 12px;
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

.lan-settings-subtitle {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--text-muted);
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
  padding: 20px 24px;
}

.lan-settings-group {
  max-width: 560px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.lan-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.lan-field-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
}

.lan-input {
  width: 100%;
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

.lan-settings-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 12px 24px;
  border-top: 1px solid var(--border-color);
  background-color: var(--bg-page);
}
</style>
