'use strict';
// 生成演示模板（合成文档，占位符全部为匿名示例）到 .scratch/demo-模板/
// 用途：截图演示、手工体验。运行：node scripts/make-demo.js
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');

const outDir = path.join(__dirname, '..', '..', '.scratch', 'demo-模板');
fs.mkdirSync(outDir, { recursive: true });

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crcTable = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc = Buffer.alloc(4);
  let c = 0xffffffff;
  for (const b of Buffer.concat([Buffer.from(type, 'ascii'), data])) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  crc.writeUInt32BE((c ^ 0xffffffff) >>> 0);
  return Buffer.concat([len, Buffer.from(type, 'ascii'), data, crc]);
}

function makeDocx(paragraphs) {
  const body = paragraphs
    .map((t) => `<w:p><w:r><w:t xml:space="preserve">${t.replace(/&/g, '&amp;')}</w:t></w:r></w:p>`)
    .join('');
  const zip = new AdmZip();
  zip.addFile('[Content_Types].xml', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
    </Types>`));
  zip.addFile('_rels/.rels', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
    </Relationships>`));
  zip.addFile('word/document.xml', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`));
  return zip.toBuffer();
}

function makeXlsx(sheets) {
  // sheets: [{ name, rows: [[c1, c2], ...] }]，inlineStr
  const zip = new AdmZip();
  const ct = [`<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`,
    `<Default Extension="xml" ContentType="application/xml"/>`,
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`];
  const wbSheets = [];
  const wbRels = [];
  sheets.forEach((s, i) => {
    const n = i + 1;
    ct.push(`<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
    wbSheets.push(`<sheet name="${s.name}" sheetId="${n}" r:id="rId${n}"/>`);
    wbRels.push(`<Relationship Id="rId${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`);
    const colRef = (c, r) => `${String.fromCharCode(65 + c)}${r}`;
    const rowsXml = s.rows
      .map((row, ri) => `<row r="${ri + 1}">${row
        .map((v, ci) => `<c r="${colRef(ci, ri + 1)}" t="inlineStr"><is><t>${v.replace(/&/g, '&amp;')}</t></is></c>`)
        .join('')}</row>`)
      .join('');
    zip.addFile(`xl/worksheets/sheet${n}.xml`, Buffer.from(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml}</sheetData></worksheet>`));
  });
  zip.addFile('[Content_Types].xml', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${ct.join('')}</Types>`));
  zip.addFile('_rels/.rels', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
    </Relationships>`));
  zip.addFile('xl/workbook.xml', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <sheets>${wbSheets.join('')}</sheets></workbook>`));
  zip.addFile('xl/_rels/workbook.xml.rels', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${wbRels.join('')}</Relationships>`));
  return zip.toBuffer();
}

const docx = makeDocx([
  '{{单位名称}}研究生助研津贴',
  '发放情况汇总表（2026年5月）',
  '中心（签字/盖章）：                             发放时间：2026年5月  日',
  '序号  姓名  培养层次  导师  发放金额  经费来源  身份类别',
  '1  学生甲  博士  导师甲  4500  {{项目A-zsx}}  统招',
  '2  学生乙  硕士  导师乙  1500  {{项目A-zsx}}  统招',
  '3  学生丙  博士  导师丙  4500  {{项目B-ls}}  联培',
  '4  学生丁  硕士  导师丁  1500  {{项目B-ls}}  统招',
]);
fs.writeFileSync(path.join(outDir, '演示汇总表-2026年5月.docx'), docx);

const xlsx = makeXlsx([
  {
    name: '2026.05 项目A-zsx-1',
    rows: [
      ['课题名称：{{项目A-zsx}}', ''],
      ['学生甲', '4500'],
      ['学生乙', '1500'],
    ],
  },
  {
    name: '2026.05 项目B-ls-1',
    rows: [
      ['课题名称：{{项目B-ls}}', ''],
      ['学生丙', '4500'],
      ['学生丁', '1500'],
    ],
  },
]);
fs.writeFileSync(path.join(outDir, '演示明细表-2026年5月.xlsx'), xlsx);

console.log('演示模板已生成：' + outDir);
