'use strict';
// 桌面版设置：data/settings.json（服务器地址 + 管理口令）。

const fs = require('fs');
const path = require('path');

function settingsFile(dataDir) {
  return path.join(dataDir, 'settings.json');
}

function load(dataDir) {
  try {
    const data = JSON.parse(fs.readFileSync(settingsFile(dataDir), 'utf8'));
    return {
      serverUrl: String(data.serverUrl || '').trim(),
      adminPass: String(data.adminPass || ''),
    };
  } catch {
    return { serverUrl: '', adminPass: '' };
  }
}

function save(dataDir, data) {
  fs.mkdirSync(dataDir, { recursive: true });
  const target = settingsFile(dataDir);
  const tmp = target + '.tmp';
  fs.writeFileSync(
    tmp,
    JSON.stringify({ serverUrl: String(data.serverUrl || '').trim(), adminPass: String(data.adminPass || '') }, null, 2),
    'utf8',
  );
  fs.renameSync(tmp, target);
}

module.exports = { load, save };
