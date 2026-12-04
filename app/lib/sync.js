'use strict';
// 替换表中心同步：桌面版与权威表之间的拉取/推送/连接测试。

function normalizeUrl(serverUrl) {
  return String(serverUrl || '').trim().replace(/\/+$/, '');
}

async function testConnection(serverUrl) {
  const r = await fetch(normalizeUrl(serverUrl) + '/api/version', { signal: AbortSignal.timeout(5000) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`服务端响应异常 (HTTP ${r.status})`);
  return { version: data.version };
}

async function pull(serverUrl) {
  const r = await fetch(normalizeUrl(serverUrl) + '/api/sync/full', { signal: AbortSignal.timeout(15000) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `拉取失败 (HTTP ${r.status})`);
  if (!data.profiles || typeof data.profiles !== 'object') throw new Error('服务端返回的数据缺少 profiles');
  return data;
}

async function push(serverUrl, { profiles, active }, adminPass = '') {
  const headers = { 'Content-Type': 'application/json' };
  if (adminPass) headers['x-admin-pass'] = adminPass;
  const r = await fetch(normalizeUrl(serverUrl) + '/api/sync/full', {
    method: 'POST',
    headers,
    body: JSON.stringify({ profiles, active }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) throw new Error('需要管理员口令（请在管理口令框填写后重试）');
  if (!r.ok) throw new Error(data.error || `推送失败 (HTTP ${r.status})`);
  return data;
}

module.exports = { testConnection, pull, push };
