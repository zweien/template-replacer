'use strict';
// 渲染进程逻辑：模式切换（正向：占位符→值；反向：值→键）
// + 选包 → 清单 → 生成 主流程 + 统一替换表编辑/导入/导出。

const $ = (id) => document.getElementById(id);

let store = { replacements: {} };
let scan = null;            // api.scan 的结果
let mode = 'forward';       // 'forward' | 'reverse'
let adhoc = {};             // 正向：未匹配占位符的当场输入 {token: 值}
let persist = {};           // 正向：{token: 是否存入替换表}

function saveStore() { window.api.saveStore(store); }

// 与 lib/resolve.js 同逻辑的界面预览副本（沙箱 preload 不能 require 本地模块），
// 修改解析规则时两处需同步。
// 规则：① 整串精确 ② 前缀兜底（占位符名以「键-」开头时用该键的值，取最长键）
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

// 正向：返回 { value, rule, key? } 或 null（未解析）。rule: exact|prefix|adhoc
function tokenResolved(token) {
  const mapped = resolveToken(token, store.replacements);
  if (mapped) return mapped;
  const a = (adhoc[token] || '').trim();
  return a ? { value: a, rule: 'adhoc' } : null;
}

// ---------- 替换表 ----------
function renderStore() {
  const tbody = $('table-body');
  tbody.textContent = '';
  for (const token of Object.keys(store.replacements).sort((a, b) => a.localeCompare(b, 'zh'))) {
    const tr = document.createElement('tr');

    const tdToken = document.createElement('td');
    tdToken.className = 'name';
    tdToken.textContent = token;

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

  $('store-hint').textContent =
    `替换表 ${Object.keys(store.replacements).length} 项 · 数据保存在应用旁 data/store.json`;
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

async function importTable() {
  const r = await window.api.importMappings();
  if (!r || r.canceled) return;
  if (r.error) { log(r.error, true); return; }
  log(`导入完成：${r.rows} 行有效（新增 ${r.added}，更新 ${r.updated}${r.skipped ? `，跳过 ${r.skipped}` : ''}），替换表现共 ${r.total} 项`);
  store = await window.api.loadStore();
  renderStore();
  if (scan) renderTokens();
}

async function exportTable() {
  const r = await window.api.exportMappings();
  if (!r || r.canceled) return;
  if (r.error) { log(r.error, true); return; }
  log(`已导出 ${r.count} 项替换表：${r.path}`);
}

// ---------- 占位符/替换值清单 ----------
function renderTokens() {
  if (!scan) return; // 未选模板包时清单区为空，避免空指针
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

    if (mode === 'reverse') {
      // 值 → 键：列出替换表「值」在文档中的出现情况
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
        // 本次补录或未解析：始终保留输入框（键入时不重建行，避免丢失焦点）
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'token-input';
        input.placeholder = '输入替换值';
        input.value = adhoc[token] || '';
        input.addEventListener('input', () => {
          adhoc[token] = input.value;
          // 就地更新状态图标与生成按钮，不重建表格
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
        cb.checked = persist[token] !== false; // 默认勾选
        cb.addEventListener('change', () => { persist[token] = cb.checked; });
        label.append(cb, document.createTextNode('存入替换表'));
        tdValue.appendChild(label);
      }
    }

    tr.append(tdStatus, tdName, tdCount, tdValue);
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

// ---------- 主流程 ----------
async function rescan() {
  if (!scan) return;
  const r = await window.api.scan(scan.sourcePath, mode);
  if (r.error) { log(r.error, true); return; }
  scan = r;
  adhoc = {};
  persist = {};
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
  scan = r;
  adhoc = {};
  persist = {};
  $('outdir-name').value = scan.outDirName;
  renderSourceInfo();
  $('tokens-area').classList.remove('hidden');
  renderTokens();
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

// 文件拖入：zip / docx / xlsx / 文件夹均可，等价于对应入口按钮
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
    const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
    if (files.length === 0) return;
    const paths = files
      .map((f) => { try { return window.api.pathForFile(f); } catch { return ''; } })
      .filter(Boolean);
    if (paths.length === 0) { log('拖入的内容不是本地文件', true); return; }
    if (paths.length > 1) log(`一次处理一个来源，已使用第一个：${paths[0]}`);
    await scanPath(paths[0]);
  });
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
  // 当场补录可能已写入替换表，刷新编辑区
  store = await window.api.loadStore();
  renderStore();
  renderTokens();
}

function setMode(next) {
  mode = next;
  $('mode-forward').classList.toggle('active', mode === 'forward');
  $('mode-reverse').classList.toggle('active', mode === 'reverse');
  if (scan) rescan();
  else renderTokens();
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
  setupDragDrop();
}

(async function init() {
  store = await window.api.loadStore();
  renderStore();
  setupEvents();
  setMode('forward');
})();
