import type { DocItem } from '../../types/document'; // 引入文档项类型定义

/**
 * 文档可编辑补丁字段类型（支持局部更新）
 */
export type DocPatch = Partial<Pick<DocItem, 'title' | 'icon' | 'content' | 'pinned' | 'parentId'>>; // 导出文档局部补丁类型

/**
 * 单个文档的保存状态枚举（S07 要求明确区分五种状态）
 */
export type DocSaveStatus = 'saved' | 'unsaved' | 'saving' | 'error' | 'local-draft'; // 导出五种可辨识保存状态

/**
 * 单个文档在保存队列中的公开快照信息
 */
export interface DocSaveSnapshot { // 导出状态快照接口
  docId: string; // 文档 ID
  status: DocSaveStatus; // 当前保存状态
  lastError: string | null; // 最近一次保存失败的错误说明
  hasPendingChanges: boolean; // 是否仍有未落盘到服务端的脏字段
  pendingPatch: DocPatch | null; // 当前待提交补丁的浅拷贝（用于草稿与调试）
  isConflict: boolean; // 是否因多窗口版本冲突导致保存中止（S08）
  serverDoc?: DocItem; // 冲突时服务端返回的最新文档快照（S08）
} // 快照接口结束

/**
 * 单个文档在管理器内部的完整运行态记录
 */
interface InternalDocState { // 定义内部文档保存状态结构
  docId: string; // 文档唯一标识
  status: DocSaveStatus; // 当前状态
  pendingPatch: DocPatch | null; // 尚未提交或等待下轮串行提交的脏字段
  inFlightPatch: DocPatch | null; // 当前在途请求正在提交的字段
  inFlightSeq: number; // 在途请求对应的修改序号
  latestSeq: number; // 本文档最新一次本地修改序号
  timer: ReturnType<typeof setTimeout> | null; // 本文档独立的防抖定时器
  lastError: string | null; // 最近错误消息
  isConflict: boolean; // 是否处于版本冲突状态
  serverDoc?: DocItem; // 冲突时的服务端文档
  deleted: boolean; // 是否已被删除（S06 防止旧请求复活或报错）
  inFlightPromise: Promise<void> | null; // 当前在途保存 Promise 句柄
  forceNextOverwrite: boolean; // 下一次重试是否强制覆盖服务端版本（S08）
} // 内部状态结构结束

/**
 * 版本冲突错误特征接口（用于识别 S08 的 409 冲突异常）
 */
export interface ConflictErrorLike extends Error { // 导出冲突错误接口
  isConflict: true; // 冲突标记位
  serverDoc?: DocItem; // 服务端最新文档数据
} // 冲突错误接口结束

/**
 * 判断异常是否为多窗口版本冲突错误
 */
export function isConflictError(err: unknown): err is ConflictErrorLike { // 导出冲突类型守卫
  return Boolean(err && typeof err === 'object' && 'isConflict' in err && (err as { isConflict?: unknown }).isConflict === true); // 检查冲突标记
} // 守卫函数结束

/**
 * 保存管理器构造选项接口（便于在浏览器与自动化测试中注入不同持久化实现）
 */
export interface DocumentSaveManagerOptions { // 导出构造选项接口
  debounceMs?: number; // 防抖延迟毫秒数，默认 600ms
  persist: (docId: string, patch: DocPatch, options?: { expectedUpdatedAt?: number; force?: boolean }) => Promise<DocItem>; // 实际提交后端的函数
  getExpectedUpdatedAt?: (docId: string) => number | undefined; // 获取本地已知服务端版本号的回调（S08）
  onSaved?: (docId: string, savedDoc: DocItem) => void; // 服务端保存成功时的回调
  onStateChange?: (snapshots: Record<string, DocSaveSnapshot>) => void; // 任意文档状态变更时的广播回调
  onDraftChange?: (docId: string, mergedPatch: DocPatch) => void; // 本地存在未落盘脏数据时写入本地草稿（S04）
  onDraftClear?: (docId: string) => void; // 脏数据全部落盘或文档删除时清理本地草稿（S04）
} // 选项接口结束

/**
 * 按文档隔离的串行保存队列管理器
 * 负责解决：
 * - S01 保存失败保留全部脏字段并支持手动重试
 * - S02 同一文档串行提交，防止旧请求覆盖新内容
 * - S03 不同文档完全隔离，互不影响状态与数据
 * - S06 删除节点后立即取消待发队列并忽略在途响应
 * - S07 精确维护未保存、保存中、已保存、失败、仅存本地草稿五种状态
 */
export class DocumentSaveManager { // 导出文档保存队列管理器类
  private readonly debounceMs: number; // 防抖毫秒数
  private readonly persistFn: DocumentSaveManagerOptions['persist']; // 持久化函数引用
  private readonly getExpectedUpdatedAtFn?: DocumentSaveManagerOptions['getExpectedUpdatedAt']; // 版本号读取回调
  private readonly onSavedFn?: DocumentSaveManagerOptions['onSaved']; // 保存成功回调
  private readonly onStateChangeFn?: DocumentSaveManagerOptions['onStateChange']; // 状态变更广播回调
  private readonly onDraftChangeFn?: DocumentSaveManagerOptions['onDraftChange']; // 草稿写入回调
  private readonly onDraftClearFn?: DocumentSaveManagerOptions['onDraftClear']; // 草稿清理回调
  private readonly records = new Map<string, InternalDocState>(); // 按 docId 隔离的状态映射表

  constructor(options: DocumentSaveManagerOptions) { // 构造函数初始化配置与回调
    this.debounceMs = options.debounceMs ?? 600; // 默认 600ms 防抖
    this.persistFn = options.persist; // 绑定持久化函数
    this.getExpectedUpdatedAtFn = options.getExpectedUpdatedAt; // 绑定版本号回调
    this.onSavedFn = options.onSaved; // 绑定成功回调
    this.onStateChangeFn = options.onStateChange; // 绑定状态通知回调
    this.onDraftChangeFn = options.onDraftChange; // 绑定草稿变更回调
    this.onDraftClearFn = options.onDraftClear; // 绑定草稿清理回调
  } // 构造函数结束

  /**
   * 获取或惰性创建指定文档的内部状态记录
   */
  private ensureRecord(docId: string): InternalDocState { // 定义状态记录获取函数
    let rec = this.records.get(docId); // 从映射表查找
    if (!rec) { // 尚无记录时创建默认已保存状态
      rec = { // 初始化记录对象
        docId, // 文档 ID
        status: 'saved', // 初始状态为已保存
        pendingPatch: null, // 无待发补丁
        inFlightPatch: null, // 无在途补丁
        inFlightSeq: 0, // 初始在途序号
        latestSeq: 0, // 初始最新序号
        timer: null, // 无定时器
        lastError: null, // 无错误
        isConflict: false, // 无冲突
        serverDoc: undefined, // 无冲突服务端文档
        deleted: false, // 未删除
        inFlightPromise: null, // 无在途任务
        forceNextOverwrite: false, // 默认不强制覆盖
      }; // 记录初始化结束
      this.records.set(docId, rec); // 存入映射表
    } // 创建分支结束
    return rec; // 返回记录
  } // 获取函数结束

  /**
   * 合并获取指定文档当前全部未落盘补丁（在途 + 待发）
   */
  private getMergedDirtyPatch(rec: InternalDocState): DocPatch | null { // 定义脏字段合并函数
    if (!rec.inFlightPatch && !rec.pendingPatch) return null; // 均为空返回 null
    return { ...(rec.inFlightPatch ?? {}), ...(rec.pendingPatch ?? {}) }; // 后发生的 pendingPatch 覆盖先发出的同名字段
  } // 合并函数结束

  /**
   * 构造全部有效（未删除）文档的公开状态快照并广播
   */
  private emitStateChange(): void { // 定义状态广播函数
    if (!this.onStateChangeFn) return; // 未注册监听则跳过
    this.onStateChangeFn(this.getAllSnapshots()); // 广播最新快照映射
  } // 广播函数结束

  /**
   * 获取全部未删除文档的状态快照映射
   */
  public getAllSnapshots(): Record<string, DocSaveSnapshot> { // 导出获取全部快照方法
    const result: Record<string, DocSaveSnapshot> = {}; // 初始化结果字典
    for (const [docId, rec] of this.records.entries()) { // 遍历所有记录
      if (rec.deleted) continue; // 已删除文档不对外暴露状态（S06）
      const dirty = this.getMergedDirtyPatch(rec); // 合并当前脏字段
      result[docId] = { // 组装快照对象
        docId, // 文档 ID
        status: rec.status, // 当前状态
        lastError: rec.lastError, // 最近错误
        hasPendingChanges: dirty !== null, // 是否有未落盘字段
        pendingPatch: dirty ? { ...dirty } : null, // 浅拷贝补丁
        isConflict: rec.isConflict, // 是否冲突
        serverDoc: rec.serverDoc, // 冲突服务端文档
      }; // 快照组装结束
    } // 遍历结束
    return result; // 返回快照字典
  } // 获取全部快照结束

  /**
   * 读取单个文档的当前保存状态快照
   */
  public getSnapshot(docId: string): DocSaveSnapshot { // 导出单文档快照查询方法
    const rec = this.records.get(docId); // 查找内部记录
    if (!rec || rec.deleted) { // 无记录或已删除时返回干净已保存状态
      return { // 返回默认快照
        docId, // 文档 ID
        status: 'saved', // 默认已保存
        lastError: null, // 无错误
        hasPendingChanges: false, // 无待发修改
        pendingPatch: null, // 无补丁
        isConflict: false, // 无冲突
      }; // 默认快照结束
    } // 兜底分支结束
    const dirty = this.getMergedDirtyPatch(rec); // 计算脏字段
    return { // 返回真实快照
      docId, // 文档 ID
      status: rec.status, // 当前状态
      lastError: rec.lastError, // 最近错误
      hasPendingChanges: dirty !== null, // 是否存在未落盘数据
      pendingPatch: dirty ? { ...dirty } : null, // 补丁副本
      isConflict: rec.isConflict, // 是否冲突
      serverDoc: rec.serverDoc, // 冲突服务端文档
    }; // 返回结束
  } // 单文档快照查询结束

  /**
   * 标记某文档当前处于“仅存本地草稿”状态（S04 / S07：未同步到后端但已加载草稿）
   */
  public markLocalDraft(docId: string, draftPatch: DocPatch): void { // 导出标记本地草稿方法
    const rec = this.ensureRecord(docId); // 获取记录
    rec.deleted = false; // 恢复有效标志
    rec.pendingPatch = { ...(rec.pendingPatch ?? {}), ...draftPatch }; // 合并草稿补丁待用户重试或编辑后提交
    rec.latestSeq += 1; // 递增本地修改序号
    rec.status = 'local-draft'; // 设为“仅存本地草稿”状态
    rec.lastError = null; // 清除历史错误
    rec.isConflict = false; // 清除冲突
    rec.serverDoc = undefined; // 清除旧服务端文档
    const merged = this.getMergedDirtyPatch(rec); // 汇总脏字段
    if (merged) this.onDraftChangeFn?.(docId, merged); // 同步写入草稿存储
    this.emitStateChange(); // 广播状态变化
  } // 标记本地草稿结束

  /**
   * 将一次局部修改入队，立即标记为未保存并在防抖后自动串行提交
   */
  public enqueue(docId: string, patch: DocPatch): void { // 导出入队修改方法
    const rec = this.ensureRecord(docId); // 获取该文档独立记录
    if (rec.deleted) return; // 已删除文档拒绝继续入队（S06）

    rec.latestSeq += 1; // 递增本文档修改序号
    rec.pendingPatch = { ...(rec.pendingPatch ?? {}), ...patch }; // 合并脏字段（保留此前未落盘的其他字段）
    rec.lastError = null; // 新编辑清除旧错误提示
    rec.isConflict = false; // 清除旧冲突标记
    rec.serverDoc = undefined; // 清除旧冲突快照

    if (rec.inFlightPatch === null) { // 当前没有在途请求时，状态标记为“未保存”等待防抖触发
      rec.status = 'unsaved'; // 设为未保存状态（S07）
    } // 状态判断结束

    const merged = this.getMergedDirtyPatch(rec); // 合并全部脏数据
    if (merged) this.onDraftChangeFn?.(docId, merged); // 立即持久化到本地草稿防止 600ms 内异常退出丢数据（S04）

    if (rec.timer !== null) { // 若已有防抖定时器则重置
      clearTimeout(rec.timer); // 清除旧定时器
    } // 清理结束
    rec.timer = setTimeout(() => { // 注册新的防抖定时触发器
      rec.timer = null; // 清空句柄
      void this.flush(docId); // 触发该文档的串行保存
    }, this.debounceMs); // 使用配置的防抖时间

    this.emitStateChange(); // 通知外部更新 UI 状态
  } // 入队方法结束

  /**
   * 立即冲刷指定文档的待保存修改（按修改顺序串行提交，防止旧请求覆盖新内容）
   */
  public async flush(docId: string, options?: { force?: boolean }): Promise<void> { // 导出单文档冲刷方法
    const rec = this.records.get(docId); // 查找文档记录
    if (!rec || rec.deleted) return; // 不存在或已删除则直接返回

    if (rec.timer !== null) { // 取消尚未触发的防抖定时器
      clearTimeout(rec.timer); // 清除定时器
      rec.timer = null; // 置空句柄
    } // 定时清理结束

    if (options?.force) { // 若用户明确选择强制覆盖（S08）
      rec.forceNextOverwrite = true; // 记录强制覆盖标记
    } // 强制标记结束

    if (rec.inFlightPromise) { // 若当前已有在途请求，等待其串行结束后会自动处理新 pendingPatch（S02）
      await rec.inFlightPromise; // 等待当前在途请求链完成
      return; // 返回
    } // 串行等待结束

    if (!rec.pendingPatch) return; // 无待发修改直接退出

    const runLoop = async (): Promise<void> => { // 定义单文档串行提交循环
      while (!rec.deleted && rec.pendingPatch) { // 只要未删除且仍有待发修改就顺序提交
        const patchToSend = rec.pendingPatch; // 取出当前批次补丁
        const seqToSend = rec.latestSeq; // 记录本批次对应的最新序号
        const forceOverwrite = rec.forceNextOverwrite; // 读取是否强制覆盖
        rec.pendingPatch = null; // 清空待发槽位以便接收在途期间的新编辑
        rec.inFlightPatch = patchToSend; // 登记在途补丁
        rec.inFlightSeq = seqToSend; // 登记在途序号
        rec.forceNextOverwrite = false; // 消费强制覆盖标记
        rec.status = 'saving'; // 切换为“保存中”状态（S07）
        rec.lastError = null; // 清除旧错误
        rec.isConflict = false; // 清除旧冲突
        rec.serverDoc = undefined; // 清除旧冲突数据
        this.emitStateChange(); // 广播“保存中”状态

        try { // 调用后端持久化接口
          const expectedUpdatedAt = forceOverwrite ? undefined : this.getExpectedUpdatedAtFn?.(docId); // 构造乐观锁版本号
          const savedDoc = await this.persistFn(docId, patchToSend, { // 发起实际保存请求
            expectedUpdatedAt, // 携带预期版本号
            force: forceOverwrite, // 携带强制覆盖标识
          }); // 请求结束

          if (rec.deleted) { // 若请求在途期间文档被删除，静默丢弃响应（S06）
            rec.inFlightPatch = null; // 清空在途
            rec.pendingPatch = null; // 清空待发
            this.onDraftClearFn?.(docId); // 清理草稿
            return; // 终止循环
          } // 已删处理结束

          rec.inFlightPatch = null; // 清除当前在途记录
          this.onSavedFn?.(docId, savedDoc); // 通知上层更新服务端版本号与元数据

          if (rec.pendingPatch) { // 在途期间又有新编辑，立即进入下一轮循环按顺序提交（S02）
            const stillDirty = this.getMergedDirtyPatch(rec); // 汇总剩余脏数据
            if (stillDirty) this.onDraftChangeFn?.(docId, stillDirty); // 更新本地草稿为剩余脏数据
            continue; // 继续串行提交最新修改
          } // 续传分支结束

          if (rec.latestSeq === seqToSend) { // 确认无更新的本地修改后标记为已保存
            rec.status = 'saved'; // 设为“已保存”状态（S07）
            rec.lastError = null; // 清除错误
            rec.isConflict = false; // 清除冲突
            this.onDraftClearFn?.(docId); // 全部落盘，清除本地草稿（S04）
            this.emitStateChange(); // 广播已保存状态
          } // 完成判断结束
        } catch (err) { // 捕获网络断开、后端 500 或 409 版本冲突
          if (rec.deleted) { // 若在途期间文档被删除，静默忽略错误（S06）
            rec.inFlightPatch = null; // 清空在途
            rec.pendingPatch = null; // 清空待发
            this.onDraftClearFn?.(docId); // 清理草稿
            return; // 终止循环
          } // 已删忽略结束

          // S01 核心：将失败的在途补丁与在途期间新产生的补丁合并，保留全部未保存字段
          const mergedPending: DocPatch = { // 合并待重试字段
            ...patchToSend, // 先铺入失败批次的字段（如之前改过的 title）
            ...(rec.pendingPatch ?? {}), // 再覆盖期间新改的字段（如最新编辑的 content）
          }; // 合并结束
          rec.pendingPatch = mergedPending; // 放回待发槽位等待手动重试或后续编辑
          rec.inFlightPatch = null; // 清除在途状态
          rec.status = 'error'; // 设为“失败”状态（S07）
          rec.lastError = err instanceof Error ? err.message : '保存失败，请检查本地服务'; // 记录可读失败原因

          if (isConflictError(err)) { // 区分是否为多窗口版本冲突（S08）
            rec.isConflict = true; // 标记冲突
            rec.serverDoc = err.serverDoc; // 保存服务端最新快照供对比或另存副本
          } // 冲突判断结束

          this.onDraftChangeFn?.(docId, mergedPending); // 确保合并后的全部脏字段写入本地草稿（S04）
          this.emitStateChange(); // 广播失败状态
          return; // 失败后暂停自动循环，等待用户手动重试或新编辑触发
        } // 异常捕获结束
      } // while 循环结束
    }; // 循环函数结束

    const promise = runLoop().finally(() => { // 执行循环并在结束时清理在途句柄
      if (rec.inFlightPromise === promise) { // 避免误清后续句柄
        rec.inFlightPromise = null; // 释放句柄
      } // 句柄清理结束
    }); // finally 结束
    rec.inFlightPromise = promise; // 登记在途 Promise
    await promise; // 等待本轮串行提交完成
  } // 冲刷方法结束

  /**
   * 手动重试指定文档的失败或本地草稿修改（S01 / S07 / S08）
   */
  public async retry(docId: string, options?: { force?: boolean }): Promise<void> { // 导出单文档重试方法
    await this.flush(docId, options); // 复用冲刷逻辑提交保留的全部未保存字段
  } // 重试方法结束

  /**
   * 冲刷全部存在待保存修改的文档（用于关闭前或一键重试全部）
   */
  public async flushAll(): Promise<void> { // 导出全部冲刷方法
    const docIds = Array.from(this.records.keys()); // 收集全部已登记文档 ID
    await Promise.all(docIds.map((id) => this.flush(id))); // 并行冲刷各个独立文档队列
  } // 全部冲刷结束

  /**
   * 标记一个或多个文档已被删除：立即取消定时器、丢弃待发补丁并屏蔽在途结果（S06）
   */
  public markDeleted(docIds: string[]): void { // 导出标记删除方法
    let changed = false; // 记录是否触发状态变化
    for (const docId of docIds) { // 遍历被删节点 ID
      const rec = this.records.get(docId); // 读取记录
      if (rec) { // 存在记录时执行清理
        if (rec.timer !== null) { // 取消防抖定时器
          clearTimeout(rec.timer); // 清除定时器
          rec.timer = null; // 置空句柄
        } // 定时器清理结束
        rec.deleted = true; // 置位删除标记以屏蔽在途响应
        rec.pendingPatch = null; // 丢弃未发补丁
        rec.lastError = null; // 清除错误
        rec.isConflict = false; // 清除冲突
        rec.serverDoc = undefined; // 清除冲突快照
        changed = true; // 标记有变更
      } else { // 即使尚未入队也先打上删除标记防止竞态入队
        const tombstone = this.ensureRecord(docId); // 创建墓碑记录
        tombstone.deleted = true; // 置位已删除
      } // 分支结束
      this.onDraftClearFn?.(docId); // 同步清除本地草稿
    } // 遍历结束
    if (changed) this.emitStateChange(); // 广播最新状态
  } // 标记删除结束

  /**
   * 放弃指定文档的未保存修改与冲突状态（用于用户在冲突时选择采用服务端版本）
   */
  public discardPending(docId: string): void { // 导出放弃本地修改方法
    const rec = this.records.get(docId); // 查找记录
    if (!rec) return; // 无记录退出
    if (rec.timer !== null) { // 清理防抖定时器
      clearTimeout(rec.timer); // 清除定时器
      rec.timer = null; // 置空
    } // 定时器清理结束
    rec.pendingPatch = null; // 清空待发补丁
    rec.lastError = null; // 清除错误
    rec.isConflict = false; // 清除冲突标记
    rec.serverDoc = undefined; // 清除冲突文档
    rec.status = 'saved'; // 重置为已保存状态
    this.onDraftClearFn?.(docId); // 清理对应草稿
    this.emitStateChange(); // 广播状态变化
  } // 放弃修改结束

  /**
   * 检查是否存在任意尚未落盘的修改（用于 beforeunload 提示保护）
   */
  public hasAnyUnsavedChanges(): boolean { // 导出全局未保存检查方法
    for (const rec of this.records.values()) { // 遍历全部文档记录
      if (rec.deleted) continue; // 跳过已删文档
      if (rec.pendingPatch || rec.inFlightPatch || rec.status === 'error' || rec.status === 'unsaved' || rec.status === 'saving' || rec.status === 'local-draft') { // 判断是否未同步
        return true; // 存在未同步修改
      } // 判断结束
    } // 遍历结束
    return false; // 全部已安全同步
  } // 全局检查结束

  /** 移除 docIds 中已恢复节点的墓碑，下一次编辑创建新队列，无返回值。 */
  public revive(docIds: string[]): void {
    for (const id of docIds) { // 保留其他节点的待保存记录。
      if (this.records.get(id)?.deleted) this.records.delete(id);
    }
    this.emitStateChange(); // 同步最新保存状态。
  }

  /**
   * 销毁管理器并清理全部活动定时器
   */
  public dispose(): void { // 导出资源销毁方法
    for (const rec of this.records.values()) { // 遍历清理定时器
      if (rec.timer !== null) { // 存在活动定时器
        clearTimeout(rec.timer); // 清除定时器
        rec.timer = null; // 置空句柄
      } // 清理结束
    } // 遍历结束
  } // 销毁方法结束
} // 文档保存队列管理器类结束
