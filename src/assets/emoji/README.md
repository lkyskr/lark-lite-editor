# 表情静态索引

feishu.json 由 scripts/import-feishu-emojis.mjs 从固定版本生成。严格 JSON 不写行内注释，各字段如下：

- id：按原名称生成的稳定编号。
- name：原图名称，用户提示与 [飞书:名称] 消息标记使用。
- file：public/emoji/feishu 内的安全 PNG 文件名，不含外部链接或目录跳转。
- category：face 为默认脸部/手势，symbol 为图案与符号；默认页仍展示整个默认包，分类只用于快捷筛选。
