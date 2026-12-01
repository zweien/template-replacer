'use strict';
// 替换表解析规则（领域决策，见 CONTEXT.md「替换表」与 ADR-0002）：
// ① 整串精确匹配优先；② 前缀兜底——占位符名以「某键-」开头时用该键的值
//   （多个候选时取最长键，即最特异者）。
// renderer.js 中有一份供界面预览用的同逻辑副本，修改此处时需同步。

function resolveToken(token, replacements) {
  if (Object.prototype.hasOwnProperty.call(replacements, token)) {
    const v = String(replacements[token] || '').trim();
    if (v) return { value: v, rule: 'exact', key: token };
  }
  let best = null;
  for (const key of Object.keys(replacements)) {
    const v = String(replacements[key] || '').trim();
    if (!v) continue;
    if (token.startsWith(key + '-') && (!best || key.length > best.key.length)) {
      best = { value: v, rule: 'prefix', key };
    }
  }
  return best;
}

module.exports = { resolveToken };
