'use strict';
// Office 文档（.docx/.xlsx）与模板包（zip/文件夹）的读取、替换、写出。
// 唯一依赖 adm-zip（纯 JS），满足「零原生模块」约束（见 ADR-0001）。

const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const { processXml, collectTokens, replaceLiterals, collectLiterals, collectTokenOccurrences, collectLiteralOccurrences } = require('./engine');

const OFFICE_EXTS = ['.docx', '.xlsx'];

function isOfficeFile(rel) {
  return OFFICE_EXTS.includes(path.extname(rel).toLowerCase());
}

// 处理一个 office 文件 Buffer：对包内所有 .xml 部件做替换，其余部件原样保留。
// op：
//   null                     —— 仅收集占位符（不写）
//   { forward: lookup }      —— 正向：{{占位符}} → 值（写）
//   { reverse: pairs }       —— 反向：值（字面量）→ 键（写），pairs 按 search 长度降序
//   { reverseScan: pairs }   —— 反向扫描：仅统计字面量出现次数（不写）
// 返回 { buf, tokens: Map(发现侧计数), replaced: Map(应用计数) }。
// 说明：xlsx 的 sheet 名在 xl/workbook.xml 的「属性」中，引擎只碰文本层，
// 因此两种模式都不会改 sheet 名。
function processOfficeBuffer(buf, op) {
  const zip = new AdmZip(buf);
  const tokens = new Map();
  const replaced = new Map();
  const write = !!(op && (op.forward || op.reverse));
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;
    if (!entry.entryName.toLowerCase().endsWith('.xml')) continue;
    const xml = entry.getData().toString('utf8');
    let outXml = xml;
    if (op && op.forward) {
      const stats = { found: new Map(), replaced: new Map() };
      outXml = processXml(xml, op.forward, stats);
      for (const [k, v] of stats.replaced) replaced.set(k, (replaced.get(k) || 0) + v);
      for (const [k, v] of stats.found) tokens.set(k, (tokens.get(k) || 0) + v);
    } else if (op && op.reverse) {
      const { xml: rxml, counts } = replaceLiterals(xml, op.reverse);
      outXml = rxml;
      for (const [k, v] of counts) replaced.set(k, (replaced.get(k) || 0) + v);
    } else if (op && op.reverseScan) {
      const counts = collectLiterals(xml, op.reverseScan);
      for (const [k, v] of counts) tokens.set(k, (tokens.get(k) || 0) + v);
    } else {
      const stats = { found: new Map(), replaced: new Map() };
      outXml = processXml(xml, null, stats);
      for (const [k, v] of stats.found) tokens.set(k, (tokens.get(k) || 0) + v);
    }
    if (write) zip.updateFile(entry.entryName, Buffer.from(outXml, 'utf8'));
  }
  return { buf: write ? zip.toBuffer() : null, tokens, replaced };
}

// 列出输入源中的全部文件。kind: 'zip' | 'file'（单个 docx/xlsx）| 'folder'
// 返回 [{ rel, data: Buffer }]，保留 zip 内/文件夹下的相对路径。
function listFiles(sourcePath, kind) {
  const files = [];
  if (kind === 'zip') {
    const zip = new AdmZip(sourcePath);
    for (const entry of zip.getEntries()) {
      if (entry.isDirectory) continue;
      files.push({ rel: entry.entryName.replace(/\\/g, '/'), data: entry.getData() });
    }
  } else if (kind === 'file') {
    files.push({ rel: path.basename(sourcePath), data: fs.readFileSync(sourcePath) });
  } else {
    const base = sourcePath;
    const walk = (dir) => {
      for (const name of fs.readdirSync(dir)) {
        const abs = path.join(dir, name);
        const st = fs.statSync(abs);
        if (st.isDirectory()) walk(abs);
        else files.push({ rel: path.relative(base, abs).replace(/\\/g, '/'), data: fs.readFileSync(abs) });
      }
    };
    walk(base);
  }
  return files;
}

// 从文件名解析「年份月」，如 `xx-2026年11月.docx` → `2026年11月`
function parseMonth(relFiles) {
  const re = /(\d{4})年(\d{1,2})月/;
  for (const f of relFiles) {
    const m = path.basename(f).match(re);
    if (m) return m[0];
  }
  return null;
}

// 扫描模板包（正向，收集占位符）：返回 { templates, month, badFiles }
// 损坏/无法识别的 office 文件计入 badFiles 并跳过，不中断扫描。
function scanSource(sourcePath, kind) {
  const files = listFiles(sourcePath, kind);
  const templates = [];
  const badFiles = [];
  for (const f of files) {
    if (!isOfficeFile(f.rel)) continue;
    try {
      const { tokens } = processOfficeBuffer(f.data, null);
      templates.push({ rel: f.rel, tokens: Object.fromEntries(tokens) });
    } catch {
      badFiles.push(f.rel);
    }
  }
  return { templates, month: parseMonth(files.map((f) => f.rel)), badFiles };
}

// 反向扫描：统计每个替换表的「值」在各文件中的出现次数（含 0）。
// pairs 由调用方构建（值→键，长度降序）。返回 { templates, month }
function scanReverse(sourcePath, kind, pairs) {
  const files = listFiles(sourcePath, kind);
  const allValues = new Map(pairs.map((p) => [p.search, 0]));
  const templates = [];
  for (const f of files) {
    if (!isOfficeFile(f.rel)) continue;
    const { tokens } = processOfficeBuffer(f.data, { reverseScan: pairs });
    for (const [k, v] of tokens) allValues.set(k, (allValues.get(k) || 0) + v);
    templates.push({ rel: f.rel, tokens: Object.fromEntries(tokens) });
  }
  return { templates, month: parseMonth(files.map((f) => f.rel)), totals: Object.fromEntries(allValues) };
}

// 生成：把全部文件写出到 outDir。office 文件按 op 替换，其余文件原样拷贝。
// op: { forward: lookup } | { reverse: pairs }
// 正向安全网：复扫成品，不允许残留 {{；反向：附 remaining 报告（不阻断）。
function generate(sourcePath, kind, outDir, op) {
  const files = listFiles(sourcePath, kind);
  const result = { files: [], leftovers: [], remaining: [], badFiles: [] };
  for (const f of files) {
    const target = path.join(outDir, f.rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (isOfficeFile(f.rel)) {
      try {
        const { buf, replaced } = processOfficeBuffer(f.data, op);
        fs.writeFileSync(target, buf);
        result.files.push({ rel: f.rel, replaced: Object.fromEntries(replaced) });
        if (op.forward) {
          // 安全网：复扫成品，不允许残留 {{
          const { tokens } = processOfficeBuffer(fs.readFileSync(target), null);
          if (tokens.size > 0) result.leftovers.push({ rel: f.rel, tokens: Object.fromEntries(tokens) });
        } else if (op.reverse) {
          const { tokens } = processOfficeBuffer(fs.readFileSync(target), { reverseScan: op.reverse });
          if (tokens.size > 0) result.remaining.push({ rel: f.rel, tokens: Object.fromEntries(tokens) });
        }
      } catch {
        // 损坏文件：原样带入成品并记录，不中断整体生成
        fs.writeFileSync(target, f.data);
        result.badFiles.push(f.rel);
      }
    } else {
      fs.writeFileSync(target, f.data);
    }
  }
  return result;
}

// 预览：收集占位符/字面量的出现位置及上下文（不写文件）。
// op: { forward: true } | { reverse: pairs }；cap 总条数上限。
// 返回 { items: [{ rel, occurrences: [{name|search, before, after}] }], total, capped }
function previewSource(sourcePath, kind, op, cap = 300) {
  const files = listFiles(sourcePath, kind);
  const items = [];
  let total = 0;
  let capped = false;
  for (const f of files) {
    if (!isOfficeFile(f.rel)) continue;
    const zip = new AdmZip(f.data);
    const occurrences = [];
    for (const entry of zip.getEntries()) {
      if (entry.isDirectory || !entry.entryName.toLowerCase().endsWith('.xml')) continue;
      const xml = entry.getData().toString('utf8');
      const found = op.forward
        ? collectTokenOccurrences(xml)
        : collectLiteralOccurrences(xml, op.reverse);
      for (const o of found) {
        if (total >= cap) { capped = true; break; }
        occurrences.push(o);
        total++;
      }
      if (capped) break;
    }
    if (occurrences.length > 0) items.push({ rel: f.rel, occurrences });
    if (capped) break;
  }
  return { items, total, capped };
}

module.exports = { scanSource, scanReverse, generate, previewSource, isOfficeFile, processOfficeBuffer };
