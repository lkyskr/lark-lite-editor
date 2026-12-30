/** DOC-12 单元测试：校验编辑器网页链接对裸域名的补全与非法协议的拦截。 */
import assert from 'node:assert/strict'; // 引入严格断言工具。
import { test } from 'node:test'; // 引入 Node 原生测试运行器。
import { normalizeSafeHttpUrl } from '../src/features/documents/editor/linkUrl'; // 引入被测链接校验函数。

test('DOC-12: 放行 HTTP/HTTPS、自动补全合法裸域名并拦截非法协议', () => {
  const httpsRes = normalizeSafeHttpUrl('https://feishu.cn/docs/1'); // 标准 HTTPS 链接。
  assert.equal(httpsRes.ok, true); // 应放行。
  if (httpsRes.ok) { // 收窄成功分支。
    assert.equal(httpsRes.url, 'https://feishu.cn/docs/1'); // 保持原地址。
  }

  const httpRes = normalizeSafeHttpUrl('http://192.168.1.10:3001/health'); // 局域网 HTTP 链接。
  assert.equal(httpRes.ok, true); // 应放行。

  const bareDomainRes = normalizeSafeHttpUrl('example.com/guide'); // 裸域名输入。
  assert.equal(bareDomainRes.ok, true); // 应自动补全。
  if (bareDomainRes.ok) { // 收窄成功分支。
    assert.equal(bareDomainRes.url, 'https://example.com/guide'); // 补全 https:// 协议头。
  }

  const localhostRes = normalizeSafeHttpUrl('localhost:5173'); // 本地调试地址。
  assert.equal(localhostRes.ok, true); // 应允许本地开发地址。

  const illegalList = [ // 非法协议与无效输入清单。
    'javascript:alert(1)', // 脚本协议。
    'JAVASCRIPT:void(0)', // 大写脚本协议。
    'data:text/html,<script>alert(1)</script>', // 数据协议。
    'file:///C:/Windows/win.ini', // 本地文件协议。
    'ftp://files.example.com/a.zip', // 非网页 FTP 协议。
    'vbscript:msgbox(1)', // VBScript 协议。
    '   ', // 空白字符串。
    'not-a-domain', // 无点号非域名文本。
    'https://', // 缺少主机名。
  ];
  for (const raw of illegalList) { // 逐项断言均被拦截。
    const res = normalizeSafeHttpUrl(raw); // 执行校验。
    assert.equal(res.ok, false, `非法输入应被拦截: ${raw}`); // 必须返回失败。
  }
});
