'use strict';
// 替换表中心网页端：表的增删改查 / 多 profile / 搜索 / 导入导出 / 备份。
// 数据一律通过 /api/* 与服务端权威表交互；保存即生效（LWW）。

const $ = (id) => document.getElementById(id);

let store = { profiles: { '默认': {} }, active: '默认', replacements: {} };
let tableFilter = '';
let adminPass = '';
let adminRequired = false;

async function api(path, opts) {
  const r = await fetch(path, opts);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `请求失败 (${r.status})`);
  return data;
}

// 写请求：自动附带管理员口令；被 401 拒绝时弹出口令验证并自动重试一次
async function apiWrite(path, opts = {}) {
  opts.headers = { ...(opts.headers || {}), 'x-admin-pass': adminPass };
  let r = await fetch(path, opts);
  if (r.status === 401) {
    adminPass = '';
    localStorage.removeItem('adminPass');
    updateAdminBadge();
    const ok = await promptAdmin();
    if (!ok) throw new Error('需要管理员口令');
    opts.headers['x-admin-pass'] = adminPass;
    r = await fetch(path, opts);
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `请求失败 (${r.status})`);
  return data;
}

// ---------- 管理员验证 ----------
function updateAdminBadge() {
  const el = $('admin-state');
  el.textContent = adminRequired ? (adminPass ? '管理员已解锁' : '只读（未解锁）') : '无口令模式';
  el.classList.toggle('unlocked', !!adminPass);
}

function showAdminDialog() {
  return new Promise((resolve) => {
    const overlay = $('admin-dialog');
    const input = $('admin-pass-input');
    const errEl = $('admin-error');
    overlay.classList.remove('hidden');
    errEl.textContent = '';
    input.value = adminPass;
    input.focus();
    const close = (result) => {
      overlay.classList.add('hidden');
      $('admin-ok').onclick = null;
      $('admin-cancel').onclick = null;
      input.onkeydown = null;
      overlay.onclick = null;
      resolve(result);
    };
    const submit = async () => {
      const pass = input.value;
      try {
        await fetch('/api/admin/check', { headers: { 'x-admin-pass': pass } }).then(async (r) => {
          if (!r.ok) throw new Error('口令不正确');
        });
        adminPass = pass;
        localStorage.setItem('adminPass', pass);
        updateAdminBadge();
        close(true);
      } catch (e) {
        errEl.textContent = e.message === '口令不正确' ? '口令不正确，请重试' : '验证失败：' + e.message;
      }
    };
    $('admin-ok').onclick = submit;
    $('admin-cancel').onclick = () => close(false);
    overlay.onclick = (e) => { if (e.target === overlay) close(false); };
    input.onkeydown = (e) => { if (e.key === 'Enter') submit(); };
  });
}

async function ensureAdmin() {
  if (!adminRequired) return true;
  if (adminPass) {
    try {
      const r = await fetch('/api/admin/check', { headers: { 'x-admin-pass': adminPass } });
      if (r.ok) return true;
    } catch { /* 网络错误则直接走验证对话框 */ }
  }
  return showAdminDialog();
}

function saveActive() {
  return apiWrite('/api/replacements', {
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
    const r = await apiWrite(path, {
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
  try {
    const r = await apiWrite(`/api/import?filename=${encodeURIComponent(file.name)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file,
    });
    alert(`导入完成：${r.rows} 行有效（新增 ${r.added}，更新 ${r.updated}${r.skipped ? `，跳过 ${r.skipped}` : ''}）`);
    await reloadStore();
  } catch (err) {
    alert(err.message);
  }
}

// ---------- 事件 ----------
// ---------- 替换文件（上传 → 在线生成） ----------
let procMode = 'forward';
let procJob = null;   // { jobId, tokens, month, files }
let procAdhoc = {};   // 未匹配占位符的输入
let procPersist = {};

function setProcMode(next) {
  procMode = next;
  $('proc-mode-forward').classList.toggle('active', next === 'forward');
  $('proc-mode-reverse').classList.toggle('active', next === 'reverse');
  if (procJob) renderProcTokens();
}

function procStatus(msg, isErr) {
  const el = $('proc-status');
  el.textContent = msg;
  el.className = isErr ? 'bad' : '';
}

function procResolved(token) {
  const mapped = String(store.replacements[token] || '').trim();
  if (mapped) return mapped;
  return (procAdhoc[token] || '').trim();
}

function updateGenerateState() {
  if (!procJob) { $('proc-generate-btn').disabled = true; return; }
  const allResolved = procMode === 'reverse' ||
    Object.keys(procJob.tokens).every((t) => procResolved(t) !== '');
  $('proc-generate-btn').disabled = !allResolved;
}

function renderProcTokens() {
  const tbody = $('proc-token-body');
  tbody.textContent = '';
  const entries = Object.entries(procJob.tokens).sort((a, b) => a[0].localeCompare(b[0], 'zh'));
  let canGenerate = true;
  for (const [token, count] of entries) {
    const tr = document.createElement('tr');
    const tdStatus = document.createElement('td');
    const tdName = document.createElement('td');
    tdName.className = 'name';
    tdName.textContent = token;
    const tdCount = document.createElement('td');
    tdCount.textContent = String(count);
    const tdValue = document.createElement('td');
    if (procMode === 'reverse') {
      tdStatus.className = 'status-skip';
      tdStatus.textContent = '－';
      tdValue.textContent = '以权威表反向替换（值→键），文档中未出现的自动跳过';
    } else {
      const v = procResolved(token);
      if (v) {
        tdStatus.className = 'status-ok';
        tdStatus.textContent = '✓';
        tdValue.textContent = v;
      } else {
        canGenerate = false;
        tdStatus.className = 'status-bad';
        tdStatus.textContent = '✗';
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'token-input';
        input.placeholder = '输入替换值';
        input.value = procAdhoc[token] || '';
        input.addEventListener('input', () => {
          procAdhoc[token] = input.value;
          const now = procResolved(token);
          tdStatus.textContent = now ? '✓' : '✗';
          tdStatus.className = now ? 'status-ok' : 'status-bad';
          updateGenerateState(); // 键入时实时刷新生成按钮可用态（与桌面版修复一致）
        });
        tdValue.appendChild(input);
        const label = document.createElement('label');
        label.className = 'persist-label';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        if (procPersist[token] === undefined) procPersist[token] = true;
        cb.checked = procPersist[token] !== false;
        cb.addEventListener('change', () => { procPersist[token] = cb.checked; });
        label.append(cb, document.createTextNode('存入替换表'));
        tdValue.appendChild(label);
      }
    }
    tr.append(tdStatus, tdName, tdCount, tdValue);
    tbody.appendChild(tr);
  }
  updateGenerateState();
}

async function procScan(files) {
  const fd = new FormData();
  for (const f of files) fd.append('files', f, f.name);
  procStatus('上传中…');
  try {
    const r = await fetch('/api/jobs', { method: 'POST', body: fd });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || `上传失败 (${r.status})`);
    procJob = data;
    procAdhoc = {};
    procPersist = {};
    $('proc-area').classList.remove('hidden');
    $('proc-summary').textContent = `${data.files} 个模板文件` + (data.month ? ` · ${data.month}` : '');
    renderProcTokens();
    procStatus('');
  } catch (err) {
    procStatus(err.message, true);
  }
}

async function procGenerate() {
  if (!procJob) return;
  const replacements = {};
  for (const token of Object.keys(procJob.tokens)) replacements[token] = procResolved(token);
  const persistTokens = procMode === 'forward'
    ? Object.keys(procPersist).filter((t) => procPersist[t])
    : [];
  procStatus('生成中…');
  try {
    const r = await apiWrite(`/api/jobs/${procJob.jobId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: procMode, replacements, persistTokens }),
    });
    // 触发成品 zip 下载；服务端在交付后立即删除本次上传与成品
    const a = document.createElement('a');
    a.href = r.download;
    a.download = r.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    procStatus(`成品已生成：${r.filename}（服务器已删除本次上传文件）`);
    if (r.remaining && r.remaining.length > 0) {
      log(`反向替换提示：${r.remaining.map((x) => x.rel).join('、')} 中仍有未替换的值`);
    }
    // 当场补录落表（需管理员口令时会自动走验证流程）
    if (persistTokens.length > 0) {
      for (const t of persistTokens) store.replacements[t] = replacements[t];
      await saveActive();
      await reloadStore();
      renderStore();
    }
  } catch (err) {
    procStatus(err.message, true);
  }
}

function setupProcessEvents() {
  $('proc-pick-btn').addEventListener('click', () => $('proc-files').click());
  $('proc-files').addEventListener('change', () => {
    procScan(Array.from($('proc-files').files));
    $('proc-files').value = '';
  });
  $('proc-mode-forward').addEventListener('click', () => setProcMode('forward'));
  $('proc-mode-reverse').addEventListener('click', () => setProcMode('reverse'));
  $('proc-generate-btn').addEventListener('click', procGenerate);
  const zone = $('drop-zone');
  let depth = 0;
  zone.addEventListener('dragenter', (e) => {
    e.preventDefault();
    depth++;
    zone.classList.add('drag-over');
  });
  zone.addEventListener('dragover', (e) => e.preventDefault());
  zone.addEventListener('dragleave', () => {
    depth = Math.max(0, depth - 1);
    if (depth === 0) zone.classList.remove('drag-over');
  });
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    depth = 0;
    zone.classList.remove('drag-over');
    const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
    if (files.length > 0) procScan(files);
  });
}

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
  setupProcessEvents();
  $('api-card-head').addEventListener('click', () => {
    const collapsed = $('api-card').classList.toggle('collapsed');
    $('api-chevron').textContent = collapsed ? '▸' : '▾';
    try { localStorage.setItem('apiCardCollapsed', collapsed ? '1' : '0'); } catch { /* 忽略 */ }
  });
  try {
    if (localStorage.getItem('apiCardCollapsed') === '1') {
      $('api-card').classList.add('collapsed');
      $('api-chevron').textContent = '▸';
    }
  } catch { /* 忽略 */ }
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
  adminPass = localStorage.getItem('adminPass') || '';
  await reloadStore();
  try {
    const info = await fetch('/api/version').then((r) => r.json());
    adminRequired = !!info.adminRequired;
    $('version-badge').textContent = '中心 v' + info.version;
  } catch { /* 版本徽章失败不影响使用 */ }
  $('admin-btn').addEventListener('click', () => showAdminDialog());
  updateAdminBadge();
})();
