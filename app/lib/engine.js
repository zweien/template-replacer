'use strict';
// 占位符引擎：在 OOXML 的 XML 文本层中扫描/替换 {{占位符名}}。
// 零依赖、零 Node API，可在 Node 与 Electron 中直接使用。
//
// 关键设计：
// - 只处理「文本层」字符：扫描时跳过 <...> 标签内部，因此 XML 属性值（如 xlsx 的
//   sheet 名 name="...") 天然不会被触碰——满足「不改 sheet 名」的决策。
// - 占位符可能被 Word 拆到多个 <w:t> run 中（如 {{典</w:t>…<w:t>型-zxh}}），
//   扫描与替换都按文本层拼接处理；替换时把全文放进第一个 run 的 <w:t>，
//   为被截断的最后一个 <w:t> 重新开一个空标签，保证 XML 结构合法
//   （OOXML 允许一个 <w:r> 内含多个 <w:t>）。

const MAX_SPAN = 4000; // 单个占位符允许跨越的原始 XML 最大长度，防止失控扫描

const OPEN_TAG = /<([A-Za-z0-9]+:)?t(\s[^>]*)?>/g; // <w:t> / <t> / <a:t> 等开标签

function xmlEscape(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// start 指向 '{{' 首字符。返回 { name, end }（end 为 '}}' 之后的位置）；
// 结构异常（嵌套 '{{'、超长、标签未闭合）返回 null。
function extractSpanName(xml, start) {
  let text = '';
  let i = start + 2;
  const limit = Math.min(xml.length, i + MAX_SPAN);
  while (i < limit) {
    const ch = xml[i];
    if (ch === '<') {
      const gt = xml.indexOf('>', i);
      if (gt === -1) return null;
      i = gt + 1;
      continue;
    }
    if (ch === '{') return null; // 占位符内又出现 '{'，不是合法占位符
    text += ch;
    if (text.endsWith('}}')) {
      const name = text.slice(0, -2);
      if (!name) return null;
      return { name, end: i + 1 };
    }
    i++;
  }
  return null;
}

// ---------- 反向替换：在文本层查找字面量并替换 ----------

// 解码 xml 中位置 i 起始的一个字符（处理 &amp; 等实体），返回 { ch, next }
function decodeCharAt(xml, i) {
  if (xml[i] !== '&') return { ch: xml[i], next: i + 1 };
  const semi = xml.indexOf(';', i);
  if (semi === -1 || semi - i > 10) return { ch: xml[i], next: i + 1 };
  const ent = xml.slice(i + 1, semi);
  if (ent === 'amp') return { ch: '&', next: semi + 1 };
  if (ent === 'lt') return { ch: '<', next: semi + 1 };
  if (ent === 'gt') return { ch: '>', next: semi + 1 };
  if (ent === 'quot') return { ch: '"', next: semi + 1 };
  if (ent === 'apos') return { ch: "'", next: semi + 1 };
  const num = /^#([0-9]+)$/.exec(ent);
  if (num) return { ch: String.fromCodePoint(parseInt(num[1], 10)), next: semi + 1 };
  const hex = /^#x([0-9a-f]+)$/i.exec(ent);
  if (hex) return { ch: String.fromCodePoint(parseInt(hex[1], 16)), next: semi + 1 };
  return { ch: xml[i], next: i + 1 };
}

// 从文本层位置 start 起逐字符匹配 search：
// 匹配中途跳过标签（跨 run 续接）、解码实体；成功返回结束位置，失败返回 null
function matchLiteral(xml, start, search) {
  let i = start;
  let si = 0;
  while (si < search.length) {
    if (i >= xml.length) return null;
    if (xml[i] === '<') {
      const gt = xml.indexOf('>', i);
      if (gt === -1) return null;
      i = gt + 1;
      continue;
    }
    const { ch, next } = decodeCharAt(xml, i);
    if (ch !== search[si]) return null;
    i = next;
    si++;
  }
  return i;
}

// 对匹配片段 [start, end) 生成替换：全文放进首字符所在文本节点，
// 为被截断的最后一个文本节点重开一个空标签（同占位符替换的结构处理）
function spliceReplacement(xml, start, end, replacement) {
  const seg = xml.slice(start, end);
  OPEN_TAG.lastIndex = 0;
  let m, first = null, last = null;
  while ((m = OPEN_TAG.exec(seg)) !== null) {
    if (!first) first = m;
    last = m;
  }
  if (!first) return xmlEscape(replacement);
  const prefix = last[1] || '';
  return xmlEscape(replacement) + '</' + prefix + 't>' + last[0];
}

// pairs: [{search, replace}]，须按 search 长度降序（长词优先，避免子串遮蔽）。
// 空 search 会被跳过。单趟从左到右扫描文本层，命中即替换并跳过已替换区域。
function replaceLiterals(xml, pairs) {
  const valid = pairs.filter((p) => p.search);
  let out = '';
  let pos = 0;
  const counts = new Map();
  outer: while (pos < xml.length) {
    if (xml[pos] === '<') {
      const gt = xml.indexOf('>', pos);
      const stop = gt === -1 ? xml.length : gt + 1;
      out += xml.slice(pos, stop);
      pos = stop;
      continue;
    }
    for (const p of valid) {
      const end = matchLiteral(xml, pos, p.search);
      if (end !== null) {
        out += spliceReplacement(xml, pos, end, p.replace);
        counts.set(p.search, (counts.get(p.search) || 0) + 1);
        pos = end;
        continue outer;
      }
    }
    out += xml[pos];
    pos++;
  }
  return { xml: out, counts };
}

// 仅统计：字面量在文本层的出现次数（含跨 run 识别）。空 search 跳过。
function collectLiterals(xml, pairs) {
  const counts = new Map();
  for (const p of pairs) {
    if (!p.search) continue;
    let n = 0;
    let pos = 0;
    for (;;) {
      if (pos >= xml.length) break;
      if (xml[pos] === '<') {
        const gt = xml.indexOf('>', pos);
        if (gt === -1) break;
        pos = gt + 1;
        continue;
      }
      const end = matchLiteral(xml, pos, p.search);
      if (end !== null) { n++; pos = end; } else { pos++; }
    }
    if (n > 0) counts.set(p.search, n);
  }
  return counts;
}

// 遍历 xml 中全部占位符 span。lookup 提供替换值；为 null 时仅收集。
// stats 可选：{ found: Map<name,count>, replaced: Map<name,count> }
function processXml(xml, lookup, stats) {
  let out = '';
  let pos = 0;
  for (;;) {
    const i = xml.indexOf('{{', pos);
    if (i === -1) break;
    const span = extractSpanName(xml, i);
    if (!span) {
      pos = i + 2;
      continue;
    }
    const { name, end } = span;
    if (stats) stats.found.set(name, (stats.found.get(name) || 0) + 1);

    const replacement = lookup ? lookup[name] : undefined;
    if (replacement !== undefined && replacement !== null) {
      const seg = xml.slice(i, end);
      // 找 span 内的开标签：第一个是被截断的后续 run 的开标签，
      // 最后一个（可能同一个）是承载 '}}' 的 run 的开标签
      OPEN_TAG.lastIndex = 0;
      let m, first = null, last = null;
      while ((m = OPEN_TAG.exec(seg)) !== null) {
        if (!first) first = m;
        last = m;
      }
      let rep;
      if (!first) {
        // 整个占位符都在同一个 <w:t> 内：直接换文本
        rep = xmlEscape(replacement);
      } else {
        const prefix = last[1] || '';
        const close = '</' + prefix + 't>';
        rep = xmlEscape(replacement) + close + last[0];
      }
      if (stats) stats.replaced.set(name, (stats.replaced.get(name) || 0) + 1);
      out += xml.slice(pos, i) + rep;
      pos = end;
    } else {
      out += xml.slice(pos, end);
      pos = end;
    }
  }
  out += xml.slice(pos);
  return out;
}

// 收集模式：返回 Map<占位符名, 次数>
function collectTokens(xml) {
  const stats = { found: new Map() };
  processXml(xml, null, stats);
  return stats.found;
}

// ---------- 预览：收集出现位置及上下文 ----------

// 从位置 from 向左收集 take 个文本层字符（跳过标签，不解码实体显示原样跳过）
function collectLeft(xml, from, take) {
  let out = '';
  let i = from - 1;
  while (i >= 0 && out.length < take) {
    if (xml[i] === '>') {
      const lt = xml.lastIndexOf('<', i);
      if (lt === -1) break;
      i = lt - 1;
      continue;
    }
    if (xml[i] === '<') break; // 标签开口，停止
    out = xml[i] + out;
    i--;
  }
  return out;
}

function collectRight(xml, from, take) {
  let out = '';
  let i = from;
  while (i < xml.length && out.length < take) {
    if (xml[i] === '<') {
      const gt = xml.indexOf('>', i);
      if (gt === -1) break;
      i = gt + 1;
      continue;
    }
    out += xml[i];
    i++;
  }
  return out;
}

// 占位符出现位置：[{ name, before, after }]（before/after 为文本层上下文）
function collectTokenOccurrences(xml, take = 16) {
  const out = [];
  let pos = 0;
  for (;;) {
    const i = xml.indexOf('{{', pos);
    if (i === -1) break;
    const span = extractSpanName(xml, i);
    if (!span) { pos = i + 2; continue; }
    out.push({
      name: span.name,
      before: collectLeft(xml, i, take).replace(/\s+/g, ' '),
      after: collectRight(xml, span.end, take).replace(/\s+/g, ' '),
    });
    pos = span.end;
  }
  return out;
}

// 字面量出现位置：[{ search, before, after }]
function collectLiteralOccurrences(xml, pairs, take = 16) {
  const out = [];
  for (const p of pairs) {
    if (!p.search) continue;
    let pos = 0;
    for (;;) {
      if (pos >= xml.length) break;
      if (xml[pos] === '<') {
        const gt = xml.indexOf('>', pos);
        if (gt === -1) break;
        pos = gt + 1;
        continue;
      }
      const end = matchLiteral(xml, pos, p.search);
      if (end !== null) {
        out.push({
          search: p.search,
          before: collectLeft(xml, pos, take).replace(/\s+/g, ' '),
          after: collectRight(xml, end, take).replace(/\s+/g, ' '),
        });
        pos = end;
      } else {
        pos++;
      }
    }
  }
  return out;
}

module.exports = { processXml, collectTokens, replaceLiterals, collectLiterals, collectTokenOccurrences, collectLiteralOccurrences, xmlEscape };
