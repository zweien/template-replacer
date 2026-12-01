'use strict';
// 通用替换表导入/导出：解析 .xlsx / .csv 为 { 占位符名: 替换值 }，并可写回文件传递复用。
// 识别策略：
// - 表头行（首行）若能按关键词找到「键列」与「值列」，按列名取数；
// - 否则默认第 1 列 = 键，第 2 列 = 值（跳过疑似表头行）。
// - 空行、空键或空值跳过；同键多次出现时最后一次生效。

const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');

const HEADER_TOKEN_RE = /(简称|占位符|代号|token|key)/i;
const HEADER_FULL_RE = /(全称|名称|替换|值|full|value)/i;
const EXPORT_HEADERS = ['占位符名', '替换值'];

function decodeEntities(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

// ---------- xlsx ----------
function colToIndex(ref) {
  // "BC12" -> 列号（0 基）
  const m = /^([A-Z]+)/.exec(ref);
  if (!m) return -1;
  let n = 0;
  for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function readSharedStrings(zip) {
  const entry = zip.getEntry('xl/sharedStrings.xml');
  if (!entry) return [];
  const xml = entry.getData().toString('utf8');
  const out = [];
  const siRe = /<si>([\s\S]*?)<\/si>/g;
  let m;
  while ((m = siRe.exec(xml)) !== null) {
    let text = '';
    const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
    let t;
    while ((t = tRe.exec(m[1])) !== null) text += t[1];
    out.push(decodeEntities(text));
  }
  return out;
}

// 解析 xlsx 的全部工作表：[{ name, grid }]，sheet 顺序按 workbook.xml。
// 属性顺序可能不同（r:id 在 name 前后），从属性串中分别提取。
function parseXlsxSheets(buf) {
  const zip = new AdmZip(buf);
  const shared = readSharedStrings(zip);
  const wb = zip.getEntry('xl/workbook.xml');
  const rels = zip.getEntry('xl/_rels/workbook.xml.rels');
  const ordered = [];
  if (wb && rels) {
    const wbXml = wb.getData().toString('utf8');
    const relXml = rels.getData().toString('utf8');
    const relMap = {};
    for (const m of relXml.matchAll(/<Relationship\b[^>]*Id="(rId\d+)"[^>]*Target="([^"]+)"/gi)) {
      relMap[m[1]] = m[2];
    }
    for (const m of wbXml.matchAll(/<sheet\b([^>]*?)\/?>/g)) {
      const attrs = m[1];
      const name = /name="([^"]*)"/.exec(attrs);
      const rid = /r:id="(rId\d+)"/.exec(attrs);
      if (rid && relMap[rid[1]]) {
        const target = relMap[rid[1]].replace(/^\//, '').replace(/^xl\//, '');
        ordered.push({ name: name ? decodeEntities(name[1]) : target, target });
      }
    }
  }
  const sheets = [];
  for (const s of ordered) {
    const entry = zip.getEntry('xl/' + s.target) ||
      zip.getEntries().find((e) => e.entryName.toLowerCase().endsWith('/' + s.target.toLowerCase()));
    if (entry) sheets.push({ name: s.name, entry });
  }
  if (sheets.length === 0) {
    for (const e of zip.getEntries()) {
      if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(e.entryName)) {
        sheets.push({ name: e.entryName, entry: e });
      }
    }
  }
  if (sheets.length === 0) throw new Error('xlsx 中找不到工作表');
  return sheets.map((s) => ({ name: s.name, grid: parseSheetGrid(s.entry.getData().toString('utf8'), shared) }));
}

// 单个 sheet XML → 行网格 grid[rowIdx] = { [colIdx]: string }
function parseSheetGrid(xml, shared) {
  const grid = [];
  const rowRe = /<row[^>]*>([\s\S]*?)<\/row>/g;
  let row;
  while ((row = rowRe.exec(xml)) !== null) {
    const cells = {};
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cell;
    while ((cell = cellRe.exec(row[1])) !== null) {
      const attrs = cell[1];
      const inner = cell[2] || '';
      const ref = /\br="([A-Z]+\d+)"/.exec(attrs);
      const col = ref ? colToIndex(ref[1]) : Object.keys(cells).length;
      const tAttr = /\bt="(inlineStr|s|str|n|b)"/.exec(attrs);
      let value = '';
      if (tAttr && tAttr[1] === 'inlineStr') {
        const t = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/.exec(inner);
        value = t ? decodeEntities(t[1]) : '';
      } else {
        const v = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inner);
        if (v) {
          value = decodeEntities(v[1]);
          if (tAttr && tAttr[1] === 's') value = shared[parseInt(value, 10)] || '';
        }
      }
      cells[col] = value.trim();
    }
    grid.push(cells);
  }
  return grid;
}

function parseXlsxGrid(buf) {
  return parseXlsxSheets(buf)[0].grid;
}

// ---------- csv ----------
function sniffDelimiter(line) {
  const candidates = [',', '\t', ';', '|'];
  let best = ',';
  let bestN = 0;
  for (const d of candidates) {
    const n = line.split(d).length - 1;
    if (n > bestN) { best = d; bestN = n; }
  }
  return best;
}

function parseCsvText(text) {
  const delimiter = sniffDelimiter(text.slice(0, text.indexOf('\n') === -1 ? text.length : text.indexOf('\n')));
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field); field = '';
    } else if (ch === '\r') {
      // 忽略，由 \n 处理换行
    } else if (ch === '\n') {
      row.push(field); field = '';
      rows.push(row); row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  return rows.map((r) => r.map((s) => s.trim()));
}

function decodeCsv(buf) {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.slice(3).toString('utf8');
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    try {
      return new TextDecoder('gbk').decode(buf); // Windows 中文 Excel 另存的 ANSI CSV
    } catch {
      return buf.toString('utf8');
    }
  }
}

// ---------- 行网格 → 对应表 ----------
function extractMappings(grid) {
  const mappings = {};
  let rows = 0;
  let skipped = 0;

  // 表头识别：首行同时含「简称类」与「全称类」关键词时按列名取数
  let tokenCol = 0;
  let fullCol = 1;
  let dataStart = 0;
  const first = grid[0] || {};
  const firstCols = Object.keys(first).map(Number).sort((a, b) => a - b);
  const tokenCand = firstCols.filter((c) => HEADER_TOKEN_RE.test(first[c] || ''));
  const fullCand = firstCols.filter((c) => c !== tokenCand[0] && HEADER_FULL_RE.test(first[c] || ''));
  if (tokenCand.length > 0 && fullCand.length > 0) {
    tokenCol = tokenCand[0];
    fullCol = fullCand[0];
    dataStart = 1;
  } else {
    // 无表头：默认第 1、2 列；但首行疑似表头则跳过
    const c0 = first[0] || '';
    if (HEADER_TOKEN_RE.test(c0) || /^(全称|名称)$/.test(c0)) dataStart = 1;
  }

  for (let i = dataStart; i < grid.length; i++) {
    const cells = grid[i];
    const token = (cells[tokenCol] || '').trim();
    const full = (cells[fullCol] || '').trim();
    if (!token || !full) { if (Object.keys(cells).length > 0) skipped++; continue; }
    if (HEADER_TOKEN_RE.test(token) && HEADER_FULL_RE.test(full)) { skipped++; continue; } // 误判进数据的表头
    mappings[token] = full;
    rows++;
  }
  return { mappings, rows, skipped };
}

function parseMappingFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.csv') {
    return extractMappings(parseCsvText(decodeCsv(fs.readFileSync(filePath))));
  }
  if (ext !== '.xlsx') {
    throw new Error('不支持的文件类型，请使用 .xlsx 或 .csv（.xls 请先另存为 .xlsx）');
  }
  // 逐个 sheet 解析，取有效条目最多的那个（真实表格常把替换表放在第 2+ 个 sheet，
  // 或首页是封面/说明，只看第一个 sheet 会得到 0 行）
  const sheetList = parseXlsxSheets(fs.readFileSync(filePath));
  let best = null;
  for (const s of sheetList) {
    const r = extractMappings(s.grid);
    if (!best || r.rows > best.rows) best = { ...r, sheet: s.name };
  }
  return best;
}

// ---------- 导出 ----------
function xmlEscapeText(s) {
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colRef(colIdx, rowIdx) {
  // 0 -> A1
  let n = colIdx + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters + rowIdx;
}

// 生成极简 xlsx（inlineStr 单元格，无 sharedStrings/样式），Excel/WPS 均可打开
function buildXlsx(rows) {
  const sheetRows = rows
    .map((row, r) => {
      const cells = row
        .map((v, c) => `<c r="${colRef(c, r + 1)}" t="inlineStr"><is><t>${xmlEscapeText(v)}</t></is></c>`)
        .join('');
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join('');
  const zip = new AdmZip();
  zip.addFile('[Content_Types].xml', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
      <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
    </Types>`));
  zip.addFile('_rels/.rels', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
    </Relationships>`));
  zip.addFile('xl/workbook.xml', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <sheets><sheet name="替换表" sheetId="1" r:id="rId1"/></sheets>
    </workbook>`));
  zip.addFile('xl/_rels/workbook.xml.rels', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
    </Relationships>`));
  zip.addFile('xl/worksheets/sheet1.xml', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`));
  return zip.toBuffer();
}

function buildCsv(replacements) {
  const quote = (s) => (/[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);
  const lines = [EXPORT_HEADERS.map(quote).join(',')];
  for (const [k, v] of Object.entries(replacements)) {
    lines.push([quote(k), quote(String(v))].join(','));
  }
  // UTF-8 BOM：中文 Excel 双击直接正确打开
  return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(lines.join('\r\n') + '\r\n', 'utf8')]);
}

// 按扩展名导出替换表；返回写入条目数
function exportMappingsFile(filePath, replacements) {
  const keys = Object.keys(replacements).sort((a, b) => a.localeCompare(b, 'zh'));
  const rows = [EXPORT_HEADERS, ...keys.map((k) => [k, String(replacements[k] || '')])];
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.xlsx') {
    fs.writeFileSync(filePath, buildXlsx(rows));
  } else if (ext === '.csv') {
    fs.writeFileSync(filePath, buildCsv(replacements));
  } else {
    throw new Error('不支持的导出类型，请使用 .xlsx 或 .csv');
  }
  return keys.length;
}

module.exports = { parseMappingFile, extractMappings, parseXlsxGrid, parseCsvText, exportMappingsFile, buildXlsx };
