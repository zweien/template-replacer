'use strict';
// 持久化：data/store.json（统一替换表：占位符名 → 替换值）。
// 临时文件 + 改名写入，避免断电损坏。数据目录由 main 注入
// （打包版 = exe 同级 data/，开发态 = 项目 data/）。
//
// 迁移：旧格式的 unitFields / mappings / unitName 在读取时自动合并进
// replacements（合并顺序 unitFields → unitName → mappings，后者覆盖前者）。

const fs = require('fs');
const path = require('path');

function storeFile(dataDir) {
  return path.join(dataDir, 'store.json');
}

function normalizeMap(raw) {
  const out = {};
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw)) {
      const key = String(k).trim();
      if (key) out[key] = String(v || '');
    }
  }
  return out;
}

function load(dataDir) {
  let replacements = {};
  try {
    const data = JSON.parse(fs.readFileSync(storeFile(dataDir), 'utf8'));
    Object.assign(replacements, normalizeMap(data.unitFields)); // 旧：单位信息多字段
    if (data.unitName && replacements['单位名称'] === undefined) {
      replacements['单位名称'] = String(data.unitName); // 旧：单字段
    }
    Object.assign(replacements, normalizeMap(data.mappings)); // 旧：对应表
    Object.assign(replacements, normalizeMap(data.replacements)); // 现行格式，最后合并（优先）
  } catch {
    replacements = {};
  }
  return { replacements };
}

function save(dataDir, data) {
  fs.mkdirSync(dataDir, { recursive: true });
  const target = storeFile(dataDir);
  const tmp = target + '.tmp';
  fs.writeFileSync(
    tmp,
    JSON.stringify({ replacements: data.replacements || {} }, null, 2),
    'utf8',
  );
  fs.renameSync(tmp, target);
}

module.exports = { load, save };
