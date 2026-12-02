'use strict';
// 替换表中心网页端：表的增删改查 / 多 profile / 搜索 / 导入导出 / 备份。
// 数据一律通过 /api/* 与服务端权威表交互；保存即生效（LWW）。

const $ = (id) => document.getElementById(id);

let store = { profiles: { '默认': {} }, active: '默认', replacements: {} };
let tableFilter = '';

async function api(path, opts) {
  const r = await fetch(path, opts);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `请求失败 (${r.status})`);
  return data;
}

function saveActive() {
  return api('/api/replacements', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ replacements: store.replacements }),
  });
}

async function reloadStore() {
  store = await api('/api/store');
  renderProfiles();
  renderStore();
}

// ---------- profile ----------
function renderProfiles() {
  const sel = $('profile-select');
  sel.textContent = '';
  for (const name of Object.keys(store.profiles)) {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name;
    if (name === store.active) opt.selected = true;
    sel.appendChild(opt);
  }
  $('profile-count').textContent = tableFilter
    ? `替换表 ${Object.keys(store.profiles[store.active] || {}).length} 项 · 匹配 ${document.querySelectorAll('#table-body tr').length} 项`
    : `替换表 ${Object.keys(store.replacements).length} 项`;
}

function applyLoaded(r) {
  store = { profiles: {}, active: r.active, replacements: {} };
  for (const [k, v] of Object.entries(r.profiles)) store.profiles[k] = v;
  store.replacements = r.replacements || {};
  renderProfiles();
  renderStore();
}

async function profileOp(path, body) {
  try {
    const r = await api(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    applyLoaded(r);
    return r;
  } catch (err) {
    alert(err.message);
    return null;
  }
}

// ---------- 表编辑 ----------
function renderStore() {
  const tbody = $('table-body');
  tbody.textContent = '';
  const allKeys = Object.keys(store.replacements).sort((a, b) => a.localeCompare(b, 'zh'));
  const keys = tableFilter
    ? allKeys.filter((k) =>
        k.toLowerCase().includes(tableFilter) ||
        String(store.replacements[k]).toLowerCase().includes(tableFilter))
    : allKeys;
  for (const token of keys) {
    const tr = document.createElement('tr');

    const tdToken = document.createElement('td');
    const keyInput = document.createElement('input');
    keyInput.type = 'text';
    keyInput.style.width = '100%';
    keyInput.value = token;
    keyInput.title = '修改占位符名（回车/失焦生效）';
    keyInput.addEventListener('change', () => renameKey(token, keyInput));
    tdToken.appendChild(keyInput);

    const tdValue = document.createElement('td');
    const input = document.createElement('input');
    input.type = 'text';
    input.style.width = '100%';
    input.value = store.replacements[token];
    input.addEventListener('change', async () => {
      store.replacements[token] = input.value;
      await saveActive();
    });
    tdValue.appendChild(input);

    const tdOp = document.createElement('td');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = '删除';
    btn.addEventListener('click', async () => {
      delete store.replacements[token];
      await saveActive();
      renderStore();
    });
    tdOp.appendChild(btn);

    tr.append(tdToken, tdValue, tdOp);
    tbody.appendChild(tr);
  }
  renderProfiles();
}

async function renameKey(oldKey, inputEl) {
  const nk = inputEl.value.trim();
  if (!nk || nk === oldKey) { inputEl.value = oldKey; return; }
  if (Object.prototype.hasOwnProperty.call(store.replacements, nk)) {
    alert(`键「${nk}」已存在，未修改`);
    inputEl.value = oldKey;
    return;
  }
  const v = store.replacements[oldKey];
  delete store.replacements[oldKey];
  store.replacements[nk] = v;
  await saveActive();
  renderStore();
}

async function addEntry() {
  const token = $('add-token').value.trim();
  const value = $('add-value').value.trim();
  if (!token) return;
  store.replacements[token] = value;
  await saveActive();
  $('add-token').value = '';
  $('add-value').value = '';
  renderStore();
}

// ---------- 导入 / 导出 ----------
async function importFile(file) {
  if (!file) return;
  const r = await fetch(`/api/import?filename=${encodeURIComponent(file.name)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { alert(data.error || `导入失败 (${r.status})`); return; }
  await reloadStore();
}

// ---------- 事件 ----------
function setupEvents() {
  $('add-btn').addEventListener('click', addEntry);
  $('profile-select').addEventListener('change', () =>
    profileOp('/api/profiles/switch', { name: $('profile-select').value }));
  $('profile-add-btn').addEventListener('click', () => {
    const name = $('profile-name').value.trim();
    if (name) profileOp('/api/profiles/add', { name }).then(() => { $('profile-name').value = ''; });
  });
  $('profile-rename-btn').addEventListener('click', () => {
    const name = $('profile-name').value.trim();
    if (name) profileOp('/api/profiles/rename', { oldName: store.active, newName: name })
      .then(() => { $('profile-name').value = ''; });
  });
  $('profile-delete-btn').addEventListener('click', () =>
    profileOp('/api/profiles/delete', { name: store.active }));
  $('table-search').addEventListener('input', () => {
    tableFilter = $('table-search').value.trim().toLowerCase();
    renderStore();
  });
  $('import-btn').addEventListener('click', () => $('import-file').click());
  $('import-file').addEventListener('change', () => {
    importFile($('import-file').files[0]);
    $('import-file').value = '';
  });
  setupTableDrop();
}

// 替换表卡片拖入 = 导入替换表
function setupTableDrop() {
  const card = $('table-card');
  let depth = 0;
  card.addEventListener('dragenter', (e) => {
    e.preventDefault();
    depth++;
    card.classList.add('drag-over-table');
  });
  card.addEventListener('dragover', (e) => e.preventDefault());
  card.addEventListener('dragleave', () => {
    depth = Math.max(0, depth - 1);
    if (depth === 0) card.classList.remove('drag-over-table');
  });
  card.addEventListener('drop', (e) => {
    e.preventDefault();
    depth = 0;
    card.classList.remove('drag-over-table');
    const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
    const file = files.find((f) => /\.(xlsx|csv)$/i.test(f.name));
    if (!file) { alert('请拖入 .xlsx / .csv 替换表文件'); return; }
    importFile(file);
  });
}

(async function init() {
  setupEvents();
  await reloadStore();
  try {
    const info = await fetch('/api/version').then((r) => r.json());
    $('version-badge').textContent = '中心 v' + info.version;
  } catch { /* 版本徽章失败不影响使用 */ }
})();
