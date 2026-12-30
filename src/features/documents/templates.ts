/** 预置正文由块插入和从模板新建共用，模板实例只复制字符串，不共享编辑器状态。 */
export const TEMPLATE_PREFIX = '【模板】'; // 自定义模板以该标题前缀识别，移除前缀后恢复为普通文档。

export const WEEKLY_REPORT_TEMPLATE = [ // 预设“工作周报”一键插入模板 HTML
  '<h2>📅 工作周报</h2>', // 周报标题
  '<div data-callout="true" data-theme="blue" data-emoji="🎯"><p><strong>本周核心目标：</strong>在此概述本周最重要的 1~2 项交付成果。</p></div>', // 目标高亮块
  '<h3>一、本周完成</h3>', // 小节一
  '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>已完成的关键事项 1</p></li><li data-type="taskItem" data-checked="true"><p>已完成的关键事项 2</p></li></ul>', // 已完成待办
  '<h3>二、下周计划</h3>', // 小节二
  '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>下周重点推进事项 1</p></li><li data-type="taskItem" data-checked="false"><p>下周重点推进事项 2</p></li></ul>', // 下周计划
  '<h3>三、风险与需要协助</h3>', // 小节三
  '<blockquote><p>暂无阻塞问题 / 在此列出需要协调的资源。</p></blockquote>', // 风险说明
].join(''); // 模板拼接结束

export const MEETING_NOTES_TEMPLATE = [ // 预设“会议纪要”一键插入模板 HTML
  '<h2>📝 会议纪要</h2>', // 纪要标题
  '<table><tbody><tr><th><p>会议主题</p></th><td><p>填写会议名称</p></td><th><p>日期</p></th><td><p>填写会议日期</p></td></tr><tr><th><p>参会人</p></th><td colspan="3"><p>填写参会人员名单</p></td></tr></tbody></table>', // 基础信息表
  '<h3>📌 讨论要点与结论</h3>', // 结论小节
  '<ul><li><p>议题一结论：</p></li><li><p>议题二结论：</p></li></ul>', // 议题列表
  '<h3>✅ 行动项（Action Items）</h3>', // 行动项小节
  '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>待跟进任务（负责人 / 截止时间）</p></li></ul>', // 行动待办
].join(''); // 模板拼接结束
