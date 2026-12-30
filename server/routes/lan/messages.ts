/** 局域网消息、会话管理、撤回删除与历史检索 HTTP 路由（阶段 C）。 */
import { Router, type Request, type Response } from 'express'; // 引入 Express 路由容器。
import { log } from '../../logger'; // 统一脱敏日志。
import { LanValidationError } from '../../services/lan/lanStore'; // 参数校验异常类。
import {
  clearConversationMessages,
  deleteLocalMessage,
  ensureDmConversation,
  listConversationMessages,
  listConversations,
  recallConversationMessage,
  searchLanMessages,
  sendConversationMessage,
  toggleMessageFlag,
  updateConversation,
} from '../../services/lan/lanMessages'; // 引入消息领域服务。
import type { LanMessageKind, SendLanMessageReqParams } from '../../../src/types/lan'; // 引入共享请求类型。

/** 局域网消息与会话路由实例。 */
export const lanMessagesRouter = Router(); // 导出路由供 server/index.ts 挂载。

/** GET /api/lan/conversations：获取全部未隐藏会话列表（置顶与最近活动排序）。 */
lanMessagesRouter.get('/api/lan/conversations', (_req: Request, res: Response) => {
  try { // 查询会话列表。
    res.json({ conversations: listConversations() }); // 返回会话数组。
  } catch (err) { // 异常处理。
    log('error', '查询会话列表失败', err); // 记录脱敏错误。
    res.status(500).json({ error: '查询会话列表失败' }); // 返回 500。
  }
});

/** POST /api/lan/conversations/dm：打开或恢复与指定联系人的私聊会话。 */
lanMessagesRouter.post('/api/lan/conversations/dm', (req: Request, res: Response) => {
  try { // 创建或恢复私聊会话。
    const peerDeviceId = String((req.body as { peerDeviceId?: string })?.peerDeviceId ?? '').trim(); // 读取对端设备 ID。
    if (!peerDeviceId) { // 校验必填。
      res.status(400).json({ error: '缺少目标联系人设备编号' }); // 返回 400。
      return; // 终止。
    }
    const conversation = ensureDmConversation(peerDeviceId); // 恢复或新建。
    res.json({ conversation }); // 返回会话对象。
  } catch (err) { // 区分 400 与 500。
    if (err instanceof LanValidationError) { // 参数错误。
      res.status(400).json({ error: err.message }); // 返回可读原因。
      return; // 终止。
    }
    log('error', '创建私聊会话失败', err); // 记录脱敏日志。
    res.status(500).json({ error: '创建私聊会话失败' }); // 返回 500。
  }
});

/** PUT /api/lan/conversations/:id：更新会话置顶、免打扰、隐藏、未读数或独立草稿。 */
lanMessagesRouter.put('/api/lan/conversations/:id', (req: Request, res: Response) => {
  try { // 更新会话属性。
    const id = String(req.params.id); // 会话编号。
    const updated = updateConversation(id, (req.body ?? {}) as Record<string, unknown>); // 提交局部更新。
    if (!updated) { // 不存在返回 404。
      res.status(404).json({ error: '会话不存在' }); // 返回 404。
      return; // 终止。
    }
    res.json({ conversation: updated }); // 返回最新会话。
  } catch (err) { // 异常处理。
    log('error', '更新会话状态失败', err); // 记录脱敏日志。
    res.status(500).json({ error: '更新会话状态失败' }); // 返回 500。
  }
});

/** GET /api/lan/conversations/:id/messages：获取指定会话的本地未删除消息列表。 */
lanMessagesRouter.get('/api/lan/conversations/:id/messages', (req: Request, res: Response) => {
  try { // 读取消息历史。
    const id = String(req.params.id); // 会话编号。
    res.json({ messages: listConversationMessages(id) }); // 返回有序消息列表。
  } catch (err) { // 异常处理。
    log('error', '查询会话消息失败', err); // 记录脱敏日志。
    res.status(500).json({ error: '查询会话消息失败' }); // 返回 500。
  }
});

/** POST /api/lan/conversations/:id/messages：在指定会话中发送一条消息。 */
lanMessagesRouter.post('/api/lan/conversations/:id/messages', (req: Request, res: Response) => {
  try { // 落库并发送消息。
    const id = String(req.params.id); // 会话编号。
    const body = (req.body ?? {}) as SendLanMessageReqParams; // 解析发送参数。
    const result = sendConversationMessage(id, body); // 写入消息并更新摘要。
    res.status(201).json(result); // 返回 201 与消息/会话。
  } catch (err) { // 区分 400 与 500。
    if (err instanceof LanValidationError) { // 空白消息等校验拦截。
      res.status(400).json({ error: err.message }); // 返回可读原因。
      return; // 终止。
    }
    log('error', '发送消息失败', err); // 记录脱敏日志。
    res.status(500).json({ error: '发送消息失败' }); // 返回 500。
  }
});

/** DELETE /api/lan/conversations/:id/messages：清空指定会话的本地聊天记录（保留文件队列）。 */
lanMessagesRouter.delete('/api/lan/conversations/:id/messages', (req: Request, res: Response) => {
  try { // 执行清空。
    clearConversationMessages(String(req.params.id)); // 清空历史。
    res.json({ ok: true }); // 返回成功。
  } catch (err) { // 异常处理。
    log('error', '清空聊天记录失败', err); // 记录脱敏日志。
    res.status(500).json({ error: '清空聊天记录失败' }); // 返回 500。
  }
});

/** POST /api/lan/messages/:id/like：切换单条消息点赞状态。 */
lanMessagesRouter.post('/api/lan/messages/:id/like', (req: Request, res: Response) => {
  try { // 翻转点赞。
    const updated = toggleMessageFlag(String(req.params.id), 'liked'); // 更新标记。
    if (!updated) { // 不存在返回 404。
      res.status(404).json({ error: '消息不存在' }); // 返回 404。
      return; // 终止。
    }
    res.json({ message: updated }); // 返回最新消息。
  } catch (err) { // 异常处理。
    log('error', '切换消息点赞失败', err); // 记录脱敏日志。
    res.status(500).json({ error: '切换消息点赞失败' }); // 返回 500。
  }
});

/** POST /api/lan/messages/:id/favorite：切换单条消息收藏状态。 */
lanMessagesRouter.post('/api/lan/messages/:id/favorite', (req: Request, res: Response) => {
  try { // 翻转收藏。
    const updated = toggleMessageFlag(String(req.params.id), 'favorited'); // 更新标记。
    if (!updated) { // 不存在返回 404。
      res.status(404).json({ error: '消息不存在' }); // 返回 404。
      return; // 终止。
    }
    res.json({ message: updated }); // 返回最新消息。
  } catch (err) { // 异常处理。
    log('error', '切换消息收藏失败', err); // 记录脱敏日志。
    res.status(500).json({ error: '切换消息收藏失败' }); // 返回 500。
  }
});

/** POST /api/lan/messages/:id/recall：撤回本人发送的非文件消息。 */
lanMessagesRouter.post('/api/lan/messages/:id/recall', (req: Request, res: Response) => {
  try { // 执行撤回校验与更新。
    const message = recallConversationMessage(String(req.params.id)); // 撤回消息。
    res.json({ message }); // 返回撤回后消息。
  } catch (err) { // 区分 400 与 500。
    if (err instanceof LanValidationError) { // 他人消息或文件消息拦截。
      res.status(400).json({ error: err.message }); // 返回原因。
      return; // 终止。
    }
    log('error', '撤回消息失败', err); // 记录脱敏日志。
    res.status(500).json({ error: '撤回消息失败' }); // 返回 500。
  }
});

/** DELETE /api/lan/messages/:id：本地删除单条消息记录。 */
lanMessagesRouter.delete('/api/lan/messages/:id', (req: Request, res: Response) => {
  try { // 本地删除。
    deleteLocalMessage(String(req.params.id)); // 软删本条。
    res.json({ ok: true }); // 返回成功。
  } catch (err) { // 异常处理。
    log('error', '删除本地消息失败', err); // 记录脱敏日志。
    res.status(500).json({ error: '删除本地消息失败' }); // 返回 500。
  }
});

/** GET /api/lan/messages/search：跨会话或会话内检索聊天记录与收藏。 */
lanMessagesRouter.get('/api/lan/messages/search', (req: Request, res: Response) => {
  try { // 解析检索条件并查询。
    const query = req.query.q ? String(req.query.q) : ''; // 关键词。
    const conversationId = req.query.conversationId ? String(req.query.conversationId) : undefined; // 可选会话过滤。
    const kind = req.query.kind ? (String(req.query.kind) as LanMessageKind) : undefined; // 可选类型过滤。
    const onlyFavorited = req.query.favorited === '1' || req.query.favorited === 'true'; // 可选收藏过滤。
    const hits = searchLanMessages({ query, conversationId, kind, onlyFavorited }); // 执行查询。
    res.json({ hits }); // 返回命中列表。
  } catch (err) { // 异常处理。
    log('error', '搜索聊天记录失败', err); // 记录脱敏日志。
    res.status(500).json({ error: '搜索聊天记录失败' }); // 返回 500。
  }
});
