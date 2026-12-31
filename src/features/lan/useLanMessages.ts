/** 局域网消息与会话状态管理 Hook：维护会话列表、未读汇总、独立草稿、消息流、检索定位与快捷操作（阶段 C）。 */
import { computed, ref } from 'vue'; // 引入响应式与计算属性工具。
import {
  clearConversationMessagesApi,
  deleteLocalLanMessageApi,
  fetchConversationMessagesApi,
  fetchLanConversationsApi,
  openDmConversationApi,
  recallLanMessageApi,
  searchLanMessagesApi,
  sendConversationMessageApi,
  toggleMessageFavoriteApi,
  toggleMessageLikeApi,
  updateLanConversationApi,
} from '@/api/lanApi'; // 引入消息与会话领域 API。
import type {
  LanConversation,
  LanMessage,
  LanMessageKind,
  LanMessageSearchHit,
  SendLanMessageReqParams,
} from '@/types/lan'; // 引入共享消息类型。
import { showConfirm } from '@/utils/ui/dialog'; // 引入统一样式确认框。
import { showMessage } from '@/utils/ui/message'; // 引入轻量消息提示胶囊。

/**
 * 创建局域网消息模块状态管理器。
 * @returns 会话列表、当前会话、消息流、草稿及全部交互方法。
 */
export function useLanMessages() {
  // 全部未隐藏会话列表（置顶与最近活动有序）。
  const conversationList = ref<LanConversation[]>([]); // 默认空列表。

  // 当前激活的会话编号。
  const activeConversationId = ref(''); // 初始为空。

  // 当前激活会话的消息列表。
  const currentMessageList = ref<LanMessage[]>([]); // 按本地递增 seq 升序。

  // 会话列表与消息加载态。
  const messagesLoading = ref(false); // 切换会话拉取历史时为 true。

  // 按会话编号隔离的本地草稿缓存（输入时零延迟，异步防抖落库 IN-04）。
  const draftMap = ref<Record<string, string>>({}); // conversationId -> 草稿文本。

  // 按会话编号记录的阅读滚动位置（MSG-11）。
  const scrollTopMap = ref<Record<string, number>>({}); // conversationId -> scrollTop。

  // 搜索定位需要高亮的目标消息编号（MSG-05）。
  const highlightMessageId = ref(''); // 命中后短暂高亮。

  // 草稿防抖持久化定时器字典。
  const draftSaveTimers = new Map<string, ReturnType<typeof setTimeout>>(); // 按会话独立防抖。

  // 当前激活的会话对象。
  const activeConversation = computed<LanConversation | null>(() => {
    if (!activeConversationId.value) { // 未选中返回空。
      return null; // 空态。
    }
    return conversationList.value.find((item) => item.id === activeConversationId.value) ?? null; // 查找当前会话。
  });

  // 一级应用栏消息总未读数（自动排除免打扰会话 MSG-02）。
  const totalUnreadCount = computed<number>(() => {
    return conversationList.value.reduce((sum, item) => { // 累加非免打扰会话未读数。
      return item.muted ? sum : sum + item.unreadCount; // 免打扰会话不计入总角标。
    }, 0);
  });

  /**
   * 对会话列表执行确定性排序（置顶区在前，同分区按最近活动倒序 MSG-03）。
   * @param list 待排序会话数组。
   * @returns 排序后的新数组。
   */
  function sortConversations(list: LanConversation[]): LanConversation[] {
    return [...list].sort((a, b) => { // 保持不可变排序。
      if (a.pinned !== b.pinned) { // 置顶区优先。
        return a.pinned ? -1 : 1; // 置顶在前。
      }
      if (a.lastMessageAt !== b.lastMessageAt) { // 按最近消息时间倒序。
        return b.lastMessageAt - a.lastMessageAt; // 最新在前。
      }
      return b.createdAt - a.createdAt; // 次级按创建时间稳定排序。
    });
  }

  /**
   * 显式更新本地会话列表并同步远端草稿到内存缓存。
   * @param nextList 最新会话数组。
   */
  function setConversationList(nextList: LanConversation[]): void {
    conversationList.value = sortConversations(nextList); // 排序更新。
    const nextDrafts = { ...draftMap.value }; // 合并草稿字典。
    for (const conv of nextList) { // 仅当本地尚无编辑态草稿时同步持久化草稿。
      if (nextDrafts[conv.id] === undefined) { // 初次加载同步。
        nextDrafts[conv.id] = conv.draft; // 回填持久化草稿。
      }
    }
    draftMap.value = nextDrafts; // 更新草稿映射。
  }

  /**
   * 初始化或刷新全部会话列表。
   */
  async function refreshConversations(): Promise<void> {
    try { // 拉取最新会话。
      const list = await fetchLanConversationsApi(); // 请求后端。
      setConversationList(list); // 更新状态。
      if (!activeConversationId.value && list.length > 0) { // 默认选中首条会话。
        await selectConversation(list[0].id); // 加载首条会话消息。
      }
    } catch (err) { // 静默记录避免阻塞主工作区。
      console.error('刷新会话列表失败:', err); // 调试日志。
    }
  }

  /**
   * 选中指定会话并拉取其聊天记录，同时清零未读数（MSG-02）。
   * @param conversationId 目标会话编号。
   * @param targetMessageId 可选需要定位高亮的历史消息编号（MSG-05）。
   */
  async function selectConversation(conversationId: string, targetMessageId = ''): Promise<void> {
    activeConversationId.value = conversationId; // 立即切换激活会话。
    highlightMessageId.value = targetMessageId; // 记录待高亮消息编号。
    messagesLoading.value = true; // 开启消息加载态。
    try { // 拉取消息历史并清零未读。
      const messages = await fetchConversationMessagesApi(conversationId); // 拉取消息。
      if (activeConversationId.value === conversationId) { // 防止快速切换时过期响应覆盖。
        currentMessageList.value = messages; // 更新消息列表。
      }
      const targetConv = conversationList.value.find((item) => item.id === conversationId); // 查找当前会话。
      if (targetConv && targetConv.unreadCount > 0) { // 有未读时自动清零。
        const updated = await updateLanConversationApi(conversationId, { unreadCount: 0 }); // 持久化清零。
        conversationList.value = sortConversations(
          conversationList.value.map((item) => (item.id === updated.id ? updated : item)),
        );
      }
    } catch (err) { // 异常处理。
      showMessage(err instanceof Error ? err.message : '加载聊天记录失败', 'error'); // 展示提示。
    } finally { // 释放加载态。
      if (activeConversationId.value === conversationId) { // 仅当前会话结束加载态。
        messagesLoading.value = false; // 关闭加载。
      }
    }
  }

  /**
   * 从通讯录发起或恢复与指定联系人的私聊会话（保留原历史 MSG-04）。
   * @param peerDeviceId 目标设备编号。
   */
  async function openDmWithDevice(peerDeviceId: string): Promise<void> {
    try { // 创建或恢复隐藏的私聊。
      const conv = await openDmConversationApi(peerDeviceId); // 调用后端。
      const exists = conversationList.value.some((item) => item.id === conv.id); // 检查是否已在列表。
      const merged = exists
        ? conversationList.value.map((item) => (item.id === conv.id ? conv : item))
        : [conv, ...conversationList.value];
      setConversationList(merged); // 更新列表。
      await selectConversation(conv.id); // 选中并加载历史。
    } catch (err) { // 异常处理。
      showMessage(err instanceof Error ? err.message : '发起私聊失败', 'error'); // 提示错误。
    }
  }

  /**
   * 更新指定会话的独立草稿并防抖持久化（IN-04）。
   * @param conversationId 会话编号。
   * @param text 最新草稿文本。
   */
  function setConversationDraft(conversationId: string, text: string): void {
    draftMap.value = { ...draftMap.value, [conversationId]: text }; // 立即更新内存草稿确保零延迟。
    conversationList.value = conversationList.value.map((item) => { // 同步列表草稿摘要。
      return item.id === conversationId ? { ...item, draft: text } : item; // 仅改当前会话。
    });
    const prevTimer = draftSaveTimers.get(conversationId); // 取消旧防抖定时器。
    if (prevTimer) { // 存在待发定时器。
      clearTimeout(prevTimer); // 清除旧定时。
    }
    const timer = setTimeout(() => { // 300ms 防抖写入 SQLite。
      draftSaveTimers.delete(conversationId); // 清理句柄。
      void updateLanConversationApi(conversationId, { draft: text }).catch(() => { // 持久化草稿。
        // 草稿后台同步失败不打扰用户输入。
      });
    }, 300);
    draftSaveTimers.set(conversationId, timer); // 登记新定时器。
  }

  /**
   * 记录指定会话的滚动条位置（MSG-11）。
   * @param conversationId 会话编号。
   * @param top 当前 scrollTop 像素值。
   */
  function setConversationScrollTop(conversationId: string, top: number): void {
    scrollTopMap.value = { ...scrollTopMap.value, [conversationId]: top }; // 记忆阅读位置。
  }

  /**
   * 在当前会话发送消息（自动清空当前会话草稿，不清空其他会话 IN-02 / IN-04）。
   * @param params 消息内容与元数据。
   * @returns 发送是否成功。
   */
  async function sendMessage(params: SendLanMessageReqParams): Promise<boolean> {
    const convId = activeConversationId.value; // 固定发送目标会话。
    if (!convId) { // 无激活会话。
      return false; // 忽略。
    }
    try { // 提交发送。
      const { message, conversation } = await sendConversationMessageApi(convId, params); // 写入 SQLite。
      const pendingTimer = draftSaveTimers.get(convId); // 若有待落库草稿定时器立即取消。
      if (pendingTimer) { // 防止旧草稿覆写清空状态。
        clearTimeout(pendingTimer); // 清除定时器。
        draftSaveTimers.delete(convId); // 删除句柄。
      }
      draftMap.value = { ...draftMap.value, [convId]: '' }; // 仅清空当前会话草稿。
      if (activeConversationId.value === convId) { // 追加到当前消息列表。
        currentMessageList.value = [...currentMessageList.value, message]; // 保持顺序。
      }
      conversationList.value = sortConversations( // 更新摘要与最近消息排序。
        conversationList.value.map((item) => (item.id === conversation.id ? conversation : item)),
      );
      return true; // 发送成功。
    } catch (err) { // 异常处理。
      showMessage(err instanceof Error ? err.message : '发送消息失败', 'error'); // 展示失败原因。
      return false; // 发送失败。
    }
  }

  /**
   * 更新会话置顶、免打扰、标为未读/已读或移除入口（MSG-02 / MSG-03 / MSG-04）。
   * @param conversationId 会话编号。
   * @param patch 更新补丁。
   */
  async function patchConversation(
    conversationId: string, // 目标会话编号。
    patch: Partial<Pick<LanConversation, 'pinned' | 'muted' | 'hidden' | 'unreadCount'>>, // 局部补丁。
  ): Promise<void> {
    try { // 提交持久化更新。
      const updated = await updateLanConversationApi(conversationId, patch); // 写入数据库。
      if (updated.hidden) { // 隐藏后从侧栏移除（不删除历史记录 MSG-04）。
        conversationList.value = conversationList.value.filter((item) => item.id !== conversationId); // 移除入口。
        if (activeConversationId.value === conversationId) { // 若移除了当前会话则切换到第一条。
          const next = conversationList.value[0]; // 候选会话。
          activeConversationId.value = next ? next.id : ''; // 切换目标。
          currentMessageList.value = []; // 清空当前消息区。
          if (next) { // 加载新会话消息。
            await selectConversation(next.id); // 加载历史。
          }
        }
        showMessage('已从会话列表移除（聊天记录已保留）', 'info'); // 提示保留历史。
        return; // 结束。
      }
      conversationList.value = sortConversations( // 更新并重排列表。
        conversationList.value.map((item) => (item.id === updated.id ? updated : item)),
      );
    } catch (err) { // 异常处理。
      showMessage(err instanceof Error ? err.message : '更新会话失败', 'error'); // 提示错误。
    }
  }

  /**
   * 确认后清空指定会话的本地聊天记录（保留文件队列 MSG-04）。
   * @param conversationId 目标会话编号。
   */
  async function clearConversationHistory(conversationId: string): Promise<void> {
    const confirmed = await showConfirm('确定要清空该会话的全部本地聊天记录吗？此操作不会删除文件中心中的传输任务。'); // 二次确认。
    if (!confirmed) { // 取消不改数据。
      return; // 终止。
    }
    try { // 执行清空。
      await clearConversationMessagesApi(conversationId); // 调用后端。
      if (activeConversationId.value === conversationId) { // 清空当前视图。
        currentMessageList.value = []; // 重置消息列表。
      }
      conversationList.value = conversationList.value.map((item) => { // 清空摘要与未读。
        return item.id === conversationId ? { ...item, lastMessagePreview: '', unreadCount: 0, hasFiles: false } : item;
      });
      showMessage('已清空聊天记录', 'success'); // 成功提示。
    } catch (err) { // 异常处理。
      showMessage(err instanceof Error ? err.message : '清空聊天记录失败', 'error'); // 错误提示。
    }
  }

  /**
   * 切换单条消息点赞状态（MSG-07）。
   * @param messageId 目标消息编号。
   */
  async function toggleLike(messageId: string): Promise<void> {
    try { // 提交点赞切换。
      const updated = await toggleMessageLikeApi(messageId); // 更新后端。
      currentMessageList.value = currentMessageList.value.map((item) => (item.id === updated.id ? updated : item)); // 同步视图。
    } catch (err) { // 异常处理。
      showMessage(err instanceof Error ? err.message : '点赞失败', 'error'); // 提示。
    }
  }

  /**
   * 切换单条消息收藏状态（MSG-07）。
   * @param messageId 目标消息编号。
   */
  async function toggleFavorite(messageId: string): Promise<void> {
    try { // 提交收藏切换。
      const updated = await toggleMessageFavoriteApi(messageId); // 更新后端。
      currentMessageList.value = currentMessageList.value.map((item) => (item.id === updated.id ? updated : item)); // 同步视图。
      showMessage(updated.favorited ? '已收藏消息' : '已取消收藏', 'success'); // 提示结果。
    } catch (err) { // 异常处理。
      showMessage(err instanceof Error ? err.message : '收藏操作失败', 'error'); // 提示。
    }
  }

  /**
   * 撤回本人发送的非文件消息（MSG-10）。
   * @param messageId 目标消息编号。
   */
  async function recallMessage(messageId: string): Promise<void> {
    try { // 提交撤回。
      const updated = await recallLanMessageApi(messageId); // 更新后端。
      currentMessageList.value = currentMessageList.value.map((item) => (item.id === updated.id ? updated : item)); // 同步气泡。
      conversationList.value = conversationList.value.map((item) => { // 更新会话摘要。
        return item.id === updated.conversationId ? { ...item, lastMessagePreview: '你撤回了一条消息' } : item;
      });
      showMessage('已撤回消息', 'success'); // 成功反馈。
    } catch (err) { // 异常处理。
      showMessage(err instanceof Error ? err.message : '撤回失败', 'error'); // 展示拦截原因。
    }
  }

  /**
   * 本地删除单条消息（MSG-10）。
   * @param messageId 目标消息编号。
   */
  async function deleteMessage(messageId: string): Promise<void> {
    try { // 提交本地删除。
      await deleteLocalLanMessageApi(messageId); // 更新后端。
      currentMessageList.value = currentMessageList.value.filter((item) => item.id !== messageId); // 从视图移除。
      showMessage('已删除本地消息记录', 'info'); // 提示。
    } catch (err) { // 异常处理。
      showMessage(err instanceof Error ? err.message : '删除消息失败', 'error'); // 提示。
    }
  }

  /**
   * 执行跨会话或会话内聊天记录检索（MSG-05 / MSG-06）。
   * @param params 检索条件。
   * @returns 命中结果列表。
   */
  async function searchMessages(params: {
    query?: string; // 关键词。
    conversationId?: string; // 可选限定会话。
    kind?: LanMessageKind; // 可选类型。
    favorited?: boolean; // 可选仅收藏。
  }): Promise<LanMessageSearchHit[]> {
    try { // 调用后端检索接口。
      return await searchLanMessagesApi(params); // 返回命中列表。
    } catch { // 搜索异常降级空数组。
      return []; // 兜底。
    }
  }

  /**
   * 卸载前清理所有待执行的草稿防抖定时器。
   */
  function dispose(): void {
    for (const timer of draftSaveTimers.values()) { // 逐一清理。
      clearTimeout(timer); // 释放定时器。
    }
    draftSaveTimers.clear(); // 清空字典。
  }

  /** 无参同步当前聊天，返回完成信号。请求过期时不覆盖新会话，短暂失联时保留原内容。 */
  async function refreshActiveMessages(): Promise<void> {
    const id = activeConversationId.value; // 记录发起请求时的会话。
    if (!id || messagesLoading.value) { // 首次打开由选择逻辑负责。
      return; // 避免重复加载。
    }
    const current = currentMessageList.value; // 捕获消息快照，防止吞掉并发发送。
    const conversation = activeConversation.value; // 使用最近一次同步的会话摘要。
    const last = current[current.length - 1]; // 按序取当前可见的末条消息。
    // 检查消息 item 是否仍需读取对端回执，避免反复传输全部历史图片。
    const waiting = current.some((item) => item.isSelf && ['pending', 'sending', 'waiting_online'].includes(item.status));
    if (!waiting && !conversation?.unreadCount && (conversation?.lastMessageAt ?? 0) <= (last?.createdAt ?? 0)) return; // 没有新增消息或回执时跳过。
    try {
      const next = await fetchConversationMessagesApi(id); // 从本机读取已落库的对端消息。
      if (id !== activeConversationId.value || current !== currentMessageList.value) { // 切换或本机正在编辑。
        return; // 下一轮再同步。
      }
      currentMessageList.value = next; // 按稳定消息编号更新现有气泡。
      if (activeConversation.value?.unreadCount) { // 仅可见会话消除未读。
        await patchConversation(id, { unreadCount: 0 }); // 复用已有未读同步。
      }
    } catch { // 保留上次成功加载的聊天内容。
      return; // 下次定时刷新重试。
    }
  }

  return {
    refreshActiveMessages, // 由工作区按可见性调用。
    conversationList, // 会话列表。
    activeConversationId, // 当前会话 ID。
    activeConversation, // 当前会话对象。
    currentMessageList, // 当前消息流。
    messagesLoading, // 加载态。
    draftMap, // 会话独立草稿字典。
    scrollTopMap, // 会话阅读滚动位置字典。
    highlightMessageId, // 待高亮定位消息 ID。
    totalUnreadCount, // 非免打扰总未读数。
    refreshConversations, // 刷新会话列表。
    selectConversation, // 选中会话并加载历史。
    openDmWithDevice, // 从通讯录发起或恢复私聊。
    setConversationDraft, // 更新独立草稿。
    setConversationScrollTop, // 记录滚动位置。
    sendMessage, // 发送消息。
    patchConversation, // 更新置顶/免打扰/隐藏/未读。
    clearConversationHistory, // 清空聊天记录。
    toggleLike, // 点赞。
    toggleFavorite, // 收藏。
    recallMessage, // 撤回。
    deleteMessage, // 本地删除。
    searchMessages, // 检索历史。
    dispose, // 清理资源。
  };
}
