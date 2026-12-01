'use strict';
// 引擎测试：直接跑在 Node 上，不需要 Electron。
// 用法：node test/run-tests.js <模板目录或zip路径> <临时输出目录>
// 断言基于对 2026年11月 真实模板包的勘察结果。

const fs = require('fs');
const os = require('os');
const path = require('path');
const { processXml, collectTokens, replaceLiterals, collectLiterals, collectTokenOccurrences, collectLiteralOccurrences } = require('../lib/engine');
const { scanSource, generate, processOfficeBuffer } = require('../lib/ooxml');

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

// ---------- 1. 纯 XML 层：run 拆分场景 ----------
console.log('[1] engine: 拆分 run 的合成用例');
const lookup = { '项目A-zx': '某某项目A研究课题全称' };

// 1a. 完整占位符在单个 w:t
eq(collectTokens('<w:p><w:r><w:t>{{项目A-zx}}</w:t></w:r></w:p>').get('项目A-zx'), 1, '1a 单run收集');
{
  const out = processXml('<w:p><w:r><w:t>{{项目A-zx}}</w:t></w:r></w:p>', lookup);
  check(out.includes('某某项目A研究课题全称') && !out.includes('{{'), '1a 单run替换');
}

// 1b. 占位符拆到两个 run（Word 常见）
{
  const xml = '<w:p><w:r><w:t>{{项</w:t></w:r><w:r><w:t>目A-zx}}</w:t></w:r></w:p>';
  eq([...collectTokens(xml)][0][0], '项目A-zx', '1b 跨run收集识别');
  const out = processXml(xml, lookup);
  check(out.includes('某某项目A研究课题全称') && !out.includes('{{'), '1b 跨run替换');
  eq((out.match(/<w:t/g) || []).length, (out.match(/<\/w:t>/g) || []).length, '1b w:t 开闭标签平衡');
}

// 1c. '}}' 本身被拆开
{
  const xml = '<w:p><w:r><w:t>{{项目A-zx</w:t></w:r><w:r><w:t>}</w:t></w:r><w:r><w:t>}</w:t></w:r></w:p>';
  eq([...collectTokens(xml)][0][0], '项目A-zx', '1c 右括号拆分收集');
  const out = processXml(xml, lookup);
  check(out.includes('某某项目A研究课题全称') && !out.includes('{{'), '1c 右括号拆分替换');
}

// 1d. 中间夹证明错误标签 <w:proofErr/>
{
  const xml = '<w:p><w:r><w:t>{{项</w:t></w:r><w:proofErr w:type="spellStart"/><w:r><w:t>目A-zx}}</w:t></w:r></w:p>';
  eq([...collectTokens(xml)][0][0], '项目A-zx', '1d 夹杂标签收集');
  check(!processXml(xml, lookup).includes('{{'), '1d 夹杂标签替换');
}

// 1e. XML 属性中的同名串不被触碰（xlsx sheet 名保护原理）
{
  const xml = '<sheet name="2026.11 项目A-zx-1"/><w:t>{{项目A-zx}}</w:t>';
  const out = processXml(xml, lookup);
  check(out.includes('name="2026.11 项目A-zx-1"'), '1e 属性不被修改');
  check(out.includes('>某某项目A研究课题全称<'), '1e 文本被替换');
}

// 1f. 未匹配的占位符原样保留
{
  const xml = '<w:t>{{没有-zz}}</w:t>';
  eq(processXml(xml, lookup), xml, '1f 未匹配原样保留');
}

// 1g. XML 转义
{
  const out = processXml('<w:t>{{a-b}}</w:t>', { 'a-b': 'A&B<C>' });
  check(out.includes('A&amp;B&lt;C&gt;'), '1g 替换文本 XML 转义');
}

// 1h. 嵌套/畸形不失控
{
  const xml = '<w:t>{{a{b}}<w:t>{{ok-zz}}</w:t>';
  const out = processXml(xml, { 'ok-zz': '好' });
  check(out.includes('好'), '1h 畸形输入不崩溃且后续正常替换');
}

// ---------- 2. 真实模板包：扫描（预期值来自 test/real-fixtures.json，不入库） ----------
const tplArg = process.argv[2];
if (!tplArg) {
  console.log('未提供真实模板路径，跳过真实模板测试（用法：node test/run-tests.js <zip或文件夹>）');
  process.exit(failed ? 1 : 0);
}
const fixturesPath = path.join(__dirname, 'real-fixtures.json');
if (!fs.existsSync(fixturesPath)) {
  console.log('缺少 test/real-fixtures.json（真实模板的预期值，不入库）。');
  console.log('可复制 test/real-fixtures.example.json 按你的真实模板填写后重跑。跳过真实模板测试。');
  process.exit(failed ? 1 : 0);
}
const FX = JSON.parse(fs.readFileSync(fixturesPath, 'utf8'));
const isZip = tplArg.toLowerCase().endsWith('.zip');
const kind = isZip ? 'zip' : 'folder';
console.log('[2] scan: 真实模板 ' + path.basename(tplArg));

const scan = scanSource(tplArg, kind);
const byRel = Object.fromEntries(scan.templates.map((t) => [path.basename(t.rel), t.tokens]));

const summary = byRel['研究生助研津贴发放情况汇总表-2026年11月.docx'];
eq(summary, FX.summaryTokens, '汇总表 docx 占位符计数');

const intern = byRel['研究生助研津贴发放情况汇总表（实习生）-2026年11月.docx'];
check(intern['单位名称'] >= 1, '实习生 docx 含 单位名称');
check(intern[FX.internAbsentToken] === undefined, `实习生 docx 不含 ${FX.internAbsentToken}`);

const mx = byRel['研究生助研津贴发放明细表-2026年11月.xlsx'];
eq(mx, FX.mxTokens, '明细表 xlsx 计数');
const sm = byRel['研究生助研津贴发放说明表-2026年11月.xlsx'];
eq(sm, FX.smTokens, '说明表 xlsx 计数');

eq(scan.month, '2026年11月', '文件名解析月份');

// ---------- 3. 真实模板包：生成 + 安全网复扫 ----------
console.log('[3] generate: 生成与验证');
const outDir = process.argv[3] || path.join(os.tmpdir(), 'template-replacer-test-out');
fs.rmSync(outDir, { recursive: true, force: true });

const FULLNAMES = FX.fullnames;
const gen = generate(tplArg, kind, outDir, { forward: FULLNAMES });
eq(gen.leftovers, [], '成品复扫零残留 {{');
eq(gen.files.length, scan.templates.length, 'office 文件全部写出');

// 逐文件复核：全称出现次数 == 原占位符次数
for (const t of scan.templates) {
  const base = path.basename(t.rel);
  const buf = fs.readFileSync(path.join(outDir, t.rel));
  const { tokens } = processOfficeBuffer(buf, null);
  eq([...tokens.keys()], [], base + ' 零占位符');
  const replacedObj = gen.files.find((f) => path.basename(f.rel) === base).replaced;
  for (const [tok, n] of Object.entries(t.tokens)) {
    eq(replacedObj[tok], n, base + ' 替换次数 ' + tok);
  }
}

// xlsx sheet 名必须保持原样
const AdmZip = require('adm-zip');
{
  const outZip = new AdmZip(fs.readFileSync(path.join(outDir, '研究生助研津贴发放明细表-2026年11月.xlsx')));
  const wb = outZip.getEntry('xl/workbook.xml').getData().toString('utf8');
  check(wb.includes(FX.sheetNameFragment), 'xlsx sheet 名保持原样');
  const ss = outZip.getEntry('xl/sharedStrings.xml').getData().toString('utf8');
  check(ss.includes(FX.mxCellPrefix + FULLNAMES[FX.mxSampleToken]), 'xlsx sharedStrings 已替换');
}

// 重复生成（覆盖）不报错
const gen2 = generate(tplArg, kind, outDir, { forward: FULLNAMES });
eq(gen2.leftovers, [], '重复生成直接覆盖成功');

// ---------- 4. 反向替换：字面量引擎 ----------
console.log('[4] engine: 反向字面量替换');
{
  const xml = '<sheet name="全称研究"/><w:r><w:t>某某全称研</w:t></w:r><w:r><w:t>究&amp;报告</w:t></w:r>';
  const pairs = [
    { search: '某某全称研究', replace: '简称A' },
    { search: '全称', replace: '简称B' },
  ];
  const r = replaceLiterals(xml, pairs);
  check(r.xml.includes('<w:t>简称A</w:t>'), '4a 跨 run 命中长词并替换');
  check(!r.xml.includes('某某'), '4a 长词原文移除');
  check(r.xml.includes('&amp;报告'), '4a 实体保留');
  check(r.xml.includes('name="全称研究"'), '4a 属性不被触碰');
  eq([...r.counts], [['某某全称研究', 1]], '4a 替换计数（长词遮蔽短词）');
  eq([...collectLiterals(xml, pairs)], [['某某全称研究', 1], ['全称', 1]], '4b collect 计数');
}
{
  // 长度降序 + 空词跳过
  const r = replaceLiterals('<w:t>AAB</w:t>', [
    { search: 'AAB', replace: 'X' },
    { search: 'AA', replace: 'Y' },
    { search: '', replace: 'Z' },
  ]);
  check(r.xml.includes('<w:t>X</w:t>'), '4c 长词优先不被短词遮蔽');
  eq(r.counts.get(''), undefined, '4c 空 search 不参与');
}
{
  // 值出现在另一个值的内部时，长者先替换
  const r = replaceLiterals('<w:t>某某项目B研究项目</w:t>', [
    { search: '某某项目B研究项目', replace: 'K1' },
    { search: '项目B', replace: 'K2' },
  ]);
  check(r.xml.includes('<w:t>K1</w:t>'), '4d 包含关系的值长者先命中');
  eq(r.counts.get('项目B'), undefined, '4d 短值不再重复命中');
}

// ---------- 5. 真实文件：正向 → 反向 回环 ----------
console.log('[5] roundtrip: 正向成品 → 反向');
const revDir = outDir + '-reverse';
fs.rmSync(revDir, { recursive: true, force: true });
const pairs = Object.entries(FULLNAMES)
  .map(([k, v]) => ({ search: v, replace: k }))
  .sort((a, b) => b.search.length - a.search.length);
const revScan = require('../lib/ooxml').scanReverse(outDir, 'folder', pairs);
const hitTotal = Object.values(revScan.totals).reduce((a, b) => a + b, 0);
check(hitTotal > 0, '5a 正向成品中扫到值');

const rev = generate(outDir, 'folder', revDir, { reverse: pairs });
eq(rev.leftovers, [], '5b 反向生成无正向残留检查');
for (const t of scan.templates) {
  const base = path.basename(t.rel);
  const replacedObj = rev.files.find((f) => path.basename(f.rel) === base).replaced;
  for (const [tok, n] of Object.entries(t.tokens)) {
    const fullName = FULLNAMES[tok];
    eq(replacedObj[fullName], n, base + ' 反向替换次数 ' + tok);
  }
}
// 复扫：值应全部换回键
const after = require('../lib/ooxml').scanReverse(revDir, 'folder', pairs);
const remainTotal = Object.values(after.totals).reduce((a, b) => a + b, 0);
eq(remainTotal, 0, '5c 反向成品中值零残留');
const AdmZipRt = require('adm-zip');
{
  const doc = new AdmZipRt(fs.readFileSync(path.join(revDir, '研究生助研津贴发放情况汇总表-2026年11月.docx')));
  const text = doc.getEntry('word/document.xml').getData().toString('utf8');
  check(text.includes(FX.mxSampleToken), '5d 键原样写回（含后缀）');
  check(!text.includes('【全称】'), '5d 全称已移除');
}

// ---------- 6. 单文件模式 ----------
console.log('[6] single-file: 单个 docx 直接处理');
const AdmZipSF = require('adm-zip');
{
  // 准备一个落盘的单独 docx
  const tmpDocx = path.join(os.tmpdir(), 'sf-研究生助研津贴发放情况汇总表-2026年11月.docx');
  if (kind === 'zip') {
    const z = new AdmZipSF(fs.readFileSync(tplArg));
    fs.writeFileSync(tmpDocx, z.getEntry('研究生助研津贴发放情况汇总表-2026年11月.docx').getData());
  } else {
    fs.copyFileSync(path.join(tplArg, '研究生助研津贴发放情况汇总表-2026年11月.docx'), tmpDocx);
  }
  const sfScan = scanSource(tmpDocx, 'file');
  eq(sfScan.templates.length, 1, '6a 单文件扫描出 1 个模板');
  eq(sfScan.templates[0].tokens, summary, '6b 单文件占位符计数一致');
  eq(sfScan.month, '2026年11月', '6c 单文件解析月份');

  const sfOut = path.join(os.tmpdir(), 'sf-out');
  fs.rmSync(sfOut, { recursive: true, force: true });
  const sfGen = generate(tmpDocx, 'file', sfOut, { forward: FULLNAMES });
  eq(sfGen.leftovers, [], '6d 单文件生成零残留');
  eq(fs.readdirSync(sfOut).length, 1, '6e 输出目录仅 1 个成品');
  const revOut = sfOut + '-rev';
  const revPairs = Object.entries(FULLNAMES)
    .map(([k, v]) => ({ search: v, replace: k }))
    .sort((a, b) => b.search.length - a.search.length);
  const sfRev = generate(sfOut, 'folder', revOut, { reverse: revPairs });
  const sfRevFile = sfRev.files[0];
  check(sfRevFile && sfRevFile.replaced[FULLNAMES[FX.mxSampleToken]] === FX.summaryTokens[FX.mxSampleToken], '6f 单文件反向回环');
  fs.rmSync(sfOut, { recursive: true, force: true });
  fs.rmSync(revOut, { recursive: true, force: true });
  fs.unlinkSync(tmpDocx);
}

// ---------- 7. 预览：位置与上下文收集 ----------
console.log('[7] engine: 预览位置收集');
{
  const xml = '<w:p><w:r><w:t>前文{{项</w:t></w:r><w:r><w:t>目A-zx}}后文</w:t></w:r></w:p>';
  const occ = collectTokenOccurrences(xml);
  eq(occ.length, 1, '7a 占位符位置收集（跨 run）');
  eq(occ[0].name, '项目A-zx', '7a 识别名称');
  check(occ[0].before.includes('前文'), '7a 前文上下文');
  check(occ[0].after.includes('后文'), '7a 后文上下文');
}
{
  const occ = collectLiteralOccurrences('<w:t>某某项目B研究</w:t>', [{ search: '项目B', replace: 'X' }]);
  eq(occ.length, 1, '7b 字面量位置收集');
  check(occ[0].before.includes('某某'), '7b 前文上下文');
}

console.log(failed ? `\n${failed} 项失败` : '\n全部通过');
process.exit(failed ? 1 : 0);
