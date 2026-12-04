'use strict';
// 渲染进程逻辑：模式切换（正向/反向）+ 主流程（选包 → 清单/预览/补录 → 生成）
// + 多替换表 profile 管理 + 替换表编辑/导入/导出。

const $ = (id) => document.getElementById(id);

let store = { profiles: { '默认': {} }, active: '默认', replacements: {} };
let settings = { serverUrl: '', adminPass: '' };
let scan = null;            // api.scan 的结果
let mode = 'forward';       // 'forward' | 'reverse'
let adhoc = {};             // 正向：未匹配占位符的当场输入 {token: 值}
let persist = {};           // 正向：{token: 是否存入替换表}
let previewData = null;     // api.preview 的结果缓存（按 scan+mode 失效）
let activePreviewToken = null;
let tableFilter = '';       // 替换表搜索过滤（小写）

function saveStore() { window.api.saveStore({ replacements: store.replacements }); }

// 与 lib/resolve.js 同逻辑的界面预览副本（沙箱 preload 不能 require 本地模块），
// 修改解析规则时两处需同步。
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

function tokenResolved(token) {
  const mapped = resolveToken(token, store.replacements);
  if (mapped) return mapped;
  const a = (adhoc[token] || '').trim();
  return a ? { value: a, rule: 'adhoc' } : null;
}

// ---------- 替换表 profile ----------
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
  $('profile-count').textContent = `替换表 ${Object.keys(store.replacements).length} 项 · 数据保存在应用旁 data/store.json`;
}

async function profileOp(fn, name, name2) {
  const r = await fn(name, name2);
  if (r && r.error) { log(r.error, true); return; }
  applyLoaded(r);
}

function applyLoaded(r) {
  store = { profiles: {}, active: r.active, replacements: {} };
  for (const [k, v] of Object.entries(r.profiles)) store.profiles[k] = v;
  store.replacements = r.replacements || {};
  renderStore();
  renderProfiles();
  renderTokens();
}

async function onProfileAdd() {
  const name = $('profile-name').value.trim();
  if (!name) { log('请先在右侧输入框填写新替换表名称', true); return; }
  await profileOp(window.api.profileAdd, name);
  $('profile-name').value = '';
}

async function onProfileRename() {
  const name = $('profile-name').value.trim();
  if (!name) { log('请先在右侧输入框填写新名称', true); return; }
  await profileOp(window.api.profileRename, store.active, name);
  $('profile-name').value = '';
}

async function onProfileDelete() {
  await profileOp(window.api.profileDelete, store.active);
}

// ---------- 替换表编辑 ----------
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
    keyInput.title = '修改占位符名（改完按回车或移开焦点生效）';
    keyInput.addEventListener('change', () => renameKey(token, keyInput));
    tdToken.appendChild(keyInput);

    const tdValue = document.createElement('td');
    const input = document.createElement('input');
    input.type = 'text';
    input.style.width = '100%';
    input.value = store.replacements[token];
    input.addEventListener('input', () => {
      store.replacements[token] = input.value;
      saveStore();
      if (scan) renderTokens();
    });
    tdValue.appendChild(input);

    const tdOp = document.createElement('td');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = '删除';
    btn.addEventListener('click', () => {
      delete store.replacements[token];
      saveStore();
      renderStore();
      renderTokens();
    });
    tdOp.appendChild(btn);

    tr.append(tdToken, tdValue, tdOp);
    tbody.appendChild(tr);
  }
  $('profile-count').textContent = tableFilter
    ? `替换表 ${allKeys.length} 项 · 匹配 ${keys.length} 项`
    : `替换表 ${allKeys.length} 项 · 数据保存在应用旁 data/store.json`;
}

// 键改名：change 事件触发（回车/失焦），避免键入中途重建表格
function renameKey(oldKey, inputEl) {
  const nk = inputEl.value.trim();
  if (!nk || nk === oldKey) { inputEl.value = oldKey; return; }
  if (Object.prototype.hasOwnProperty.call(store.replacements, nk)) {
    log(`键「${nk}」已存在，未修改`, true);
    inputEl.value = oldKey;
    return;
  }
  const v = store.replacements[oldKey];
  delete store.replacements[oldKey];
  store.replacements[nk] = v;
  saveStore();
  renderStore();
  if (scan) renderTokens();
}

function addEntry() {
  const token = $('add-token').value.trim();
  const value = $('add-value').value.trim();
  if (!token) return;
  store.replacements[token] = value;
  saveStore();
  $('add-token').value = '';
  $('add-value').value = '';
  renderStore();
  renderTokens();
}

function applyImportResult(r) {
  log(`导入完成：${r.rows} 行有效（新增 ${r.added}，更新 ${r.updated}${r.skipped ? `，跳过 ${r.skipped}` : ''}）→ 替换表「${store.active}」现共 ${r.total} 项`);
  return reloadStore().then(() => { if (scan) renderTokens(); });
}

async function importTable() {
  const r = await window.api.importMappings();
  if (!r || r.canceled) return;
  if (r.error) { log(r.error, true); return; }
  await applyImportResult(r);
}

async function importFromPath(p) {
  const r = await window.api.importPath(p);
  if (!r || r.canceled) return;
  if (r.error) { log(r.error, true); return; }
  await applyImportResult(r);
}

async function exportTable() {
  const r = await window.api.exportMappings();
  if (!r || r.canceled) return;
  if (r.error) { log(r.error, true); return; }
  log(`已导出替换表「${store.active}」共 ${r.count} 项：${r.path}`);
}

async function reloadStore() {
  const r = await window.api.loadStore();
  applyLoaded(r);
}

// ---------- 占位符/替换值清单 ----------
function renderTokens() {
  if (!scan) return;
  const tbody = $('token-body');
  tbody.textContent = '';
  const entries = Object.entries(scan.tokens).sort((a, b) => a[0].localeCompare(b[0], 'zh'));

  for (const [token, count] of entries) {
    const tr = document.createElement('tr');
    const tdStatus = document.createElement('td');
    const tdName = document.createElement('td');
    tdName.className = 'name';
    tdName.textContent = token;
    const tdCount = document.createElement('td');
    tdCount.textContent = String(count);
    const tdValue = document.createElement('td');
    const tdLoc = document.createElement('td');
    const locBtn = document.createElement('button');
    locBtn.type = 'button';
    locBtn.textContent = '位置';
    locBtn.addEventListener('click', () => togglePreview(token));
    tdLoc.appendChild(locBtn);

    if (mode === 'reverse') {
      const key = Object.keys(store.replacements).find((k) => String(store.replacements[k] || '').trim() === token);
      tdStatus.className = count > 0 ? 'status-ok' : 'status-skip';
      tdStatus.textContent = count > 0 ? '✓' : '－';
      tdValue.textContent = count > 0 ? `将替换为「${key}」` : '未出现，跳过';
    } else {
      const resolved = tokenResolved(token);
      tdStatus.className = resolved ? 'status-ok' : 'status-bad';
      tdStatus.textContent = resolved ? '✓' : '✗';
      if (resolved && resolved.rule === 'exact') {
        tdValue.textContent = resolved.value;
      } else if (resolved && resolved.rule === 'prefix') {
        tdValue.textContent = `${resolved.value}（经「${resolved.key}」前缀匹配）`;
      } else {
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'token-input';
        input.placeholder = '输入替换值';
        input.value = adhoc[token] || '';
        input.addEventListener('input', () => {
          adhoc[token] = input.value;
          const now = tokenResolved(token);
          tdStatus.textContent = now ? '✓' : '✗';
          tdStatus.className = now ? 'status-ok' : 'status-bad';
          updateGenerateState();
        });
        tdValue.appendChild(input);

        const label = document.createElement('label');
        label.className = 'persist-label';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        // 默认勾选必须显式落状态：只靠 change 事件会让「默认勾选未点击」的项丢失
        if (persist[token] === undefined) persist[token] = true;
        cb.checked = persist[token] !== false;
        cb.addEventListener('change', () => { persist[token] = cb.checked; });
        label.append(cb, document.createTextNode('存入替换表'));
        tdValue.appendChild(label);
      }
    }

    tr.append(tdStatus, tdName, tdCount, tdValue, tdLoc);
    tbody.appendChild(tr);
  }

  updateGenerateState();
}

function updateGenerateState() {
  if (!scan) { $('generate-btn').disabled = true; return; }
  if (mode === 'reverse') { $('generate-btn').disabled = false; return; }
  $('generate-btn').disabled = !Object.keys(scan.tokens).every((t) => tokenResolved(t) !== null);
}

function log(msg, isErr) {
  const el = $('log');
  el.classList.remove('hidden');
  const line = document.createElement('span');
  if (isErr) line.className = 'err';
  line.textContent = msg + '\n';
  el.appendChild(line);
  el.scrollTop = el.scrollHeight;
}

// ---------- 预览：替换位置 ----------
async function ensurePreviewData() {
  if (previewData && previewData.mode === mode && previewData.source === scan.sourcePath) return previewData.data;
  const r = await window.api.preview(scan.sourcePath, mode);
  if (r.error) { log(r.error, true); return null; }
  previewData = { mode, source: scan.sourcePath, data: r };
  return r;
}

async function togglePreview(token) {
  if (!scan) return;
  const box = $('preview-box');
  if (activePreviewToken === token && !box.classList.contains('hidden')) {
    box.classList.add('hidden');
    activePreviewToken = null;
    return;
  }
  activePreviewToken = token;
  box.classList.remove('hidden');
  box.textContent = '正在收集位置…';
  const data = await ensurePreviewData();
  if (!data || activePreviewToken !== token) return;
  renderPreview(token, data);
}

function renderPreview(token, data) {
  const box = $('preview-box');
  box.textContent = '';
  const head = document.createElement('div');
  head.className = 'preview-head';
  const title = document.createElement('strong');
  title.textContent = `「${token}」的替换位置（${data.capped ? '超过上限，仅显示前 ' + data.total + ' 中的部分' : data.total + ' 处/全部来源文件'}）`;
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '关闭';
  close.addEventListener('click', () => { box.classList.add('hidden'); activePreviewToken = null; });
  head.append(title, close);
  box.appendChild(head);

  let shown = 0;
  for (const item of data.items) {
    const hits = item.occurrences.filter((o) => (o.name || o.search) === token);
    if (hits.length === 0) continue;
    const fileLine = document.createElement('div');
    fileLine.className = 'preview-file';
    fileLine.textContent = item.rel;
    box.appendChild(fileLine);
    for (const o of hits.slice(0, 20)) {
      const line = document.createElement('div');
      line.className = 'preview-line';
      line.append(
        document.createTextNode('…' + o.before),
        Object.assign(document.createElement('mark'), { textContent: token }),
        document.createTextNode(o.after + '…'),
      );
      box.appendChild(line);
      shown++;
    }
    if (hits.length > 20) {
      const more = document.createElement('div');
      more.className = 'preview-more';
      more.textContent = `…该文件还有 ${hits.length - 20} 处`;
      box.appendChild(more);
    }
  }
  if (shown === 0) {
    const empty = document.createElement('div');
    empty.className = 'preview-line';
    empty.textContent = '没有找到该占位符/值的出现位置';
    box.appendChild(empty);
  }
}

// ---------- 主流程 ----------
async function rescan() {
  if (!scan) return;
  const r = await window.api.scan(scan.sourcePath, mode);
  if (r.error) { log(r.error, true); return; }
  applyScan(r);
}

function applyScan(r) {
  scan = r;
  adhoc = {};
  persist = {};
  previewData = null;
  activePreviewToken = null;
  $('preview-box').classList.add('hidden');
  $('outdir-name').value = scan.outDirName;
  renderSourceInfo();
  $('tokens-area').classList.remove('hidden');
  renderTokens();
}

function renderSourceInfo() {
  const files = scan.templates.length;
  const spots = Object.values(scan.tokens).reduce((a, b) => a + b, 0);
  $('source-info').innerHTML = '';
  if (mode === 'reverse') {
    const hit = Object.values(scan.tokens).filter((n) => n > 0).length;
    $('source-info').append(
      `${scan.sourcePath} · ${files} 个文件 · ${Object.keys(scan.tokens).length} 个值中 ${hit} 个有命中 / ${spots} 处`,
    );
  } else {
    $('source-info').append(
      `${scan.sourcePath} · ${files} 个模板文件 · ${Object.keys(scan.tokens).length} 种占位符 / ${spots} 处`,
    );
  }
  if (scan.month) {
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = scan.month;
    $('source-info').appendChild(badge);
  }
  const badge2 = document.createElement('span');
  badge2.className = 'badge';
  badge2.textContent = mode === 'reverse' ? '反向：值→键' : '正向：占位符→值';
  $('source-info').appendChild(badge2);
}

async function scanPath(p) {
  const r = await window.api.scan(p, mode);
  if (r.error) { log(r.error, true); return; }
  applyScan(r);
}

async function pickAndScan(kind) {
  const p = kind === 'zip'
    ? await window.api.pickZip()
    : kind === 'file'
      ? await window.api.pickFile()
      : await window.api.pickFolder();
  if (!p) return;
  await scanPath(p);
}

async function generate() {
  const req = {
    sourcePath: scan.sourcePath,
    outDirName: $('outdir-name').value.trim(),
    mode,
  };
  if (mode === 'forward') {
    const replacements = {};
    for (const token of Object.keys(scan.tokens)) {
      const r = tokenResolved(token);
      replacements[token] = r ? r.value : '';
    }
    req.replacements = replacements;
    req.persistTokens = Object.keys(persist).filter((t) => persist[t]);
    if (!req.outDirName) req.outDirName = '成品';
  } else if (!req.outDirName) {
    req.outDirName = '反向成品';
  }
  const r = await window.api.generate(req);
  if (r.error) { log(r.error, true); return; }
  for (const f of r.files) {
    const parts = Object.entries(f.replaced).map(([k, v]) => `${k}×${v}`);
    log(`已生成 ${f.rel}（${parts.join('，') || '无匹配'}）`);
  }
  if (Array.isArray(r.remaining) && r.remaining.length > 0) {
    for (const l of r.remaining) {
      log(`提示：${l.rel} 中仍有未替换的值：${Object.keys(l.tokens).join('、')}`, true);
    }
  }
  log(`完成：${r.outDir}`);
  await reloadStore();
  renderTokens();
}

function setMode(next) {
  mode = next;
  $('mode-forward').classList.toggle('active', mode === 'forward');
  $('mode-reverse').classList.toggle('active', mode === 'reverse');
  if (scan) rescan();
  else renderTokens();
}

// 文件拖入：窗口其余区域 = 模板源扫描；替换表卡片上 = 导入替换表（xlsx/csv）
const TABLE_EXTS = ['.xlsx', '.csv'];

function droppedPaths(e) {
  return Array.from((e.dataTransfer && e.dataTransfer.files) || [])
    .map((f) => { try { return window.api.pathForFile(f); } catch { return ''; } })
    .filter(Boolean);
}

function setupTableDrop() {
  const card = $('table-card');
  let depth = 0;
  card.addEventListener('dragenter', (e) => {
    e.preventDefault();
    e.stopPropagation();
    depth++;
    card.classList.add('drag-over-table');
  });
  card.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  card.addEventListener('dragleave', (e) => {
    e.preventDefault();
    e.stopPropagation();
    depth = Math.max(0, depth - 1);
    if (depth === 0) card.classList.remove('drag-over-table');
  });
  card.addEventListener('drop', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    depth = 0;
    card.classList.remove('drag-over-table');
    const paths = droppedPaths(e);
    if (paths.length === 0) return;
    const table = paths.find((p) => TABLE_EXTS.some((ext) => p.toLowerCase().endsWith(ext)));
    if (!table) { log('拖入替换表区域的文件需要是 .xlsx / .csv（模板包请拖到窗口其他区域）', true); return; }
    if (paths.length > 1) log(`一次导入一个替换表，已使用：${table}`);
    await importFromPath(table);
  });
}

function setupDragDrop() {
  let dragDepth = 0;
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    document.body.classList.add('drag-over');
  });
  window.addEventListener('dragleave', (e) => {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) document.body.classList.remove('drag-over');
  });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    document.body.classList.remove('drag-over');
    const paths = droppedPaths(e);
    if (paths.length === 0) { log('拖入的内容不是本地文件', true); return; }
    if (paths.length > 1) log(`一次处理一个来源，已使用第一个：${paths[0]}`);
    await scanPath(paths[0]);
  });
}

// ---------- 替换表折叠 ----------
function applyTableCollapsed(collapsed) {
  $('table-card').classList.toggle('collapsed', collapsed);
  $('table-chevron').textContent = collapsed ? '▸' : '▾';
  try { localStorage.setItem('tableCardCollapsed', collapsed ? '1' : '0'); } catch { /* 忽略存储不可用 */ }
}

function toggleTableCard() {
  applyTableCollapsed(!$('table-card').classList.contains('collapsed'));
}

// ---------- 替换表中心同步 ----------
function centerStatus(msg, isErr) {
  const el = $('center-status');
  el.textContent = msg;
  el.className = isErr ? 'bad' : 'ok';
}

async function centerTest() {
  const url = $('center-url').value.trim();
  if (!url) { centerStatus('请先填写服务器地址', true); return; }
  centerStatus('连接中…');
  const r = await window.api.centerTest(url);
  centerStatus(r.message, !r.ok);
  if (r.ok) {
    settings.serverUrl = url;
    window.api.settingsSave(settings);
  }
}

async function centerPull() {
  const url = $('center-url').value.trim();
  if (!url) { centerStatus('请先填写服务器地址', true); return; }
  if (!confirm('将用中心权威表覆盖本地全部替换表（含多替换表），确定？')) return;
  centerStatus('拉取中…');
  const r = await window.api.centerPull(url);
  if (r.error) { centerStatus(r.error, true); return; }
  settings.serverUrl = url;
  window.api.settingsSave(settings);
  applyLoaded(r.loaded);
  centerStatus(`拉取成功：${Object.keys(r.loaded.profiles).length} 张替换表已覆盖本地`);
  log(`已从替换表中心拉取：${Object.keys(r.loaded.profiles).length} 张表`);
}

async function centerPush() {
  const url = $('center-url').value.trim();
  if (!url) { centerStatus('请先填写服务器地址', true); return; }
  settings.adminPass = $('center-admin-pass').value;
  const total = Object.values(store.profiles).reduce((n, p) => n + Object.keys(p).length, 0);
  if (!confirm(`将用本地替换表（${Object.keys(store.profiles).length} 张 / ${total} 项）覆盖中心权威表，确定？`)) return;
  centerStatus('推送中…');
  const r = await window.api.centerPush(url, settings.adminPass);
  if (r.error) { centerStatus(r.error, true); return; }
  window.api.settingsSave(settings);
  centerStatus(`推送成功：${r.profileCount} 张表 / ${r.total} 项已成为权威表`);
  log(`已推送到替换表中心：${r.profileCount} 张表 / ${r.total} 项`);
}

// ---------- 更新日志 ----------
async function toggleChangelog() {
  const overlay = $('changelog-overlay');
  if (!overlay.classList.contains('hidden')) { overlay.classList.add('hidden'); return; }
  overlay.classList.remove('hidden');
  const list = $('changelog-list');
  list.textContent = '';
  $('changelog-sub').textContent = '读取中…';
  const [info, r] = [await window.api.appInfo(), await window.api.changelog()];
  if (r.error) { $('changelog-sub').textContent = r.error; return; }
  $('changelog-sub').textContent = `当前版本 v${info.version} · 共 ${r.changelog.versions.length} 个版本`;
  for (const v of r.changelog.versions) {
    const div = document.createElement('div');
    div.className = 'cl-version';
    const head = document.createElement('div');
    head.className = 'cl-version-head';
    const strong = document.createElement('strong');
    strong.textContent = 'v' + v.version;
    head.appendChild(strong);
    if (v.version === info.version) {
      const cur = document.createElement('span');
      cur.className = 'cl-current';
      cur.textContent = '当前版本';
      head.appendChild(cur);
    }
    const date = document.createElement('span');
    date.className = 'cl-date';
    date.textContent = v.date;
    head.appendChild(date);
    const ul = document.createElement('ul');
    for (const item of v.items) {
      const li = document.createElement('li');
      li.textContent = item;
      ul.appendChild(li);
    }
    div.append(head, ul);
    list.appendChild(div);
  }
}

function setupEvents() {
  $('add-btn').addEventListener('click', addEntry);
  $('import-btn').addEventListener('click', importTable);
  $('export-btn').addEventListener('click', exportTable);
  $('pick-zip').addEventListener('click', () => pickAndScan('zip'));
  $('pick-folder').addEventListener('click', () => pickAndScan('folder'));
  $('pick-file').addEventListener('click', () => pickAndScan('file'));
  $('generate-btn').addEventListener('click', generate);
  $('mode-forward').addEventListener('click', () => setMode('forward'));
  $('mode-reverse').addEventListener('click', () => setMode('reverse'));
  $('profile-select').addEventListener('change', () => profileOp(window.api.profileSwitch, $('profile-select').value));
  $('profile-add-btn').addEventListener('click', onProfileAdd);
  $('profile-rename-btn').addEventListener('click', onProfileRename);
  $('profile-delete-btn').addEventListener('click', onProfileDelete);
  $('changelog-btn').addEventListener('click', toggleChangelog);
  $('center-url').addEventListener('change', () => {
    settings.serverUrl = $('center-url').value.trim();
    window.api.settingsSave(settings);
  });
  $('center-test-btn').addEventListener('click', centerTest);
  $('center-pull-btn').addEventListener('click', centerPull);
  $('center-push-btn').addEventListener('click', centerPush);
  $('changelog-overlay').addEventListener('click', (e) => {
    if (e.target === $('changelog-overlay')) $('changelog-overlay').classList.add('hidden');
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') $('changelog-overlay').classList.add('hidden');
  });
  $('table-card-head').addEventListener('click', toggleTableCard);
  $('table-search').addEventListener('input', () => {
    tableFilter = $('table-search').value.trim().toLowerCase();
    renderStore();
  });
  try { applyTableCollapsed(localStorage.getItem('tableCardCollapsed') === '1'); } catch { /* 忽略 */ }
  setupTableDrop();
  setupDragDrop();
}

(async function init() {
  settings = await window.api.settingsLoad();
  $('center-url').value = settings.serverUrl || '';
  $('center-admin-pass').value = settings.adminPass || '';
  await reloadStore();
  setupEvents();
  setMode('forward');
})();
