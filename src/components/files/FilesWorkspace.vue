<script setup lang="ts">
// 使用应用层统一的拖动与宽度保存逻辑。
import SidebarResize from '@/components/layout/SidebarResize.vue';
/** 局域网文件中心主工作区：覆盖传输队列分类、检索、收藏、批量接收、状态机操作与文件夹明细展开（阶段 D）。 */
import { computed, onBeforeUnmount, ref } from 'vue'; // 组件离页时释放尚未发布的原文件授权。
import {
  ArrowDownLeft, // 接收方向图标。
  ArrowUpRight, // 发送方向图标。
  CheckCheck, // 全部接收图标。
  ChevronDown, // 展开目录明细图标。
  ChevronRight, // 收起目录明细图标。
  Download, // 下载共享文件图标（FILE-10）。
  Folder, // 文件夹图标。
  FolderOpen, // 打开目录图标。
  FileText, // 普通文件图标。
  Pause, // 暂停图标。
  Play, // 继续图标。
  RotateCcw, // 重试图标。
  Search, // 搜索图标。
  Share2, // 局域网共享图标（FILE-09）。
  Star, // 收藏图标。
  Trash2, // 撤销共享图标（FILE-09）。
  X, // 取消/拒绝图标。
} from 'lucide-vue-next'; // 引入 Lucide 图标库。
import ActionButton from '@/components/common/ActionButton.vue'; // 公共操作按钮。
import { formatByteSize } from '@/features/documents/useDocumentExport'; // 复用文件体积格式化。
import { formatTransferStatusLabel, isWaitingPeerAccept, openTransferDirectory } from '@/features/lan/transferHelpers'; // 复用传输展示与系统目录定位。
import type { CreateLanShareReqParams, LanFileShare, LanFileTransfer, LanShareScope } from '@/types/lan'; // 引入传输与共享类型。
import { showMessage } from '@/utils/ui/message'; // 引入提示胶囊。

/** 文件中心左侧分类过滤键（FILE-08 / FILE-09 / FILE-10）。 */
type TransferCategoryKey = 'all' | 'pending_accept' | 'transferring' | 'paused' | 'completed' | 'failed' | 'favorited' | 'shares'; // 含局域网共享视图。

/** 文件中心接收的只读状态。 */
const props = defineProps<{
  transferList: LanFileTransfer[]; // 全量传输任务列表。
  transferSpeedMap: Record<string, number>; // 与聊天卡片共享的实际传输速度，单位字节/秒。
  pendingAcceptCount: number; // 待接收数量。
  shareList: LanFileShare[]; // 局域网有效共享列表（FILE-09 / FILE-10）。
  selfDeviceId: string; // 本机设备编号，用于区分我的共享与他人共享。
  shareOwnerFilter: string; // 可选按指定设备过滤共享（从通讯录跳转 E2E-05）。
  onCreateShare: (params: CreateLanShareReqParams) => Promise<boolean>; // 发布完成后返回是否成功，失败保留所选项目供重试。
}>();

/** 文件中心向上派发的状态机与共享动作事件。 */
const emit = defineEmits<{
  (event: 'accept', id: string): void; // 默认接收。
  (event: 'save-as', transfer: LanFileTransfer): void; // 另存为接收。
  (event: 'accept-all'): void; // 全部接收待接收项。
  (event: 'action', id: string, action: 'reject' | 'pause' | 'resume' | 'cancel' | 'retry' | 'toggle_favorite'): void; // 拒绝/暂停/继续/取消/重试/收藏。
  (event: 'revoke-share', shareId: string): void; // 撤销本人共享（FILE-09）。
  (event: 'download-share', shareId: string): void; // 下载他人共享转接收任务（FILE-10 / E2E-05）。
  (event: 'clear-share-filter'): void; // 清除按人过滤（FILE-10）。
}>();

// 当前激活的分类页签。
const activeCategory = ref<TransferCategoryKey>('all'); // 默认全部。

// 发布共享表单状态（FILE-09）。
const shareForm = ref<{ scope: LanShareScope; expireHours: number }>({
  scope: 'all', // 默认全员可见。
  expireHours: 24, // 默认 24 小时有效。
});

const selectedShareItem = ref<DesktopAuthorizedItem | null>(null); // 本次待发布文件或目录的授权摘要，不含磁盘路径。
const shareLoading = ref(false); // 系统选择或发布期间禁用重复操作。
const desktopAvailable = Boolean(window.larkDesktop); // 宿主桥在页面加载前注入，当前页面生命周期内保持不变。
let shareDisposed = false; // 离页后阻止原生对话框的迟到结果恢复已卸载状态。

/** item 为待释放的选择摘要；不删除原文件，释放失败仅记录固定日志，返回完成 Promise。 */
async function releaseShareItem(item: DesktopAuthorizedItem | null): Promise<void> {
  try { // 宿主退出时释放也可能失败，避免产生未处理拒绝。
    if (item) { // 没有选择时无需调用宿主。
      await window.larkDesktop?.releaseSources([item.sourceToken]); // 仅释放临时令牌，已持久化共享不受影响。
    }
  } catch { // 不在日志中暴露文件路径或令牌。
    console.error('释放共享选择授权失败'); // 服务端另有短期授权过期保护。
  }
}

/** folder 表示选择目录而非文件；取消保留原选择，异常提示用户，返回完成 Promise。 */
async function handleChooseShare(folder: boolean): Promise<void> {
  const desktop = window.larkDesktop; // 获取当前 Electron 可信宿主桥。
  if (!desktop || shareLoading.value) { // 浏览器不伪造文件授权，重复点击不再打开对话框。
    return; // 等待当前操作结束。
  }
  shareLoading.value = true; // 同步锁住选择和发布入口。
  try { // 复用聊天发送的原文件授权扫描及链接检查。
    const itemList = folder ? await desktop.chooseFolderForSend() : await desktop.chooseFilesForSend(); // 目录单选，文件可能多选。
    if (itemList.length !== 1 || shareDisposed) { // 此表单一次发布一个资源，离页结果也必须释放。
      for (const item of itemList) { // item 为本次未采用的授权摘要。
        await releaseShareItem(item); // 防止取消、多选或离页遗留授权。
      }
      if (itemList.length > 1 && !shareDisposed) { // 明确告诉用户一次发布的范围。
        showMessage('每次请选择一个文件；多个文件可以选择所在目录共享', 'info'); // 不静默丢弃多选项。
      }
      return; // 系统取消时保留原选择。
    }
    await releaseShareItem(selectedShareItem.value); // 替换前释放上一次尚未发布的授权。
    if (shareDisposed) { // 清理异步期间也可能发生离页。
      await releaseShareItem(itemList[0]!); // 释放迟到授权。
      return; // 不写入已卸载组件。
    }
    selectedShareItem.value = itemList[0]!; // 展示可信名称、大小和目录标记。
  } catch (err) { // 扫描失败时保留旧选择供用户重试。
    showMessage(err instanceof Error ? err.message : '选择共享文件失败', 'error'); // 使用统一错误提示。
  } finally { // 成功、取消和异常均解锁。
    shareLoading.value = false; // 恢复按钮。
  }
}

/** 离开文件中心时释放未提交的授权，不取消已经持久化的共享，无返回值。 */
onBeforeUnmount(() => {
  shareDisposed = true; // 标记原生对话框迟到结果不可继续使用。
  void releaseShareItem(selectedShareItem.value); // 原文件始终保留。
});

// 过滤后的局域网共享列表（FILE-10）。
const visibleShares = computed<LanFileShare[]>(() => {
  const q = searchKeyword.value.trim().toLowerCase(); // 规范化关键词。
  return props.shareList.filter((item) => { // 依次按发布者与名称过滤。
    if (props.shareOwnerFilter && item.ownerDeviceId !== props.shareOwnerFilter) { // 按指定联系人过滤。
      return false; // 排除。
    }
    if (!q) { // 无搜索词通过。
      return true;
    }
    return item.name.toLowerCase().includes(q) || item.ownerName.toLowerCase().includes(q); // 匹配名称或发布者。
  });
});

/** 发布已选择的真实资源；无参数，返回完成 Promise，失败保留选择，成功后清空并释放临时授权。 */
async function handlePublishShare(): Promise<void> {
  const item = selectedShareItem.value; // 固定本次提交的授权摘要。
  if (!item || shareLoading.value) { // 未选择或正在操作时不提交。
    return; // 终止发布。
  }
  shareLoading.value = true; // 阻止重复发布或中途替换。
  try { // 父级负责 API、列表刷新与错误提示。
    if (await props.onCreateShare({ ...shareForm.value, sourceToken: item.sourceToken })) { // 只提交授权和用户配置。
      selectedShareItem.value = null; // 成功后回到待选择状态。
      await releaseShareItem(item); // 共享来源已在服务端持久化，可释放短期令牌。
    }
  } finally { // 请求失败也允许重新选择或重试。
    shareLoading.value = false; // 恢复操作状态。
  }
}

// 按文件名搜索关键词（FILE-08）。
const searchKeyword = ref(''); // 默认为空。

// 已展开查看相对路径明细的文件夹任务 ID 集合（FILE-02）。
const expandedManifestIds = ref<Set<string>>(new Set()); // 默认收起。

// 过滤后的可见传输任务列表。
const visibleTransfers = computed<LanFileTransfer[]>(() => {
  const q = searchKeyword.value.trim().toLowerCase(); // 规范化关键词。
  return props.transferList.filter((item) => { // 依次匹配分类和文件名。
    if (activeCategory.value === 'favorited') { // 收藏分类。
      if (!item.favorited) { // 未收藏则过滤。
        return false; // 排除。
      }
    } else if (activeCategory.value !== 'all' && item.status !== activeCategory.value) { // 状态分类精确匹配。
      return false; // 排除。
    }
    if (!q) { // 无搜索词直接通过。
      return true; // 显示。
    }
    return item.name.toLowerCase().includes(q) || item.peerName.toLowerCase().includes(q); // 匹配文件名或对方姓名。
  });
});

/**
 * 计算单条任务的完成百分比（0~100）。
 * @param item 传输任务对象。
 * @returns 整数百分比。
 */
function calcProgressPercent(item: LanFileTransfer): number {
  if (item.status === 'completed') { // 已完成固定 100%。
    return 100; // 100%。
  }
  if (item.totalBytes <= 0) { // 空文件防除零。
    return 0; // 0%。
  }
  return Math.min(100, Math.round((item.transferredBytes * 100) / item.totalBytes)); // 取整百分比。
}

/**
 * 切换文件夹子文件明细的展开/收起状态（FILE-02）。
 * @param id 任务 ID。
 */
function handleToggleManifest(id: string): void {
  const next = new Set(expandedManifestIds.value); // 复制集合。
  if (next.has(id)) { // 收起。
    next.delete(id);
  } else { // 展开。
    next.add(id);
  }
  expandedManifestIds.value = next; // 更新状态。
}

/**
 * 已完成任务点击“打开目录”时调用系统文件管理器定位文件（FILE-03）。
 * @param item 已完成任务。
 */
function handleShowSaveLocation(item: LanFileTransfer): void {
  void openTransferDirectory(item.id); // 复用受限宿主桥，失败由业务方法统一提示。
}
</script>

<template>
  <section class="lan-files-page" aria-label="局域网文件中心">
    <!-- 左侧传输状态分类栏 -->
    <aside class="lan-files-nav" aria-label="文件传输分类">
      <div class="lan-files-nav-title">文件中心</div>
      <button
        type="button"
        :class="['lan-files-nav-btn', { 'is-active': activeCategory === 'all' }]"
        @click="activeCategory = 'all'"
      >
        <span>全部传输</span>
        <span class="lan-files-count">{{ transferList.length }}</span>
      </button>
      <button
        type="button"
        :class="['lan-files-nav-btn', { 'is-active': activeCategory === 'pending_accept' }]"
        @click="activeCategory = 'pending_accept'"
      >
        <span>待接收</span>
        <span class="lan-files-count">{{ pendingAcceptCount }}</span>
      </button>
      <button
        type="button"
        :class="['lan-files-nav-btn', { 'is-active': activeCategory === 'transferring' }]"
        @click="activeCategory = 'transferring'"
      >
        <span>传输中</span>
      </button>
      <button
        type="button"
        :class="['lan-files-nav-btn', { 'is-active': activeCategory === 'paused' }]"
        @click="activeCategory = 'paused'"
      >
        <span>已暂停</span>
      </button>
      <button
        type="button"
        :class="['lan-files-nav-btn', { 'is-active': activeCategory === 'completed' }]"
        @click="activeCategory = 'completed'"
      >
        <span>已完成</span>
      </button>
      <button
        type="button"
        :class="['lan-files-nav-btn', { 'is-active': activeCategory === 'failed' }]"
        @click="activeCategory = 'failed'"
      >
        <span>失败</span>
      </button>
      <button
        type="button"
        :class="['lan-files-nav-btn', { 'is-active': activeCategory === 'favorited' }]"
        @click="activeCategory = 'favorited'"
      >
        <span>已收藏</span>
      </button>
      <button
        type="button"
        :class="['lan-files-nav-btn', { 'is-active': activeCategory === 'shares' || Boolean(shareOwnerFilter) }]"
        @click="activeCategory = 'shares'"
      >
        <span>局域网共享</span>
        <span class="lan-files-count">{{ shareList.length }}</span>
      </button>
    </aside>
    <!-- 拖动边界与左侧菜单同步显示。 -->
    <SidebarResize />

    <!-- 右侧传输队列主列表 -->
    <div class="lan-files-main">
      <header class="lan-files-header">
        <div class="lan-files-search-box">
          <Search :size="14" class="lan-search-icon" />
          <input
            v-model="searchKeyword"
            type="search"
            class="lan-files-search-input"
            placeholder="按文件名或对方姓名检索传输记录…"
            aria-label="搜索传输文件"
          />
        </div>
        <div class="lan-files-header-actions">
          <ActionButton
            v-if="pendingAcceptCount > 0"
            type="button"
            class="is-primary"
            @click="emit('accept-all')"
          >
            <CheckCheck :size="14" />
            <span>全部接收（{{ pendingAcceptCount }}）</span>
          </ActionButton>
        </div>
      </header>

      <div class="lan-files-list">
        <!-- 局域网共享视图（FILE-09 / FILE-10 / E2E-05） -->
        <template v-if="activeCategory === 'shares' || Boolean(shareOwnerFilter)">
          <div class="lan-xfer-card">
            <div class="lan-xfer-name-row">
              <Share2 :size="15" />
              <strong>发布局域网共享</strong>
              <ActionButton v-if="shareOwnerFilter" type="button" @click="emit('clear-share-filter')">
                清除人员过滤
              </ActionButton>
            </div>
            <div class="lan-xfer-actions">
              <!-- 共享必须使用原生选择器授权，名称与大小只读，不能手输虚构资源。 -->
              <ActionButton
                :disabled="shareLoading || !desktopAvailable"
                @click="handleChooseShare(false)"
              >
                <FileText :size="16" />选择文件
              </ActionButton>
              <ActionButton
                :disabled="shareLoading || !desktopAvailable"
                @click="handleChooseShare(true)"
              >
                <Folder :size="16" />选择目录
              </ActionButton>
              <span v-if="selectedShareItem" class="lan-xfer-meta">
                <component :is="selectedShareItem.isFolder ? Folder : FileText" :size="16" />
                {{ selectedShareItem.name }} · {{ formatByteSize(selectedShareItem.totalBytes) }}
              </span>
              <span v-else class="lan-xfer-meta">请选择要共享的文件或目录</span>
              <select v-model="shareForm.scope" class="lan-files-search-input" style="max-width: 140px">
                <option value="all">全部同事</option>
                <option value="starred">仅星标联系人</option>
                <option value="selected">指定人员</option>
              </select>
              <select v-model.number="shareForm.expireHours" class="lan-files-search-input" style="max-width: 130px">
                <option :value="24">24 小时有效</option>
                <option :value="72">3 天有效</option>
                <option :value="0">长期有效</option>
              </select>
              <ActionButton
                type="button"
                class="is-primary"
                :disabled="shareLoading || !selectedShareItem"
                @click="handlePublishShare"
              >发布共享</ActionButton>
            </div>
          </div>

          <div v-if="visibleShares.length === 0" class="lan-files-empty">
            暂无符合条件的局域网共享资源
          </div>
          <article v-for="share in visibleShares" :key="share.id" class="lan-xfer-card">
            <div class="lan-xfer-top">
              <span class="lan-xfer-icon"><Share2 :size="18" /></span>
              <div class="lan-xfer-info">
                <div class="lan-xfer-name-row">
                  <strong class="lan-xfer-name">{{ share.name }}</strong>
                  <span class="lan-xfer-status">{{ share.scope === 'all' ? '全员可见' : share.scope === 'starred' ? '仅星标' : '指定范围' }}</span>
                </div>
                <div class="lan-xfer-meta">
                  <span>发布者：{{ share.ownerName }}</span>
                  <span>· {{ formatByteSize(share.totalBytes) }}</span>
                  <span>· {{ share.expiresAt ? '限时共享' : '长期有效' }}</span>
                </div>
              </div>
              <div class="lan-xfer-actions">
                <ActionButton
                  v-if="share.ownerDeviceId === selfDeviceId"
                  type="button"
                  class="is-danger"
                  @click="emit('revoke-share', share.id)"
                >
                  <Trash2 :size="13" />
                  <span>撤销共享</span>
                </ActionButton>
                <ActionButton
                  type="button"
                  class="is-primary"
                  @click="emit('download-share', share.id)"
                >
                  <Download :size="13" />
                  <span>下载</span>
                </ActionButton>
              </div>
            </div>
          </article>
        </template>

        <template v-else>
        <div v-if="visibleTransfers.length === 0" class="lan-files-empty">
          {{ searchKeyword.trim() ? '没有匹配的文件传输记录' : '当前分类暂无传输记录，可在消息窗口点击「＋」发送文件或文件夹' }}
        </div>
        <article v-for="item in visibleTransfers" :key="item.id" class="lan-xfer-card">
          <div class="lan-xfer-top">
            <span class="lan-xfer-icon">
              <Folder v-if="item.isFolder" :size="20" />
              <FileText v-else :size="20" />
            </span>
            <div class="lan-xfer-info">
              <div class="lan-xfer-name-row">
                <strong class="lan-xfer-name">{{ item.name }}</strong>
                <span :class="['lan-xfer-status', `is-${item.status}`]">
                  {{ formatTransferStatusLabel(item) }}
                </span>
              </div>
              <div class="lan-xfer-meta">
                <span class="lan-xfer-dir">
                  <ArrowUpRight v-if="item.direction === 'send'" :size="12" />
                  <ArrowDownLeft v-else :size="12" />
                  {{ item.direction === 'send' ? '发送给' : '来自' }} {{ item.peerName }}
                </span>
                <span>· {{ formatByteSize(item.transferredBytes) }} / {{ formatByteSize(item.totalBytes) }}（{{ calcProgressPercent(item) }}%）</span>
                <!-- 与聊天卡片读取同一个速度样本，等待接收和暂停期间不展示实时速度。 -->
                <span v-if="item.status === 'transferring' && !isWaitingPeerAccept(item)">· {{ formatByteSize(transferSpeedMap[item.id] ?? 0) }}/s</span>
                <span v-if="item.isFolder && item.manifest.length > 0">· 共 {{ item.manifest.length }} 个文件</span>
                <span v-if="isWaitingPeerAccept(item)">· 等待对方点击「接收」</span>
              </div>
              <div v-if="item.errorMessage" class="lan-xfer-error">{{ item.errorMessage }}</div>
            </div>
            <button
              type="button"
              :class="['lan-fav-btn', { 'is-fav': item.favorited }]"
              :title="item.favorited ? '取消收藏' : '收藏此记录'"
              @click="emit('action', item.id, 'toggle_favorite')"
            >
              <Star :size="15" />
            </button>
          </div>

          <div class="lan-xfer-progress-track">
            <div class="lan-xfer-progress-fill" :style="{ width: `${calcProgressPercent(item)}%` }" />
          </div>

          <!-- 文件夹子文件相对路径明细展开区（FILE-02） -->
          <div v-if="item.isFolder && item.manifest.length > 0" class="lan-manifest-box">
            <button type="button" class="lan-manifest-toggle" @click="handleToggleManifest(item.id)">
              <ChevronDown v-if="expandedManifestIds.has(item.id)" :size="13" />
              <ChevronRight v-else :size="13" />
              <span>{{ expandedManifestIds.has(item.id) ? '收起目录明细' : `查看目录明细（${item.manifest.length} 项）` }}</span>
            </button>
            <ul v-if="expandedManifestIds.has(item.id)" class="lan-manifest-list">
              <li v-for="entry in item.manifest" :key="entry.relativePath" class="lan-manifest-row">
                <span class="lan-manifest-path">{{ entry.relativePath }}</span>
                <span class="lan-manifest-size">{{ formatByteSize(entry.sizeBytes) }}</span>
              </li>
            </ul>
          </div>

          <!-- 按文件状态表精确展示的操作按钮组 -->
          <div class="lan-xfer-actions">
            <!-- 历史任务只查看，不进入新引擎；完成记录仍可打开保存位置。 -->
            <span v-if="item.fileProto !== 2 && item.status !== 'completed'">旧版任务，请重新选择文件发送</span>
            <template v-else-if="item.status === 'pending_accept'">
              <ActionButton type="button" class="is-primary" @click="emit('accept', item.id)">接收</ActionButton>
              <ActionButton type="button" @click="emit('save-as', item)">另存为</ActionButton>
              <ActionButton type="button" class="is-danger" @click="emit('action', item.id, 'reject')">拒绝</ActionButton>
            </template>
            <template v-else-if="item.status === 'transferring'">
              <ActionButton type="button" @click="emit('action', item.id, 'pause')">
                <Pause :size="13" />
                <span>暂停</span>
              </ActionButton>
              <ActionButton type="button" class="is-danger" @click="emit('action', item.id, 'cancel')">
                <X :size="13" />
                <span>取消</span>
              </ActionButton>
            </template>
            <template v-else-if="item.status === 'paused'">
              <ActionButton type="button" class="is-primary" @click="emit('action', item.id, 'resume')">
                <Play :size="13" />
                <span>继续</span>
              </ActionButton>
              <ActionButton type="button" class="is-danger" @click="emit('action', item.id, 'cancel')">取消</ActionButton>
            </template>
            <template v-else-if="item.status === 'failed'">
              <!-- 失败后可重新选目标，保留已经收齐的临时内容。 -->
              <ActionButton v-if="item.direction === 'receive' || item.conversationId === 'assistant:self'" type="button" @click="emit('save-as', item)">另存为</ActionButton>
              <ActionButton type="button" class="is-primary" @click="emit('action', item.id, 'retry')">
                <RotateCcw :size="13" />
                <span>从断点重试</span>
              </ActionButton>
              <ActionButton type="button" class="is-danger" @click="emit('action', item.id, 'cancel')">取消</ActionButton>
            </template>
            <template v-else-if="item.status === 'waiting_online'">
              <ActionButton type="button" class="is-danger" @click="emit('action', item.id, 'cancel')">取消</ActionButton>
            </template>
            <template v-else-if="item.status === 'cancelled'">
              <ActionButton type="button" @click="emit('action', item.id, 'retry')">
                <RotateCcw :size="13" />
                <span>重新开始</span>
              </ActionButton>
            </template>
            <template v-else-if="item.status === 'completed'">
              <ActionButton type="button" @click="handleShowSaveLocation(item)">
                <FolderOpen :size="13" />
                <span>打开目录</span>
              </ActionButton>
            </template>
          </div>
        </article>
        </template>
      </div>
    </div>
  </section>
</template>

<style scoped>
.lan-files-page {
  display: flex;
  height: 100%;
  width: 100%;
  background-color: var(--bg-page);
  color: var(--text-primary);
  overflow: hidden;
}

.lan-files-nav {
  width: var(--sidebar-width, 284px); /* 使用统一的可拖动宽度。 */
  flex-shrink: 0;
  border-right: 1px solid var(--border-color);
  background-color: var(--bg-sidebar);
  padding: 16px 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.lan-files-nav-title {
  font-size: 16px;
  font-weight: 600;
  padding: 4px 10px 12px;
}

.lan-files-nav-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 13px;
  cursor: pointer;
}

.lan-files-nav-btn:hover {
  background-color: var(--bg-hover);
  color: var(--text-primary);
}

.lan-files-nav-btn.is-active {
  background-color: var(--bg-active);
  color: var(--brand-primary);
  font-weight: 600;
}

.lan-files-count {
  font-size: 11px;
  color: var(--text-muted);
}

.lan-files-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  height: 100%;
}

.lan-files-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 20px;
  border-bottom: 1px solid var(--border-color);
  flex-wrap: wrap;
}

.lan-files-search-box {
  position: relative;
  display: flex;
  align-items: center;
  flex: 1;
  max-width: 380px;
}

.lan-search-icon {
  position: absolute;
  left: 10px;
  color: var(--text-muted);
  pointer-events: none;
}

.lan-files-search-input {
  width: 100%;
  padding: 7px 10px 7px 30px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background-color: var(--bg-surface);
  color: var(--text-primary);
  font-size: 13px;
  outline: none;
}

.lan-files-search-input:focus {
  border-color: var(--brand-primary);
}

.lan-files-list {
  flex: 1;
  overflow-y: auto;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.lan-files-empty {
  text-align: center;
  padding: 40px 16px;
  color: var(--text-muted);
  font-size: 13px;
}

.lan-xfer-card {
  padding: 14px 16px;
  border-radius: 10px;
  border: 1px solid var(--border-color);
  background-color: var(--bg-surface);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.lan-xfer-top {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.lan-xfer-icon {
  width: 38px;
  height: 38px;
  border-radius: 8px;
  background-color: var(--bg-sidebar);
  color: var(--brand-primary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.lan-xfer-info {
  flex: 1;
  min-width: 0;
}

.lan-xfer-name-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.lan-xfer-name {
  font-size: 14px;
  font-weight: 600;
  word-break: break-all;
}

.lan-xfer-status {
  font-size: 11px;
  padding: 2px 7px;
  border-radius: 999px;
  background-color: var(--bg-sidebar);
  color: var(--text-secondary);
}

.lan-xfer-status.is-completed {
  color: var(--success-color);
}

.lan-xfer-status.is-failed,
.lan-xfer-status.is-rejected {
  color: var(--danger-color);
}

.lan-xfer-status.is-transferring {
  color: var(--brand-primary);
}

.lan-xfer-status.is-waiting_online,
.lan-xfer-status.is-paused {
  color: var(--warning-color);
}

.lan-xfer-meta {
  margin-top: 4px;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--text-secondary);
}

.lan-xfer-dir {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.lan-xfer-error {
  margin-top: 4px;
  font-size: 12px;
  color: var(--danger-color);
}

.lan-fav-btn {
  border: none;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  padding: 4px;
}

.lan-fav-btn.is-fav {
  color: var(--warning-color);
}

.lan-xfer-progress-track {
  height: 6px;
  border-radius: 999px;
  background-color: var(--bg-sidebar);
  overflow: hidden;
}

.lan-xfer-progress-fill {
  height: 100%;
  background-color: var(--brand-primary);
  transition: width 180ms ease;
}

.lan-manifest-box {
  background-color: var(--bg-sidebar);
  border-radius: 6px;
  padding: 6px 10px;
}

.lan-manifest-toggle {
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  padding: 0;
}

.lan-manifest-list {
  margin: 6px 0 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.lan-manifest-row {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  font-size: 11.5px;
  color: var(--text-secondary);
}

.lan-manifest-path {
  word-break: break-all;
}

.lan-manifest-size {
  flex-shrink: 0;
  color: var(--text-muted);
}

.lan-xfer-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
</style>
