import type { DocItem } from '@/types/document'; // 引入文档项接口类型

const STORAGE_KEY = 'lark_lite_documents_v1'; // 本地存储文档列表的键名
const ACTIVE_DOC_KEY = 'lark_lite_active_doc_v1'; // 本地存储当前打开文档 ID 的键名
const THEME_KEY = 'lark_lite_theme_v1'; // 本地存储浅色/暗黑主题偏好的键名

/**
 * 生成全局唯一的随机文档 ID
 */
export function generateDocId(): string { // 导出 ID 生成函数
  const timestamp = Date.now().toString(36); // 将当前毫秒时间戳转为 36 进制字符串
  const randomPart = Math.random().toString(36).slice(2, 8); // 生成 6 位随机 36 进制字符
  return `doc_${timestamp}_${randomPart}`; // 拼接并返回唯一文档 ID
} // ID 生成函数结束

/**
 * 创建一篇全新的空白文档
 */
export function createEmptyDocument(title = '无标题文档'): DocItem { // 导出空白文档构造函数
  const now = Date.now(); // 获取当前时间戳
  const icons = ['📝', '📄', '📑', '🗒️', '📌', '💡', '🚀', '📚']; // 预设随机文档图标池
  const randomIcon = icons[Math.floor(Math.random() * icons.length)]; // 随机选取一个图标
  return { // 返回新文档对象
    id: generateDocId(), // 生成唯一 ID
    title, // 设置初始标题
    icon: randomIcon, // 设置初始图标
    content: '<p></p>', // 初始化为一个空段落
    pinned: false, // 默认不置顶
    isFolder: false, // 标识为普通文档节点
    parentId: null, // 位于根目录
    createdAt: now, // 设置创建时间
    updatedAt: now, // 设置更新时间
  }; // 新文档对象结束
} // 空白文档构造函数结束

/**
 * 从 localStorage 加载全部文档列表（若为空则自动初始化空白文档）
 */
export function loadDocuments(): DocItem[] { // 导出文档列表读取函数
  try { // 捕获 JSON 解析或存储访问异常
    const raw = localStorage.getItem(STORAGE_KEY); // 读取原始 JSON 字符串
    if (!raw) { // 如果尚无本地数据
      const initialDocs = [createEmptyDocument()]; // 创建包含空白文档的初始数组
      saveDocuments(initialDocs); // 立即写入本地存储
      return initialDocs; // 返回初始文档数组
    } // 空数据分支结束
    const parsed = JSON.parse(raw) as DocItem[]; // 反序列化为文档对象数组
    if (!Array.isArray(parsed) || parsed.length === 0) { // 校验数据是否合法且非空
      const fallbackDocs = [createEmptyDocument()]; // 数据异常时回退到默认空白文档
      saveDocuments(fallbackDocs); // 覆盖写入合法数据
      return fallbackDocs; // 返回回退文档数组
    } // 校验分支结束
    return parsed; // 返回正常读取的文档列表
  } catch { // 捕获异常情况
    const fallbackDocs = [createEmptyDocument()]; // 异常兜底创建空白文档
    return fallbackDocs; // 返回兜底文档数组
  } // 异常处理结束
} // 文档列表读取函数结束

/**
 * 将文档列表持久化保存到 localStorage
 */
export function saveDocuments(docs: DocItem[]): void { // 导出文档列表保存函数
  try { // 捕获存储配额超限等异常
    localStorage.setItem(STORAGE_KEY, JSON.stringify(docs)); // 序列化并写入本地存储
  } catch (err) { // 捕获写入错误
    console.error('保存文档到本地存储失败:', err); // 在控制台输出错误日志
  } // 异常处理结束
} // 文档列表保存函数结束

/**
 * 读取上次打开的文档 ID
 */
export function loadActiveDocId(): string | null { // 导出激活文档 ID 读取函数
  return localStorage.getItem(ACTIVE_DOC_KEY); // 返回本地存储记录的文档 ID
} // 激活文档 ID 读取函数结束

/**
 * 记录当前打开的文档 ID
 */
export function saveActiveDocId(docId: string): void { // 导出激活文档 ID 保存函数
  localStorage.setItem(ACTIVE_DOC_KEY, docId); // 写入当前激活文档 ID
} // 激活文档 ID 保存函数结束

/**
 * 读取用户偏好的主题模式（light 或 dark）
 */
export function loadTheme(): 'light' | 'dark' { // 导出主题读取函数
  const saved = localStorage.getItem(THEME_KEY); // 从本地存储获取主题值
  return saved === 'dark' ? 'dark' : 'light'; // 仅当明确为 dark 时返回暗黑模式，否则默认浅色
} // 主题读取函数结束

/**
 * 保存用户选择的主题模式
 */
export function saveTheme(theme: 'light' | 'dark'): void { // 导出主题保存函数
  localStorage.setItem(THEME_KEY, theme); // 将主题偏好写入本地存储
} // 主题保存函数结束

/** 工作区四项独立阅读开关，按键写入，避免不同窗口互相覆盖未修改的偏好。 */
const readingDefaults = {
  sidebar: true, // 初次打开时显示左侧目录。
  outline: true, // 初次打开时显示右侧大纲。
  wide: false, // 默认使用标准阅读宽度。
  large: false, // 默认使用标准正文字号。
};

/** 限制可存储的阅读偏好名称，防止误写文档或主题键。 */
type ReadingPreference = keyof typeof readingDefaults;

const readingKeyPrefix = 'lark_lite_reading_'; // 同一浏览器来源下跨文档共享的阅读设置前缀。

/** 读取 name 对应的开关并返回布尔值，存储不可用、键缺失或数据损坏时使用默认值。 */
export function loadReadingPreference(name: ReadingPreference): boolean {
  try { // 浏览器隐私设置可能禁止访问存储。
    const saved = localStorage.getItem(readingKeyPrefix + name); // 读取该开关上一次保存的字符串。
    if (saved === 'true' || saved === 'false') { // 只接受布尔值的标准字符串表示。
      return saved === 'true'; // 将有效偏好还原为开关状态。
    }
  } catch { // 读取失败时无需阻断工作区初始化。
    return readingDefaults[name]; // 沿用产品默认布局。
  }
  return readingDefaults[name]; // 首次使用或值损坏时恢复对应默认值。
}

/** 保存 name 对应的 enabled 开关值，成功返回真，写入失败返回假并保留当前界面状态。 */
export function saveReadingPreference(name: ReadingPreference, enabled: boolean): boolean {
  try { // 单独写入当前开关，不修改其他偏好。
    localStorage.setItem(readingKeyPrefix + name, String(enabled)); // 仅保存布尔字符串，不触碰正文。
    return true; // 通知工作区该偏好已持久化。
  } catch { // 存储受限时仍允许用户临时调整界面。
    return false; // 由界面统一提示未能保存偏好。
  }
}
