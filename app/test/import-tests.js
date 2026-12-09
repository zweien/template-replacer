'use strict';
// 导入与解析规则测试：resolveToken 规则 + importer（csv/xlsx）。

const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const { resolveToken } = require('../lib/resolve');
const { parseCsvText, extractMappings, parseMappingFile } = require('../lib/importer');

let failed = 0;
function check(cond, msg) {
  if (cond) console.log('  ok  ' + msg);
  else { failed++; console.log('  FAIL ' + msg); }
}
function sortedKeyString(v) {
  if (Array.isArray(v)) return '[' + v.map(sortedKeyString).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + sortedKeyString(v[k])).join(',') + '}';
  }
  return JSON.stringify(v);
}
function eq(actual, expected, msg) {
  check(sortedKeyString(actual) === sortedKeyString(expected), msg + '  实际=' + JSON.stringify(actual));
}

// ---------- 1. resolveToken 解析规则 ----------
console.log('[1] resolveToken: 精确/前缀规则');
{
  const m = { '项目A-zsx': '全称B', '项目A': '全称A' };
  const r = resolveToken('项目A-zsx', m);
  eq([r.value, r.rule], ['全称B', 'exact'], '精确匹配优先于前缀');
}
{
  const r = resolveToken('项目A-zsx', { '项目A': '全称A' });
  eq([r.value, r.rule, r.key], ['全称A', 'prefix', '项目A'], '无精确时前缀兜底');
}
{
  const r = resolveToken('项目A-zsx', { '典': '全称短', '项目A': '全称长' });
  eq(r.value, '全称长', '多个前缀候选取最长简称');
}
{
  eq(resolveToken('项目C-ls', { '项目B': 'X' }), null, '无匹配返回 null');
}
{
  eq(resolveToken('项目A', { '项目A-zsx': 'B' }), null, '反向不匹配（键含后缀、token 不含）');
}
{
  const r = resolveToken('项目A-abc', { '项目A-zsx': 'B' });
  eq(r, null, '后缀不同的键不做前缀匹配（键必须本身是简称）');
}

// ---------- 2. CSV ----------
console.log('[2] importer: CSV');
{
  const rows = parseCsvText('简称,全称\r\n项目A-zsx,全称一\r\n项目B,全称二\r\n');
  const { mappings, rows: n } = extractMappings(rows);
  eq(mappings, { '项目A-zsx': '全称一', '项目B': '全称二' }, 'CRLF + 表头识别');
  eq(n, 2, '有效行数');
}
{
  const rows = parseCsvText('项目A-zsx,全称三\n项目B,全称四');
  const { mappings } = extractMappings(rows);
  eq(mappings, { '项目A-zsx': '全称三', '项目B': '全称四' }, '无表头默认第1、2列');
}
{
  const rows = parseCsvText('全称,简称\n全称X,项目A\n');
  const { mappings } = extractMappings(rows);
  eq(mappings, { '项目A': '全称X' }, '表头列序颠倒（全称在前）');
}
{
  const rows = parseCsvText('"简称","全称"\n"带,逗号","全称,含逗号"\n');
  const { mappings } = extractMappings(rows);
  eq(mappings, { '带,逗号': '全称,含逗号' }, '引号包裹的字段');
}
{
  // 环境支持 GBK 解码（Windows 中文 Excel 另存的 ANSI CSV 依赖它）
  eq(new TextDecoder('gbk').decode(Buffer.from([0xd6, 0xd0])), '中', '环境支持 GBK 解码');
}
{
  // 真实文件级测试：utf8 与 BOM
  const tmp = path.join(__dirname, 'tmp-mapping.csv');
  fs.writeFileSync(tmp, '简称,全称\n测试-kk,测试全称\n', 'utf8');
  eq(parseMappingFile(tmp).mappings, { '测试-kk': '测试全称' }, 'csv 文件级 utf8');
  fs.writeFileSync(tmp, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('简称,全称\n测试-kk,测试全称B\n', 'utf8')]));
  eq(parseMappingFile(tmp).mappings, { '测试-kk': '测试全称B' }, 'csv 文件级 UTF-8 BOM');
  fs.unlinkSync(tmp);
}

// ---------- 3. xlsx（构造极简包） ----------
console.log('[3] importer: xlsx');
function buildMinimalXlsx(shared, sheetXml) {
  const zip = new AdmZip();
  zip.addFile('[Content_Types].xml', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
      <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
      <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
    </Types>`));
  zip.addFile('_rels/.rels', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
    </Relationships>`));
  zip.addFile('xl/workbook.xml', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets>
    </workbook>`));
  zip.addFile('xl/_rels/workbook.xml.rels', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
    </Relationships>`));
  const si = shared.map((s) => `<si><t>${s}</t></si>`).join('');
  zip.addFile('xl/sharedStrings.xml', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${shared.length}" uniqueCount="${shared.length}">${si}</sst>`));
  zip.addFile('xl/worksheets/sheet1.xml', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${sheetXml}</worksheet>`));
  return zip.toBuffer();
}

{
  const buf = buildMinimalXlsx(
    ['简称', '全称', '项目A-zsx', '全称一', '全称二'],
    `<sheetData>
      <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
      <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" t="s"><v>3</v></c></row>
      <row r="3"><c r="A3" t="inlineStr"><is><t>项目B</t></is></c><c r="B3" t="s"><v>4</v></c></row>
    </sheetData>`);
  const tmp = path.join(__dirname, 'tmp-mapping.xlsx');
  fs.writeFileSync(tmp, buf);
  const { mappings, rows } = parseMappingFile(tmp);
  eq(mappings, { '项目A-zsx': '全称一', '项目B': '全称二' }, 'xlsx 共享字符串 + inlineStr + 表头');
  eq(rows, 2, 'xlsx 有效行数');
  fs.unlinkSync(tmp);
}
{
  // 空单元格被跳过时按 r 属性定位（B 列留空）
  const buf = buildMinimalXlsx(
    ['项目A-zsx', '全称五'],
    `<sheetData>
      <row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>
    </sheetData>`);
  const grid = require('../lib/importer').parseXlsxGrid(buf);
  eq(grid[0], { '0': '项目A-zsx', '2': '全称五' }, 'r 属性定位列（B 空跳到 C）');
}

// ---------- 4. 统一替换表：导出回环 ----------
console.log('[4] exporter: 导出并回读');
const { exportMappingsFile } = require('../lib/importer');
{
  const table = {
    '单位名称': '某某研究中心',
    '中心名': '某某中心',
    '项目A-zsx': '全称一',
    '项目B': '全称三',
  };
  const tmpX = path.join(__dirname, 'tmp-export.xlsx');
  const tmpC = path.join(__dirname, 'tmp-export.csv');
  eq(exportMappingsFile(tmpX, table), 4, 'xlsx 导出条数');
  eq(exportMappingsFile(tmpC, table), 4, 'csv 导出条数');
  eq(parseMappingFile(tmpX).mappings, table, 'xlsx 导出→导入回环一致');
  eq(parseMappingFile(tmpC).mappings, table, 'csv 导出→导入回环一致');
  // 导出的文件自带表头（占位符名/替换值），应被表头识别跳过而非当成数据
  const { rows } = parseMappingFile(tmpX);
  eq(rows, 4, '导出表头不混入数据行');
  fs.unlinkSync(tmpX);
  fs.unlinkSync(tmpC);
}

// ---------- 5. xlsx 多 sheet：替换表不在第一个 sheet ----------
console.log('[5] importer: 多 sheet 选择');
function buildTwoSheetXlsx(shared, sheet1Xml, sheet2Xml) {
  const zip = new AdmZip();
  zip.addFile('[Content_Types].xml', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
      <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
      <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
      <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
    </Types>`));
  zip.addFile('_rels/.rels', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
    </Relationships>`));
  zip.addFile('xl/workbook.xml', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <sheets><sheet name="封面" sheetId="1" r:id="rId1"/><sheet name="对应表" sheetId="2" r:id="rId2"/></sheets>
    </workbook>`));
  zip.addFile('xl/_rels/workbook.xml.rels', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
      <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
    </Relationships>`));
  const si = shared.map((s) => `<si><t>${s}</t></si>`).join('');
  zip.addFile('xl/sharedStrings.xml', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${shared.length}" uniqueCount="${shared.length}">${si}</sst>`));
  const wrap = (rows) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`;
  zip.addFile('xl/worksheets/sheet1.xml', Buffer.from(wrap(sheet1Xml)));
  zip.addFile('xl/worksheets/sheet2.xml', Buffer.from(wrap(sheet2Xml)));
  return zip.toBuffer();
}
{
  const buf = buildTwoSheetXlsx(
    ['项目A-zsx', '全称一', '项目B', '全称三'],
    `<row r="1"><c r="A1" t="inlineStr"><is><t>某某单位替换说明（封面）</t></is></c></row>`,
    `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
      <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" t="s"><v>3</v></c></row>`);
  const tmp = path.join(__dirname, 'tmp-two-sheet.xlsx');
  fs.writeFileSync(tmp, buf);
  const r = parseMappingFile(tmp);
  eq(r.mappings, { '项目A-zsx': '全称一', '项目B': '全称三' }, '第二个 sheet 的替换表被识别');
  eq(r.sheet, '对应表', '报告来源 sheet 名');
  eq(r.rows, 2, '有效行数');
  fs.unlinkSync(tmp);
}

// ---------- 6. store 读写回环与旧格式迁移 ----------
console.log('[6] store: 回环与迁移');
const os = require('os');
{
  const store = require('../lib/store');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-test-'));
  store.saveActive(dir, { '单位名称': '某中心', '项目A-zsx': '全称一' });
  const loaded = store.load(dir);
  eq(loaded.replacements, { '单位名称': '某中心', '项目A-zsx': '全称一' }, 'saveActive→load 回环');
  // 旧格式迁移：unitFields + mappings 合并；mappings 覆盖同键
  fs.writeFileSync(path.join(dir, 'store.json'), JSON.stringify({
    unitFields: { '单位名称': '旧单位', '中心名': '旧中心' },
    unitName: '更旧的单位',
    mappings: { '项目B': '旧全称', '单位名称': '新单位' },
  }));
  eq(store.load(dir).replacements, {
    '单位名称': '新单位',
    '中心名': '旧中心',
    '项目B': '旧全称',
  }, '旧格式迁移且 mappings 优先');
  // 混合：replacements 优先于旧字段
  fs.writeFileSync(path.join(dir, 'store.json'), JSON.stringify({
    mappings: { '项目B': '旧全称' },
    replacements: { '项目B': '新全称' },
  }));
  eq(store.load(dir).replacements, { '项目B': '新全称' }, 'replacements 优先于旧字段');
  // 损坏文件 → 空表不崩溃
  fs.writeFileSync(path.join(dir, 'store.json'), '{broken');
  eq(store.load(dir).replacements, {}, '损坏文件返回空表');
  fs.rmSync(dir, { recursive: true, force: true });
}

// ---------- 7. store 多替换表 profile ----------
console.log('[7] store: 多替换表 profile');
const os7 = require('os');
{
  const store = require('../lib/store');
  const dir = fs.mkdtempSync(path.join(os7.tmpdir(), 'store-profile-'));
  fs.writeFileSync(path.join(dir, 'store.json'), JSON.stringify({ replacements: { '单位名称': '某中心' } }));
  let s = store.load(dir);
  eq(Object.keys(s.profiles), ['默认'], '旧单表迁移为默认 profile');
  eq(s.active, '默认', '激活默认 profile');

  store.addProfile(dir, '其他场景');
  s = store.switchProfile(dir, '其他场景');
  eq(s.active, '其他场景', '切换 profile');
  store.saveActive(dir, { '键X': '值X' });
  s = store.load(dir);
  eq(s.replacements, { '键X': '值X' }, 'saveActive 写入激活 profile');
  eq(s.profiles['默认'], { '单位名称': '某中心' }, '默认 profile 不受影响');

  s = store.renameProfile(dir, '其他场景', '场景二');
  eq(s.active, '场景二', '重命名保持激活');
  check(!!s.profiles['场景二'], '重命名生效');

  s = store.deleteProfile(dir, '场景二');
  eq(s.active, '默认', '删除激活表后回到剩余第一个');
  eq(Object.keys(s.profiles), ['默认'], '删除生效');
  fs.rmSync(dir, { recursive: true, force: true });
}

// ---------- 8. 当场补录落表（默认勾选场景回归） ----------
console.log('[8] store: persistAdhoc');
{
  const store = require('../lib/store');
  const dir = fs.mkdtempSync(path.join(os7.tmpdir(), 'store-adhoc-'));
  store.saveActive(dir, { '单位名称': '某中心' });
  // 模拟：用户输入了两个新占位符的值，勾选框保持默认勾选（未点击）
  const loaded = store.persistAdhoc(dir, ['新项目-kk', '空值项'], { '新项目-kk': '新项目全称', '空值项': '' });
  eq(loaded.active, '默认', 'persistAdhoc 写入激活 profile');
  eq(loaded.replacements, { '单位名称': '某中心', '新项目-kk': '新项目全称' }, '补录落表且空值跳过');
  // 重复生成（覆盖）幂等
  store.persistAdhoc(dir, ['新项目-kk'], { '新项目-kk': '新项目全称' });
  eq(store.load(dir).replacements['新项目-kk'], '新项目全称', '重复落表幂等');
  fs.rmSync(dir, { recursive: true, force: true });
}

// ---------- 8. 中心服务端到端：桌面 sync.js 推/拉 ----------
console.log('[8] center e2e: spawn 服务 → 推送 → 拉取');
const os8 = require('os');
const e2e = (async () => {
  const { spawn } = require('child_process');
  const sync = require('../lib/sync');
  const serverJs = path.join(__dirname, '..', '..', 'server', 'server.js');
  const dataDir = fs.mkdtempSync(path.join(os8.tmpdir(), 'center-e2e-'));
  const child = spawn(process.execPath, [serverJs], {
    env: { ...process.env, DATA_DIR: dataDir, PORT: '8793' },
    stdio: 'ignore',
  });
  try {
    let ready = false;
    for (let i = 0; i < 30 && !ready; i++) {
      await new Promise((r) => setTimeout(r, 200));
      try { await fetch('http://localhost:8793/api/version'); ready = true; } catch { /* 未就绪 */ }
    }
    check(ready, '8e-0 中心服务启动');

    const url = 'http://localhost:8793';
    const v = await sync.testConnection(url);
    check(!!v.version, '8a 测试连接');
    const pushed = await sync.push(url, {
      profiles: { '默认': { '单位名称': '某中心', '项目A-zsx': '全称A' }, '场景二': { '键Y': '值Y' } },
      active: '默认',
    });
    eq(pushed.total, 3, '8b 推送条目数');
    const pulled = await sync.pull(url);
    eq(pulled.profiles, { '默认': { '单位名称': '某中心', '项目A-zsx': '全称A' }, '场景二': { '键Y': '值Y' } }, '8c 拉取与推送一致');
    eq(pulled.active, '默认', '8d 激活 profile 一致');

    // 对外集成端点
    const table = await fetch(url + '/api/table').then((r) => r.json());
    eq(table, { '单位名称': '某中心', '项目A-zsx': '全称A' }, '8e /api/table 扁平键值表');
    const tableB = await fetch(url + '/api/table?profile=' + encodeURIComponent('场景二')).then((r) => r.json());
    eq(tableB, { '键Y': '值Y' }, '8f /api/table?profile 指定 profile');
    const prof = await fetch(url + '/api/profiles').then((r) => r.json());
    eq(prof, { profiles: ['默认', '场景二'], active: '默认' }, '8g /api/profiles 清单');
    const pre = await fetch(url + '/api/table', { method: 'OPTIONS' });
    eq(pre.status, 204, '8h OPTIONS 预检放行');
    check(!!pre.headers.get('access-control-allow-origin'), '8i CORS 头存在');
    const missing = await fetch(url + '/api/table?profile=不存在');
    eq(missing.status, 404, '8j 未知 profile 返回 404');
  } finally {
    child.kill();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
})();

// ---------- 9. 管理员口令鉴权 ----------
console.log('[9] center auth: ADMIN_PASS');
const e2eAuth = (async () => {
  const { spawn } = require('child_process');
  const sync = require('../lib/sync');
  const serverJs = path.join(__dirname, '..', '..', 'server', 'server.js');
  const dataDir = fs.mkdtempSync(path.join(os8.tmpdir(), 'center-auth-'));
  const child = spawn(process.execPath, [serverJs], {
    env: { ...process.env, DATA_DIR: dataDir, PORT: '8794', ADMIN_PASS: 'secret123' },
    stdio: 'ignore',
  });
  try {
    let ready = false;
    for (let i = 0; i < 30 && !ready; i++) {
      await new Promise((r) => setTimeout(r, 200));
      try { await fetch('http://localhost:8794/api/version'); ready = true; } catch { /* 未就绪 */ }
    }
    const url = 'http://localhost:8794';
    const storeRes = await fetch(url + '/api/store');
    check(storeRes.ok, '9a 读操作无口令开放');
    const w = await fetch(url + '/api/replacements', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: '{"replacements":{}}',
    });
    eq(w.status, 401, '9b 无口令写被拒 401');
    let msg = '';
    try { await sync.push(url, { profiles: { A: {} }, active: 'A' }); }
    catch (e) { msg = e.message; }
    check(msg.includes('管理员口令'), '9c 推送无口令提示需要口令');
    const r = await sync.push(url, { profiles: { A: { '键': '值' } }, active: 'A' }, 'secret123');
    eq(r.total, 1, '9d 带口令推送成功');
    const chk = await fetch(url + '/api/admin/check', { headers: { 'x-admin-pass': 'wrong' } });
    eq(chk.status, 401, '9e 错误口令被拒');
  } finally {
    child.kill();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
})();

// ---------- 10. 网页在线替换：上传 → 生成 → 下载 ----------
console.log('[10] center web: 上传模板在线生成');
const e2eWeb = (async () => {
  const { spawn } = require('child_process');
  const serverJs = path.join(__dirname, '..', '..', 'server', 'server.js');
  const dataDir = fs.mkdtempSync(path.join(os8.tmpdir(), 'center-web-'));
  const child = spawn(process.execPath, [serverJs], {
    env: { ...process.env, DATA_DIR: dataDir, PORT: '8795' },
    stdio: 'ignore',
  });
  try {
    let ready = false;
    for (let i = 0; i < 30 && !ready; i++) {
      await new Promise((r) => setTimeout(r, 200));
      try { await fetch('http://localhost:8795/api/version'); ready = true; } catch { /* 未就绪 */ }
    }
    check(ready, '10-0 中心服务启动');
    const url = 'http://localhost:8795';

    // 构造演示 docx（中文文件名）
    const d = new AdmZip();
    d.addFile('[Content_Types].xml', Buffer.from(
      `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`));
    d.addFile('_rels/.rels', Buffer.from(
      `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`));
    d.addFile('word/document.xml', Buffer.from(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>` +
      ['{{单位名称}}汇总表', '学生甲 {{项目A-zsx}}', '学生乙 {{项目B-ls}}'].map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join('') +
      `</w:body></w:document>`));
    const docxBuf = d.toBuffer();

    const fd = new FormData();
    fd.append('files', new Blob([docxBuf]), '演示汇总表-2026年10月.docx');
    const up = await fetch(url + '/api/jobs', { method: 'POST', body: fd }).then((r) => r.json());
    eq(up.month, '2026年10月', '10a 上传扫描月份（中文文件名经 latin1 还原）');
    eq(up.tokens, { '单位名称': 1, '项目A-zsx': 1, '项目B-ls': 1 }, '10b token 计数');

    const g1 = await fetch(url + `/api/jobs/${up.jobId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'forward', replacements: {} }),
    });
    eq(g1.status, 400, '10c 缺替换值被拒');

    const g2 = await fetch(url + `/api/jobs/${up.jobId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'forward', replacements: { '单位名称': '某某中心', '项目A-zsx': '全称A', '项目B-ls': '全称B' } }),
    }).then((r) => r.json());
    check(!!g2.download, '10d 生成并给出下载地址');

    const zipBuf = Buffer.from(await fetch(url + g2.download).then((r) => r.arrayBuffer()));
    const zip = new AdmZip(zipBuf);
    const docEntry = zip.getEntries().find((e) => e.entryName.endsWith('.docx'));
    const innerDocx = new AdmZip(docEntry.getData());
    const doc = innerDocx.getEntry('word/document.xml').getData().toString('utf8');
    check(doc.includes('某某中心汇总表') && doc.includes('全称A') && doc.includes('全称B') && !doc.includes('{{'), '10e 成品内容正确（两层解包）');
    check(zip.getEntries().some((e) => e.entryName.includes('2026年10月')), '10f zip 内文件名中文完好');
  } finally {
    child.kill();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
})();

// ---------- 汇总 ----------
Promise.all([e2e, e2eAuth, e2eWeb]).then(() => {
  console.log(failed ? `\n${failed} 项失败` : '\n全部通过');
  process.exit(failed ? 1 : 0);
}).catch((e) => {
  failed++;
  console.log(`  FAIL e2e 异常: ${e.message}`);
  console.log(failed ? `\n${failed} 项失败` : '\n全部通过');
  process.exit(1);
});
