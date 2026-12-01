'use strict';
// 轻量 XML 良构校验：栈式标签匹配。用于验证替换手术后的 docx/xlsx 部件结构合法。
// 用法: node validate-xml.js <office文件...>
const fs = require('fs');
const AdmZip = require('adm-zip');

let bad = 0;
for (const file of process.argv.slice(2)) {
  const zip = new AdmZip(fs.readFileSync(file));
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory || !entry.entryName.toLowerCase().endsWith('.xml')) continue;
    const xml = entry.getData().toString('utf8');
    const err = checkWellFormed(xml);
    if (err) { bad++; console.log(`FAIL ${file} :: ${entry.entryName} :: ${err}`); }
  }
}
console.log(bad ? `${bad} 个部件不合法` : '全部 XML 部件良构');
process.exit(bad ? 1 : 0);

function checkWellFormed(xml) {
  const re = /<\?[^?]*\?>|<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<(\/?)([A-Za-z_][\w.:-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
  const stack = [];
  let m;
  while ((m = re.exec(xml)) !== null) {
    if (m[0].startsWith('<?') || m[0].startsWith('<!--') || m[0].startsWith('<![CDATA[')) continue;
    const [, close, name, attrs, selfClose] = m;
    if (close) {
      const top = stack.pop();
      if (top === undefined) return `多余的闭合标签 </${name}> @${m.index}`;
      if (top !== name) return `闭合不匹配: 期待 </${top}> 实际 </${name}> @${m.index}`;
    } else if (!selfClose) {
      stack.push(name);
    }
    void attrs;
  }
  if (stack.length > 0) return `未闭合标签: ${stack.join(',')}`;
  return null;
}
