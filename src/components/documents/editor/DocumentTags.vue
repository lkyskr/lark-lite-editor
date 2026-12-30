<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'; // 管理当前弹窗的焦点、加载和筛选状态。
import { getFolderOptions } from '../../../features/documents/folderOptions'; // 使用完整路径区分重名目录。
import type { DocItem } from '../../../types/document'; // 复用目录已加载的文档元数据。
import { fetchDocumentTags, submitDocumentTag } from '../../../features/documents/api'; // 仅按单个标签写入。
import ActionButton from '../../common/ActionButton.vue'; // 复用原生按钮的键盘行为。

/** 弹窗操作的目标和筛选范围，均来自当前工作区。 */
const props = defineProps<{
  source: DocItem; // 编辑标签的当前文档。
  documentList: DocItem[]; // 工作区内有效的目录与文档元数据。
}>();

/** 由工作区负责卸载或打开所选文档。 */
const emit = defineEmits<{
  (event: 'close'): void; // 用户关闭，无返回值。
  (event: 'open', id: string): void; // 打开编号 id 指向的文档，无返回值。
}>();

const MAX_TAG_LENGTH = 40; // 与服务端一致，限制输入的 UTF-16 码元数。
const dialogRef = ref<HTMLDialogElement | null>(null); // 持有当前原生弹窗以控制模态层。
const inputRef = ref<HTMLInputElement | null>(null); // 在异步加载完成后聚焦标签输入框。
const controller = new AbortController(); // 关闭时取消尚未结束的标签读取，不取消已经提交的写操作。
const tagMap = ref(new Map<string, Set<string>>()); // 按文档编号索引标签，避免每次组合筛选遍历全部关联。
const tagLoading = ref(true); // 首次获取或重试读取期间禁用编辑。
const submitLoading = ref(false); // 同一时刻只允许变更一条关联。
const loadFailed = ref(false); // 读取失败时提供重试，避免空列表误导用户。
const errorMessage = ref(''); // 记录本次写入失败的原因，保留输入以便重试。
const newTag = ref(''); // 当前文档待添加的标签名称。
const filterForm = ref({ // 本次打开期间的组合筛选条件，不写入文档。
  selectedTagList: [] as string[], // 多选标签取交集，空数组表示不限。
  selectedFolderId: '' as string | null, // 空字符串表示全部，null 表示根目录，其他值表示直属目录编号。
  since: '', // 本地日期字符串，包含选中日期当天，留空不限时间。
});

/** 无参派生当前文档的标签集合，未添加时返回空集合。 */
const currentTags = computed(() => {
  return tagMap.value.get(props.source.id) ?? new Set<string>(); // 不为没有标签的文档创建永久记录。
});

/** 无参派生筛选选项，返回去重并排序的全部可见标签。 */
const tagOptions = computed(() => {
  const names = new Set<string>(); // 合并不同文档上的同名标签。
  for (const tags of tagMap.value.values()) { // tags 为单篇文档上的标签集合。
    for (const name of tags) { // name 为服务端确认过的单个标签。
      names.add(name); // 同名只展示一次。
    }
  }
  return Array.from(names).sort(); // 使用稳定顺序展示所有名称。
});

/** 无参返回可用文件夹选项，仅使用目录节点，不读取正文。 */
const folderOptions = computed(() => {
  return getFolderOptions(props.documentList); // 按文档编号匹配，路径只用于展示。
});

/** 无参返回符合目录、更新时间和全部选中标签的文档，按更新时间倒序排列。 */
const resultList = computed(() => {
  const { selectedFolderId, since, selectedTagList } = filterForm.value; // 目标直属目录、时间下限和必需标签。
  const start = since ? new Date(since + 'T00:00:00').getTime() : 0; // 按本地零点换算毫秒，避免 UTC 偏移。
  /** item 为待检查节点，返回其是否同时满足全部条件，不改动目录顺序。 */
  const matchingList = props.documentList.filter((item) => {
    if (item.isFolder || item.deletedAt || item.updatedAt < start) { // 不展示目录、已删除记录和过早更新的文档。
      return false; // 提前跳过不符合时间范围的节点。
    }
    if (selectedFolderId !== '' && item.parentId !== selectedFolderId) { // 指定目录时只查询其直属文档。
      return false; // 根目录用 null 精确匹配。
    }
    const tags = tagMap.value.get(item.id); // 读取当前文档关联的标签集合。
    /** name 为必需标签，返回当前文档是否含有它。 */
    return selectedTagList.every((name) => {
      return tags?.has(name) ?? false; // 缺少任意选中标签就排除，未选标签时全部通过。
    });
  });
  /** left 与 right 为待比较的文档，返回更新时间毫秒差，将较新的排在前面。 */
  return matchingList.sort((left, right) => {
    return right.updatedAt - left.updatedAt; // 只重排筛选产生的新列表。
  });
});

/** 无参异步读取全部关联，成功替换索引，失败留在窗口重试，关闭时静默取消。 */
async function handleLoad(): Promise<void> {
  tagLoading.value = true; // 避免重试期间重复提交。
  loadFailed.value = false; // 清除上次加载失败状态。
  try { // 构建完整索引后再更新视图。
    const tagList = await fetchDocumentTags(controller.signal); // 获取当前库有效标签。
    const index = new Map<string, Set<string>>(); // 临时索引，避免逐条触发界面更新。
    for (const link of tagList) { // link 表示一条文档标签关联。
      const tags = index.get(link.documentId) ?? new Set<string>(); // 按文档合并关联。
      tags.add(link.name); // 去重当前名称。
      index.set(link.documentId, tags); // 记录该文档的标签集合。
    }
    tagMap.value = index; // 展示加载完成的索引。
  } catch { // 关闭时的主动取消不展示错误。
    loadFailed.value = !controller.signal.aborted; // 保留重试入口。
  } finally { // 请求结束。
    tagLoading.value = false; // 解除读取锁。
    await nextTick(); // 等待条件渲染挂载输入框，读取失败时没有输入框。
    inputRef.value?.focus(); // 打开后可直接输入首个标签。
  }
}

/** 按 name 和目标状态 enabled 更新当前文档，返回操作完成的承诺，失败保留本地输入与原有关联。 */
async function handleTag(name: string, enabled: boolean): Promise<void> {
  if (!name.trim() || submitLoading.value) { // 空白和重复提交不发送请求。
    return; // 等待有效输入。
  }
  submitLoading.value = true; // 锁定本次提交。
  errorMessage.value = ''; // 清除旧错误。
  try { // 只在服务端确认后更新索引。
    const link = await submitDocumentTag({ // 绑定提交时的文档编号和标签。
      documentId: props.source.id, // 不使用活动选区推断文档。
      name, // 服务端统一移除首尾空格。
      enabled, // 添加或移除，不影响其他关联。
    });
    const tags = tagMap.value.get(link.documentId) ?? new Set<string>(); // 取得服务端确认的目标集合。
    if (link.enabled) { // 新增或重复添加均使用集合去重。
      tags.add(link.name); // 登记规范化名称。
      tagMap.value.set(link.documentId, tags); // 使首次添加也能在当前文档上展示。
      newTag.value = ''; // 成功后清空输入。
    } else { // 从当前文档移除标签。
      tags.delete(link.name); // 保留其余文档上的同名标签。
      if (!tagOptions.value.includes(link.name)) { // 最后一个关联消失时同步移除不可见的筛选条件。
        /** item 为选中名称，返回是否应保留在筛选条件中。 */
        filterForm.value.selectedTagList = filterForm.value.selectedTagList.filter((item) => {
          return item !== link.name; // 不影响其他选中的标签。
        });
      }
    }
  } catch (error) { // 请求失败不做乐观移除。
    errorMessage.value = error instanceof Error ? error.message : '标签保存失败，请重试'; // 在窗口内反馈错误。
  } finally { // 无论结果如何都允许后续操作。
    submitLoading.value = false; // 释放提交锁。
  }
}

/** 无参挂载回调，打开原生模态窗口并启动加载，无返回值。 */
onMounted(() => {
  dialogRef.value?.showModal(); // 由浏览器限制焦点并处理 Escape。
  void handleLoad(); // 异常由读取函数在当前窗口处理。
});

/** 无参卸载回调，释放未完成的读取与原生模态层，无返回值。 */
onBeforeUnmount(() => {
  controller.abort(); // 禁止关闭后继续等待旧读取。
  dialogRef.value?.close(); // 让浏览器恢复入口焦点。
});
</script>

<template>
  <!-- 文档标签和筛选器共用一个按需挂载的模态窗口。 -->
  <dialog
    ref="dialogRef"
    class="app-dialog document-tags"
    aria-labelledby="tag-title"
    @cancel.prevent="!submitLoading && emit('close')"
  >
    <!-- 标明添加和移除标签所针对的文档。 -->
    <h2 id="tag-title">标签与筛选</h2>
    <p class="lark-modal-desc">当前文档 · {{ source.title || '无标题文档' }}</p>
    <!-- 读取失败时保留重试，不显示误导性的空标签。 -->
    <p v-if="tagLoading" role="status">正在读取标签…</p>
    <ActionButton v-else-if="loadFailed" @click="handleLoad">读取失败，点击重试</ActionButton>
    <template v-else>
      <!-- 原生表单支持回车添加，输入名称可复用现有标签。 -->
      <form class="tag-line" @submit.prevent="handleTag(newTag, true)">
        <input
          ref="inputRef"
          v-model="newTag"
          class="app-dialog-input"
          aria-label="标签名称"
          placeholder="输入标签名称"
          :maxlength="MAX_TAG_LENGTH"
          :disabled="submitLoading"
          list="known-tags"
          required
        />
        <!-- 提供已有标签的键盘补全。 -->
        <datalist id="known-tags">
          <option v-for="name in tagOptions" :key="name" :value="name" />
        </datalist>
        <button
          class="topbar-action-btn is-primary"
          type="submit"
          :disabled="submitLoading || !newTag.trim()"
        >
          添加
        </button>
      </form>
      <!-- 只移除当前文档的关联。 -->
      <div class="tag-line">
        <button
          v-for="name in currentTags"
          :key="name"
          type="button"
          class="tag-remove"
          :disabled="submitLoading"
          :aria-label="'从当前文档移除标签 ' + name"
          @click="handleTag(name, false)"
        >
          {{ name }} ×
        </button>
      </div>
      <p v-if="errorMessage" role="alert">{{ errorMessage }}</p>
      <!-- 两个原生控件在模态层内保留桌面与移动端选择行为。 -->
      <div class="tag-line">
        <label>
          所在目录
          <select v-model="filterForm.selectedFolderId" class="app-dialog-input">
            <option value="">全部目录</option>
            <option :value="null">根目录</option>
            <option v-for="folder in folderOptions" :key="folder.value" :value="folder.value">
              {{ folder.label }}
            </option>
          </select>
        </label>
        <label>
          更新起始日期
          <input v-model="filterForm.since" class="app-dialog-input" type="date" />
        </label>
      </div>
      <!-- 多选标签取交集，不选则不限。 -->
      <fieldset v-if="tagOptions.length">
        <legend>同时包含以下标签</legend>
        <label v-for="name in tagOptions" :key="name">
          <input v-model="filterForm.selectedTagList" type="checkbox" :value="name" />
          {{ name }}
        </label>
      </fieldset>
      <!-- 直接打开筛选命中的文档，复用工作区保存与切换流程。 -->
      <p role="status">找到 {{ resultList.length }} 篇文档</p>
      <div class="tag-results">
        <button
          v-for="item in resultList"
          :key="item.id"
          type="button"
          :disabled="submitLoading"
          @click="emit('open', item.id)"
        >
          <span>{{ item.icon }} {{ item.title || '无标题文档' }}</span>
          <time>{{ new Date(item.updatedAt).toLocaleDateString() }}</time>
        </button>
      </div>
    </template>
    <!-- 写入期间等待服务器确认，避免提前卸载丢失错误提示。 -->
    <div class="app-dialog-actions">
      <ActionButton :disabled="submitLoading" @click="emit('close')">关闭</ActionButton>
    </div>
  </dialog>
</template>

<style scoped>
.document-tags { /* 使用统一弹窗外观，适当加宽以显示目录与日期。 */
  width: min(540px, calc(100vw - 32px)); /* 两侧保留安全边距。 */
  font-size: 14px; /* 统一标签与表单正文大小。 */
  overflow-wrap: anywhere; /* 长标签和标题不撑破弹窗。 */
}

.document-tags h2 { /* 对齐模板库标题层级。 */
  font-size: 18px; /* 保持紧凑标题。 */
}

.tag-line { /* 让添加和筛选控件在窄屏自然换行。 */
  display: flex; /* 同行排列相关操作。 */
  gap: 8px; /* 预留焦点轮廓。 */
  flex-wrap: wrap; /* 宽度不足时换行。 */
  margin-block: 12px; /* 区分操作组。 */
}

.tag-line > input { /* 添加框与提交按钮共享一行。 */
  flex: 1 1 120px; /* 优先撑满可用宽度。 */
  min-width: 0; /* 在小窗口内允许收缩。 */
}

.tag-line > label { /* 目录和日期控件均分行宽。 */
  flex: 1 1 170px; /* 极窄视口按控件分行。 */
  min-width: 0; /* 长目录名不影响布局。 */
}

.tag-remove { /* 当前文档已有标签的移除按钮。 */
  border: none; /* 使用浅色底区分标签。 */
  border-radius: 6px; /* 呼应工作区按钮圆角。 */
  padding: 5px 8px; /* 提供可点击区域。 */
  background: var(--bg-active); /* 使用主题选中色。 */
  color: var(--brand-primary); /* 标出可操作标签。 */
  cursor: pointer; /* 提示可移除。 */
}

fieldset { /* 聚合同一组复选项。 */
  border: 1px solid var(--border-color); /* 使用主题分割线。 */
  border-radius: 8px; /* 与输入框圆角一致。 */
  padding: 10px; /* 为标签留出间隔。 */
  margin-bottom: 12px; /* 与结果数分开。 */
  min-width: 0; /* 避免长标签造成横向滚动。 */
}

fieldset label { /* 标签名与复选框形成一个点击目标。 */
  display: inline-block; /* 允许整组换行。 */
  margin-right: 12px; /* 分隔相邻标签。 */
  cursor: pointer; /* 点击文字也可筛选。 */
}

.tag-results { /* 将结果滚动限制在窗口内部。 */
  max-height: 30vh; /* 保留上方筛选空间。 */
  overflow-y: auto; /* 长列表可滚动。 */
  padding: 5px; /* 为焦点轮廓留出空间。 */
}

.tag-results button { /* 左侧展示标题，右侧展示更新时间。 */
  display: flex; /* 对齐两列。 */
  justify-content: space-between; /* 日期靠右。 */
  width: 100%; /* 整行可点击。 */
  gap: 8px; /* 避免标题紧贴日期。 */
  padding: 8px; /* 保持操作高度。 */
  border: none; /* 结果行不显示原生边框。 */
  background: var(--bg-surface); /* 继承弹窗底色。 */
  color: var(--text-primary); /* 遵循当前主题。 */
  text-align: left; /* 长标题换行后仍靠左。 */
  cursor: pointer; /* 提示可打开文档。 */
}

.tag-results button:hover { /* 提示当前鼠标目标。 */
  background: var(--bg-hover); /* 使用主题悬停色。 */
}

.tag-results time { /* 日期作为次要信息。 */
  white-space: nowrap; /* 避免日期断行。 */
  color: var(--text-secondary); /* 与标题形成层级。 */
}
</style>
