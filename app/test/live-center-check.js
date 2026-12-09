'use strict';
// 替换表中心 · 实机验收检查：对运行中的中心做正向/反向替换全流程测试，
// 测试数据使用临时内容，结束后自动还原中心原始数据。
// 用法：node test/live-center-check.js [中心地址，默认 http://localhost:8787]

const BASE = (process.argv[2] || 'http://localhost:8787').replace(/\/+$/, '');
const AdmZip = require('adm-zip');

let failed = 0;
function check(cond, msg) {
  if (cond) console.log('  ok  ' + msg);
  else { failed++; console.log('  FAIL ' + msg); }
}

function makeDocx(lines) {
  const d = new AdmZip();
  d.addFile('[Content_Types].xml', Buffer.from(
    '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'));
  d.addFile('_rels/.rels', Buffer.from(
    '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'));
  d.addFile('word/document.xml', Buffer.from(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    lines.map((p) => '<w:p><w:r><w:t>' + p + '</w:t></w:r></w:p>').join('') +
    '</w:body></w:document>'));
  return d.toBuffer();
}

async function jfetch(path, opts) {
  const r = await fetch(BASE + path, opts);
  const data = await r.json().catch(() => ({}));
  return { status: r.status, data };
}

(async () => {
  console.log('目标中心:', BASE);

  // ---------- 0. 健康与网页 ----------
  const ver = await jfetch('/api/version');
  check(ver.status === 200 && ver.data.version, `0a 服务在线（v${ver.data.version}，口令${ver.data.adminRequired ? '已启用' : '未启用'}）`);
  const page = await fetch(BASE + '/');
  const pageText = await page.text();
  check(page.status === 200, '0b 网页可访问');
  check(pageText.includes('替换文件') && pageText.includes('api-card') && pageText.includes('管理员'), '0c 网页含替换文件/API/管理员元素');

  // 备份原始数据（结束后还原）
  const original = (await jfetch('/api/sync/full')).data;
  const hadData = original.profiles && Object.values(original.profiles).some((p) => Object.keys(p).length > 0);
  console.log('  （中心原数据' + (hadData ? '将在测试后原样还原' : '为空，测试后保持为空') + '）');

  const TABLE = { '单位名称': '某某研究中心', '项目A-zsx': '某某项目A技术研究课题', '项目B-ls': '某某项目B工程设计课题' };

  // ---------- 1. 正向：上传 → 缺值拒绝 → 置表 → 生成 → 验证 ----------
  console.log('[1] 正向替换全流程');
  const zipIn = new AdmZip();
  zipIn.addFile('汇总表-2026年10月.docx', makeDocx(['{{单位名称}}汇总表', '学生甲 {{项目A-zsx}}', '学生乙 {{项目B-ls}}']));
  zipIn.addFile('明细表-2026年10月.xlsx', Buffer.from('占位')); // 非法 xlsx 会被扫描跳过，只测 docx 主链路
  zipIn.addFile('说明.txt', Buffer.from('普通文件原样带走'));
  const fdUp = new FormData();
  fdUp.append('files', new Blob([zipIn.toBuffer()]), '模板包-2026年10月.zip');
  const up = await jfetch('/api/jobs', { method: 'POST', body: fdUp });
  check(up.status === 200 && up.data.jobId, '1a 上传 zip 并扫描');
  check(up.data.month === '2026年10月', '1b 中文文件名月份解析');
  check(!!up.data.tokens['单位名称'] && !!up.data.tokens['项目A-zsx'] && !!up.data.tokens['项目B-ls'], '1c 三个占位符全部识别');

  const gMissing = await jfetch(`/api/jobs/${up.data.jobId}/generate`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'forward', replacements: {} }),
  });
  check(gMissing.status === 400 && gMissing.data.error.includes('单位名称'), '1d 缺值阻断并列出缺失');

  await jfetch('/api/replacements', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ replacements: TABLE }),
  });

  const gOk = await jfetch(`/api/jobs/${up.data.jobId}/generate`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'forward', replacements: TABLE }),
  });
  check(gOk.status === 200 && gOk.data.download, '1e 生成成功并给出下载');
  check(gOk.data.filename === '成品-2026年10月.zip', '1f 成品命名含月份');

  const zipBuf = Buffer.from(await fetch(BASE + gOk.data.download).then((r) => r.arrayBuffer()));
  const outZip = new AdmZip(zipBuf);
  check(outZip.getEntries().some((e) => e.entryName === '说明.txt'), '1g 非模板文件原样带走');
  check(outZip.getEntries().some((e) => e.entryName.includes('2026年10月')), '1h 成品内文件名中文完好');
  let docOk = true, braces = false;
  for (const e of outZip.getEntries()) {
    if (!e.entryName.endsWith('.docx')) continue;
    const inner = new AdmZip(e.getData());
    const doc = inner.getEntry('word/document.xml').getData().toString('utf8');
    if (!doc.includes('某某研究中心汇总表') || !doc.includes('某某项目A技术研究课题') || !doc.includes('某某项目B工程设计课题')) docOk = false;
    if (doc.includes('{{')) braces = true;
  }
  check(docOk, '1i 全部占位符替换为正确全称');
  check(!braces, '1j 成品零残留 {{');
  const gone = await fetch(BASE + gOk.data.download);
  check(gone.status === 404, '1k 成品交付后服务器即删（二次下载 404）');

  // ---------- 2. 反向：全称 → 简称 ----------
  console.log('[2] 反向替换');
  const revDoc = makeDocx(['某某研究中心2026年度总结', '某某项目A技术研究课题：进展顺利', '某某项目B工程设计课题：完成80%']);
  const fdRev2 = new FormData();
  fdRev2.append('files', new Blob([revDoc]), '年度总结-2026年10月.docx');
  const upRev = await jfetch('/api/jobs', { method: 'POST', body: fdRev2 });
  check(upRev.status === 200, '2a 反向上传（docx 单文件）');
  check(Object.keys(upRev.data.tokens).length === 0, '2b 反向扫描无占位符（文档是成品）');

  const gRev = await jfetch(`/api/jobs/${upRev.data.jobId}/generate`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'reverse' }),
  });
  check(gRev.status === 200 && gRev.data.download, '2c 反向生成成功');
  const revZip = new AdmZip(Buffer.from(await fetch(BASE + gRev.data.download).then((r) => r.arrayBuffer())));
  const revDocEntry = revZip.getEntries().find((e) => e.entryName.endsWith('.docx'));
  const revInner = new AdmZip(revDocEntry.getData());
  const revOut = revInner.getEntry('word/document.xml').getData().toString('utf8');
  check(revOut.includes('单位名称2026年度总结'), '2d 全称换回键名（单位名称）');
  check(revOut.includes('项目A-zsx：进展顺利'), '2e 全称换回简称（含后缀原样写回）');
  check(revOut.includes('项目B-ls：完成80%'), '2f 第二条反向替换正确');
  check(!revOut.includes('某某项目A技术研究课题'), '2g 原全称已移除');

  // ---------- 3. 还原中心数据 ----------
  await jfetch('/api/sync/full', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ profiles: original.profiles, active: original.active }),
  });
  const after = (await jfetch('/api/store')).data;
  check(JSON.stringify(after.profiles) === JSON.stringify(original.profiles) && after.active === original.active,
    '3a 中心数据已还原为测试前状态');

  console.log(failed ? `\n${failed} 项失败` : '\n全部通过 — 正反向替换在运行中的中心上验证无误');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('CHECK_FAIL ' + e.message); process.exit(1); });
