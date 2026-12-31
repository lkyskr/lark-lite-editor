<script setup lang="ts">
// 使用应用层统一的拖动与宽度保存逻辑。
import SidebarResize from '@/components/layout/SidebarResize.vue';
/** 局域网通讯录主工作区：提供部门折叠树、多维度搜索、分类切换、联系人名片、本地维护与手动添加设备（LAN-01 ~ LAN-05）。 */
import { computed, ref, watch } from 'vue'; // 引入响应式与计算属性工具。
import {
  Ban, // 屏蔽开关图标。
  ChevronDown, // 部门展开图标。
  ChevronRight, // 部门折叠图标。
  Copy, // 复制 IP 图标。
  FolderUp, // 传文件图标。
  MessageSquare, // 发消息图标。
  Plus, // 手动添加设备图标。
  RefreshCw, // 扫描局域网图标。
  Search, // 搜索图标。
  Share2, // 查看共享图标。
  Star, // 星标开关图标。
} from 'lucide-vue-next'; // 引入 Lucide 图标库。
import ActionButton from '@/components/common/ActionButton.vue'; // 引入公共操作按钮。
import {
  buildContactDepartmentTree,
  getDeviceDisplayTitle,
  getDeviceGroupName,
  type ContactCategoryKey,
} from '@/features/lan/contactHelpers'; // 引入通讯录搜索与分组纯函数。
import type {
  AddManualDeviceReqParams,
  LanDevice,
  UpdateLanDeviceMetaReqParams,
} from '@/types/lan'; // 引入共享设备类型。
import { showPrompt } from '@/utils/ui/dialog'; // 引入统一样式输入弹窗。
import { showMessage } from '@/utils/ui/message'; // 引入轻量消息提示胶囊。

/** 通讯录工作区接收的只读状态。 */
const props = defineProps<{
  deviceList: LanDevice[]; // 全量局域网设备列表。
  scanLoading: boolean; // 扫描进行中加载态。
  localIp: string; // 本机当前生效 IP。
}>();

/** 通讯录工作区向上派发的业务事件。 */
const emit = defineEmits<{
  (event: 'scan'): void; // 触发局域网扫描。
  (event: 'add-manual', params: AddManualDeviceReqParams, onCreated: (device: LanDevice) => void): void; // 手动添加设备。
  (event: 'update-meta', deviceId: string, patch: UpdateLanDeviceMetaReqParams): void; // 保存本地备注/分组/星标/屏蔽。
  (event: 'start-chat', device: LanDevice): void; // 跳转到与该联系人的私聊会话。
  (event: 'send-file', device: LanDevice): void; // 跳转到文件模块向该联系人传文件。
  (event: 'view-shares', device: LanDevice): void; // 跳转到文件共享查看该联系人的共享。
}>();

// 当前选中的分类页签（全部 / 星标 / 在线 / 群聊 / 已屏蔽）。
const activeCategory = ref<ContactCategoryKey>('all'); // 默认全部联系人。

// 通讯录多维度搜索关键词（姓名、备注、拼音首字母、主机、部门、IP）。
const searchKeyword = ref(''); // 默认为空。

// 已折叠的部门名称集合。
const collapsedDeptSet = ref<Set<string>>(new Set()); // 默认全部展开。

// 当前选中查看名片的设备编号。
const selectedDeviceId = ref(''); // 初始为空或自动选中首项。

// 本地备注编辑表单状态（与当前选中设备同步）。
const metaFormData = ref<{ remark: string; localGroup: string }>({ remark: '', localGroup: '' }); // 聚合维护表单。

// 当前分类与搜索词下的部门树结果。
const departmentTreeList = computed(() => {
  if (activeCategory.value === 'groups') { // 群聊分类在阶段 E 接入群列表，当前返回空部门树。
    return []; // 群聊由专用分组展示。
  }
  return buildContactDepartmentTree(props.deviceList, activeCategory.value, searchKeyword.value); // 构建分组树。
});

// 当前筛选命中的总联系人数。
const filteredTotalCount = computed<number>(() => {
  return departmentTreeList.value.reduce((sum, group) => sum + group.items.length, 0); // 累加各分组数量。
});

// 当前选中的设备详情对象。
const selectedDevice = computed<LanDevice | null>(() => {
  if (!selectedDeviceId.value) { // 未选中时返回 null。
    return null; // 空态。
  }
  return props.deviceList.find((item) => item.deviceId === selectedDeviceId.value) ?? null; // 按稳定 ID 查找。
});

// 切换选中设备时同步备注与本地分组表单。
watch(selectedDevice, (device, previous) => { // 比较新旧名片，仅在切换联系人时重置表单。
  if (device?.deviceId === previous?.deviceId) return; // 保留轮询期间尚未提交的备注。
  metaFormData.value = { // 同步回显本地维护字段。
    remark: device?.remark ?? '', // 回显备注。
    localGroup: device?.localGroup ?? '', // 回显自定义分组。
  };
}, { immediate: true });

/**
 * 切换指定部门的展开/折叠状态（LAN-01）。
 * @param deptName 部门或分组名称。
 */
function handleToggleDept(deptName: string): void {
  const next = new Set(collapsedDeptSet.value); // 复制集合确保响应式更新。
  if (next.has(deptName)) { // 已折叠则展开。
    next.delete(deptName); // 移除折叠标记。
  } else { // 已展开则折叠。
    next.add(deptName); // 添加折叠标记。
  }
  collapsedDeptSet.value = next; // 更新状态。
}

/**
 * 弹窗手动添加跨网段设备，成功后自动选中并打开名片（LAN-04）。
 */
async function handleAddManualDevice(): Promise<void> {
  const rawIp = await showPrompt('请输入对端设备 IPv4 地址（例如 10.0.0.21）：', ''); // 弹出地址输入框。
  if (rawIp === null) { // 取消输入直接退出。
    return; // 不执行添加。
  }
  emit('add-manual', { ip: rawIp.trim() }, (created) => { // 提交后端校验，成功后自动打开名片。
    activeCategory.value = 'all'; // 切回全部确保可见。
    selectedDeviceId.value = created.deviceId; // 自动选中新建设备打开名片。
  });
}

/**
 * 一键复制联系人 IPv4 地址（LAN-02）。
 * @param ip 目标 IPv4 字符串。
 */
async function handleCopyIp(ip: string): Promise<void> {
  try { // 优先调用系统剪贴板。
    await navigator.clipboard.writeText(ip); // 写入剪贴板。
    showMessage(`已复制 IP：${ip}`, 'success'); // 成功提示。
  } catch { // 受限环境降级提示。
    showMessage(`请手动复制 IP：${ip}`, 'info'); // 降级提示。
  }
}

/**
 * 保存当前联系人的本地备注与自定义分组（LAN-03）。
 */
function handleSaveMeta(): void {
  if (!selectedDevice.value) { // 未选中联系人时忽略。
    return; // 退出。
  }
  emit('update-meta', selectedDevice.value.deviceId, { // 提交备注与分组补丁。
    remark: metaFormData.value.remark, // 空串即清空备注恢复原名。
    localGroup: metaFormData.value.localGroup, // 空串即恢复远端部门。
  });
}

/**
 * 切换联系人星标状态（LAN-03）。
 */
function handleToggleStarred(): void {
  if (!selectedDevice.value) { // 防御空调用。
    return; // 退出。
  }
  emit('update-meta', selectedDevice.value.deviceId, { // 翻转星标。
    starred: !selectedDevice.value.starred, // 目标状态。
  });
}

/**
 * 切换联系人屏蔽状态（LAN-03）。
 */
function handleToggleBlocked(): void {
  if (!selectedDevice.value) { // 防御空调用。
    return; // 退出。
  }
  emit('update-meta', selectedDevice.value.deviceId, { // 翻转屏蔽标记。
    blocked: !selectedDevice.value.blocked, // 目标状态。
  });
}

/**
 * 格式化设备在线状态中文文案（LAN-02：离线时不显示已直连）。
 * @param status 在线状态枚举。
 * @returns 可读中文状态。
 */
function formatStatusLabel(status: LanDevice['status']): string {
  if (status === 'online') { // 在线。
    return '在线 · 已直连'; // 仅在线/忙碌显示直连状态。
  }
  if (status === 'busy') { // 忙碌。
    return '忙碌 · 已直连'; // 保留连接能力。
  }
  return '离线 · 未连接'; // 离线绝不显示已直连（LAN-02）。
}
</script>

<template>
  <section class="lan-contacts-page" aria-label="局域网通讯录">
    <!-- 左侧通讯录搜索、分类与部门树 -->
    <aside class="lan-contacts-sidebar" aria-label="部门与联系人列表">
      <div class="lan-contacts-top">
        <div class="lan-contacts-title-row">
          <h2 class="lan-contacts-title">通讯录</h2>
          <div class="lan-contacts-tools">
            <ActionButton type="button" :disabled="scanLoading" title="扫描局域网设备" @click="emit('scan')">
              <RefreshCw :size="13" :class="{ 'is-spinning': scanLoading }" />
              <span>{{ scanLoading ? '扫描中' : '扫描' }}</span>
            </ActionButton>
            <ActionButton type="button" title="手动添加跨网段设备" @click="handleAddManualDevice">
              <Plus :size="13" />
              <span>添加</span>
            </ActionButton>
          </div>
        </div>
        <div class="lan-contacts-ip-hint">本机 IP：{{ localIp }} · 命中 {{ filteredTotalCount }} 人</div>
        <div class="lan-search-box">
          <Search :size="14" class="lan-search-icon" />
          <input
            v-model="searchKeyword"
            type="search"
            class="lan-search-input"
            placeholder="搜姓名、备注、拼音首字母、主机、部门或 IP"
            aria-label="搜索联系人"
          />
        </div>
        <div class="lan-category-tabs" role="tablist" aria-label="联系人分类">
          <button
            type="button"
            role="tab"
            :aria-selected="activeCategory === 'all'"
            :class="['lan-cat-btn', { 'is-active': activeCategory === 'all' }]"
            @click="activeCategory = 'all'"
          >
            全部
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="activeCategory === 'starred'"
            :class="['lan-cat-btn', { 'is-active': activeCategory === 'starred' }]"
            @click="activeCategory = 'starred'"
          >
            星标
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="activeCategory === 'online'"
            :class="['lan-cat-btn', { 'is-active': activeCategory === 'online' }]"
            @click="activeCategory = 'online'"
          >
            在线
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="activeCategory === 'groups'"
            :class="['lan-cat-btn', { 'is-active': activeCategory === 'groups' }]"
            @click="activeCategory = 'groups'"
          >
            群聊
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="activeCategory === 'blocked'"
            :class="['lan-cat-btn', { 'is-active': activeCategory === 'blocked' }]"
            @click="activeCategory = 'blocked'"
          >
            已屏蔽
          </button>
        </div>
      </div>

      <div class="lan-dept-tree">
        <div v-if="activeCategory === 'groups'" class="lan-empty-hint">
          暂无群聊，可在消息模块发起建群
        </div>
        <div v-else-if="departmentTreeList.length === 0" class="lan-empty-hint">
          {{ searchKeyword.trim() ? '未找到匹配的局域网联系人' : '暂未发现设备，可点击「扫描」或「添加」跨网段 IP' }}
        </div>
        <div v-for="group in departmentTreeList" :key="group.name" class="lan-dept-group">
          <button
            type="button"
            class="lan-dept-header"
            :aria-expanded="!collapsedDeptSet.has(group.name)"
            @click="handleToggleDept(group.name)"
          >
            <ChevronRight v-if="collapsedDeptSet.has(group.name)" :size="14" />
            <ChevronDown v-else :size="14" />
            <span class="lan-dept-name">{{ group.name }}</span>
            <span class="lan-dept-count">{{ group.items.length }}</span>
          </button>
          <div v-if="!collapsedDeptSet.has(group.name)" class="lan-dept-items">
            <button
              v-for="device in group.items"
              :key="device.deviceId"
              type="button"
              :class="['lan-contact-row', { 'is-active': selectedDeviceId === device.deviceId }]"
              @click="selectedDeviceId = device.deviceId"
            >
              <span class="lan-avatar">
                {{ getDeviceDisplayTitle(device).slice(0, 1) }}
                <span :class="['lan-dot', `is-${device.status}`]" />
              </span>
              <span class="lan-contact-meta">
                <span class="lan-contact-name">
                  {{ getDeviceDisplayTitle(device) }}
                  <Star v-if="device.starred" :size="12" class="lan-star-inline" />
                </span>
                <span class="lan-contact-sub">{{ device.ip }} · {{ device.hostname || device.department }}</span>
              </span>
            </button>
          </div>
        </div>
      </div>
    </aside>
    <!-- 拖动边界与左侧菜单同步显示。 -->
    <SidebarResize />

    <!-- 右侧联系人名片与本地资料维护区（LAN-02 / LAN-03） -->
    <div class="lan-contact-detail">
      <div v-if="!selectedDevice" class="lan-detail-empty">
        从左侧选择一位局域网同事查看名片，或点击左上角「添加」跨网段设备
      </div>
      <div v-else class="lan-card">
        <header class="lan-card-header">
          <div class="lan-card-identity">
            <span class="lan-avatar is-lg">
              {{ getDeviceDisplayTitle(selectedDevice).slice(0, 1) }}
              <span :class="['lan-dot', `is-${selectedDevice.status}`]" />
            </span>
            <div>
              <h3 class="lan-card-name">
                {{ getDeviceDisplayTitle(selectedDevice) }}
                <span v-if="selectedDevice.remark" class="lan-card-origin-name">（原名：{{ selectedDevice.displayName }}）</span>
              </h3>
              <div class="lan-card-status">{{ formatStatusLabel(selectedDevice.status) }}</div>
            </div>
          </div>
          <div class="lan-card-quick-toggles">
            <ActionButton type="button" @click="handleToggleStarred">
              <Star :size="14" />
              <span>{{ selectedDevice.starred ? '取消星标' : '设为星标' }}</span>
            </ActionButton>
            <ActionButton type="button" @click="handleToggleBlocked">
              <Ban :size="14" />
              <span>{{ selectedDevice.blocked ? '取消屏蔽' : '屏蔽' }}</span>
            </ActionButton>
          </div>
        </header>

        <div class="lan-card-actions">
          <ActionButton type="button" class="is-primary" @click="emit('start-chat', selectedDevice)">
            <MessageSquare :size="14" />
            <span>发消息</span>
          </ActionButton>
          <ActionButton type="button" @click="emit('send-file', selectedDevice)">
            <FolderUp :size="14" />
            <span>传文件</span>
          </ActionButton>
          <ActionButton type="button" @click="emit('view-shares', selectedDevice)">
            <Share2 :size="14" />
            <span>查看共享</span>
          </ActionButton>
        </div>

        <dl class="lan-info-grid">
          <div class="lan-info-item">
            <dt>IPv4 地址</dt>
            <dd class="lan-ip-row">
              <span>{{ selectedDevice.ip }}:{{ selectedDevice.port }}</span>
              <button type="button" class="lan-inline-copy" title="复制 IP 地址" @click="handleCopyIp(selectedDevice.ip)">
                <Copy :size="13" />
                <span>复制 IP</span>
              </button>
            </dd>
          </div>
          <div class="lan-info-item">
            <dt>所属部门 / 分组</dt>
            <dd>{{ getDeviceGroupName(selectedDevice) }}</dd>
          </div>
          <div class="lan-info-item">
            <dt>主机名</dt>
            <dd>{{ selectedDevice.hostname || '未知' }}</dd>
          </div>
          <div class="lan-info-item">
            <dt>客户端版本</dt>
            <dd>{{ selectedDevice.appVersion || '未知' }}</dd>
          </div>
          <div class="lan-info-item">
            <dt>设备编号</dt>
            <dd>{{ selectedDevice.deviceId }}</dd>
          </div>
          <div class="lan-info-item">
            <dt>连接方式</dt>
            <dd>{{ selectedDevice.status === 'offline' ? '未连接（离线）' : selectedDevice.isManual ? '跨网段直连' : '局域网直连' }}</dd>
          </div>
        </dl>

        <div class="lan-meta-editor">
          <h4 class="lan-meta-title">本地联系人维护（仅本机生效，远端刷新不覆盖）</h4>
          <div class="lan-meta-row">
            <label class="lan-meta-field">
              <span>本地备注（留空恢复原名）</span>
              <input
                v-model="metaFormData.remark"
                type="text"
                class="lan-meta-input"
                maxlength="40"
                placeholder="输入备注名，清空恢复原名"
              />
            </label>
            <label class="lan-meta-field">
              <span>本地分组（留空按远端部门）</span>
              <input
                v-model="metaFormData.localGroup"
                type="text"
                class="lan-meta-input"
                maxlength="40"
                placeholder="例如：核心接口人"
              />
            </label>
          </div>
          <div class="lan-meta-actions">
            <ActionButton type="button" class="is-primary" @click="handleSaveMeta">
              保存备注与分组
            </ActionButton>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.lan-contacts-page {
  display: flex;
  height: 100%;
  width: 100%;
  background-color: var(--bg-page);
  color: var(--text-primary);
  overflow: hidden;
}

.lan-contacts-sidebar {
  width: var(--sidebar-width, 284px); /* 使用统一的可拖动宽度。 */
  flex-shrink: 0;
  border-right: 1px solid var(--border-color);
  background-color: var(--bg-sidebar);
  display: flex;
  flex-direction: column;
  height: 100%;
}

.lan-contacts-top {
  padding: 14px 12px 10px;
  border-bottom: 1px solid var(--border-color);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.lan-contacts-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.lan-contacts-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

.lan-contacts-tools {
  display: flex;
  gap: 6px;
}

.lan-contacts-ip-hint {
  font-size: 12px;
  color: var(--text-muted);
}

.lan-search-box {
  position: relative;
  display: flex;
  align-items: center;
}

.lan-search-icon {
  position: absolute;
  left: 9px;
  color: var(--text-muted);
  pointer-events: none;
}

.lan-search-input {
  width: 100%;
  padding: 7px 10px 7px 28px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background-color: var(--bg-surface);
  color: var(--text-primary);
  font-size: 12px;
  outline: none;
}

.lan-search-input:focus {
  border-color: var(--brand-primary);
}

.lan-category-tabs {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}

.lan-cat-btn {
  padding: 4px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  cursor: pointer;
}

.lan-cat-btn:hover {
  background-color: var(--bg-hover);
  color: var(--text-primary);
}

.lan-cat-btn.is-active {
  background-color: var(--bg-active);
  color: var(--brand-primary);
  font-weight: 600;
}

.lan-dept-tree {
  flex: 1;
  overflow-y: auto;
  padding: 8px 6px;
}

.lan-empty-hint {
  padding: 24px 14px;
  text-align: center;
  font-size: 12px;
  color: var(--text-muted);
}

.lan-dept-group {
  margin-bottom: 6px;
}

.lan-dept-header {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.lan-dept-header:hover {
  background-color: var(--bg-hover);
}

.lan-dept-name {
  flex: 1;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lan-dept-count {
  font-size: 11px;
  color: var(--text-muted);
}

.lan-dept-items {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-left: 6px;
}

.lan-contact-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-primary);
  cursor: pointer;
  text-align: left;
}

.lan-contact-row:hover {
  background-color: var(--bg-hover);
}

.lan-contact-row.is-active {
  background-color: var(--bg-active);
}

.lan-avatar {
  position: relative;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background-color: var(--brand-primary);
  color: var(--text-on-brand);
  font-size: 13px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.lan-avatar.is-lg {
  width: 48px;
  height: 48px;
  font-size: 18px;
}

.lan-dot {
  position: absolute;
  right: -1px;
  bottom: -1px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 2px solid var(--bg-sidebar);
  background-color: var(--text-muted);
}

.lan-dot.is-online {
  background-color: var(--success-color);
}

.lan-dot.is-busy {
  background-color: var(--warning-color);
}

.lan-contact-meta {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.lan-contact-name {
  font-size: 13px;
  font-weight: 500;
  display: flex;
  align-items: center;
  gap: 4px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lan-star-inline {
  color: var(--warning-color);
  flex-shrink: 0;
}

.lan-contact-sub {
  font-size: 11.5px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lan-contact-detail {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  padding: 24px;
}

.lan-detail-empty {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
  font-size: 13px;
}

.lan-card {
  max-width: 640px;
  margin: 0 auto;
  padding: 20px 24px;
  border-radius: 12px;
  border: 1px solid var(--border-color);
  background-color: var(--bg-surface);
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.lan-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.lan-card-identity {
  display: flex;
  align-items: center;
  gap: 12px;
}

.lan-card-name {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
}

.lan-card-origin-name {
  font-size: 13px;
  font-weight: 400;
  color: var(--text-muted);
}

.lan-card-status {
  margin-top: 4px;
  font-size: 12px;
  color: var(--text-secondary);
}

.lan-card-quick-toggles {
  display: flex;
  gap: 8px;
}

.lan-card-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.lan-info-grid {
  margin: 0;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px 18px;
  padding: 14px;
  border-radius: 8px;
  background-color: var(--bg-sidebar);
}

.lan-info-item dt {
  font-size: 11.5px;
  color: var(--text-muted);
  margin-bottom: 4px;
}

.lan-info-item dd {
  margin: 0;
  font-size: 13px;
  color: var(--text-primary);
  word-break: break-all;
}

.lan-ip-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.lan-inline-copy {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  border-radius: 4px;
  border: 1px solid var(--border-color);
  background-color: var(--bg-surface);
  color: var(--text-secondary);
  font-size: 11.5px;
  cursor: pointer;
}

.lan-inline-copy:hover {
  color: var(--brand-primary);
  border-color: var(--brand-primary);
}

.lan-meta-editor {
  border-top: 1px solid var(--border-color);
  padding-top: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.lan-meta-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}

.lan-meta-row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px;
}

.lan-meta-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
  color: var(--text-secondary);
}

.lan-meta-input {
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background-color: var(--bg-page);
  color: var(--text-primary);
  font-size: 13px;
  outline: none;
}

.lan-meta-input:focus {
  border-color: var(--brand-primary);
}

.lan-meta-actions {
  display: flex;
  justify-content: flex-end;
}

@keyframes lan-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

.is-spinning {
  animation: lan-spin 1s linear infinite;
}
</style>
