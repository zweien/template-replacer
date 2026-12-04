'use strict';
// Electron 主进程：窗口、IPC、数据目录解析。

const { app, BrowserWindow, Menu, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const url = require('url');
const os = require('os');
const fs = require('fs');
const store = require('./lib/store');
const settings = require('./lib/settings');
const sync = require('./lib/sync');
const { resolveToken } = require('./lib/resolve');
const { parseMappingFile, exportMappingsFile } = require('./lib/importer');
const { scanSource, scanReverse, generate, previewSource, isOfficeFile } = require('./lib/ooxml');

// 反向替换对：替换表中所有非空「值 → 键」，按值长度降序（长词优先，避免子串遮蔽）
function buildReversePairs() {
  const data = store.load(dataDir);
  return Object.entries(data.replacements)
    .filter(([, v]) => String(v || '').trim())
    .map(([k, v]) => ({ search: String(v).trim(), replace: k }))
    .sort((a, b) => b.search.length - a.search.length);
}

// 输入源类型：zip 包 / 单个 office 文件 / 文件夹
function sourceKind(sourcePath) {
  const lower = sourcePath.toLowerCase();
  if (lower.endsWith('.zip')) return 'zip';
  if (lower.endsWith('.docx') || lower.endsWith('.xlsx')) return 'file';
  return 'folder';
}

// 打包版：数据放在 exe 同级 data/（绿色版习惯，整目录拷贝即备份）；开发态：项目 data/
const dataDir = app.isPackaged
  ? path.join(path.dirname(app.getPath('exe')), 'data')
  : path.join(__dirname, 'data');

let win = null;

function createWindow() {
  const iconPath = path.join(__dirname, 'build', 'icon.png');
  win = new BrowserWindow({
    width: 1180,
    height: 860,
    title: '模板替换工具',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  const rasterIdx = process.argv.indexOf('--rasterize-icon');
  if (rasterIdx !== -1) {
    // 把 VI 的 SVG 图块光栅化为 PNG（构建期使用）
    const svgPath = process.argv[rasterIdx + 1];
    const outPath = process.argv[rasterIdx + 2];
    const rw = new BrowserWindow({
      width: 256, height: 256, show: true, frame: false, resizable: false,
      useContentSize: true, webPreferences: { sandbox: true },
    });
    const tmpHtml = path.join(os.tmpdir(), 'icon-raster.html');
    fs.writeFileSync(tmpHtml, `<!DOCTYPE html><html><body style="margin:0;overflow:hidden"><img src="${url.pathToFileURL(svgPath).href}" style="width:256px;height:256px;display:block"></body></html>`);
    rw.loadFile(tmpHtml);
    rw.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        try {
          rw.show(); rw.focus(); rw.moveTop();
          await new Promise((r) => setTimeout(r, 500));
          const image = await rw.webContents.capturePage();
          fs.mkdirSync(path.dirname(outPath), { recursive: true });
          fs.writeFileSync(outPath, image.toPNG());
          console.log('ICON_SAVED ' + outPath);
        } catch (e) {
          console.log('ICON_FAIL ' + e.message);
        }
        app.quit();
      }, 300);
    });
    return;
  }
  const shotIdx = process.argv.indexOf('--screenshot');
  if (shotIdx !== -1) {
    const outPath = process.argv[shotIdx + 1];
    const demoIdx = process.argv.indexOf('--demo');
    const demoDir = demoIdx !== -1 ? process.argv[demoIdx + 1] : null;
    const previewIdx = process.argv.indexOf('--preview-token');
    const previewToken = previewIdx !== -1 ? process.argv[previewIdx + 1] : null;
    const openChangelog = process.argv.includes('--open-changelog');
    win.webContents.once('did-finish-load', async () => {
      setTimeout(async () => {
        try {
          if (demoDir) {
            const script = `(async () => {
              await scanPath(${JSON.stringify(demoDir)});
              ${previewToken ? `await togglePreview(${JSON.stringify(previewToken)});` : ''}
              ${previewToken ? `document.getElementById('preview-box').scrollIntoView({ block: 'center' });` : ''}
              await new Promise((r) => setTimeout(r, 400));
            })()`;
            await win.webContents.executeJavaScript(script, true);
          }
          if (openChangelog) {
            await win.webContents.executeJavaScript('(async () => { await toggleChangelog(); })()', true);
            await new Promise((r) => setTimeout(r, 400));
          }
          win.show();
          win.focus();
          win.moveTop();
          await new Promise((r) => setTimeout(r, 600));
          const image = await win.webContents.capturePage();
          const buffer = image.toPNG();
          fs.mkdirSync(path.dirname(outPath), { recursive: true });
          fs.writeFileSync(outPath, buffer);
          console.log('SCREENSHOT_SAVED ' + outPath);
        } catch (e) {
          console.log('SCREENSHOT_FAIL ' + e.message);
        }
        app.quit();
      }, 1500);
    });
    return;
  }
  if (process.argv.includes('--smoke')) {
    win.webContents.once('did-finish-load', () => {
      console.log('SMOKE_OK');
      app.quit();
    });
  } else if (process.argv.includes('--selftest')) {
    // 诊断：捕获渲染进程报错，并模拟「导入后刷新」验证渲染路径（结束后还原数据）
    win.webContents.on('console-message', (_e, level, message, line, sourceId) => {
      if (level >= 2) console.log(`[renderer:${level}] ${message} (${sourceId}:${line})`);
    });
    win.webContents.once('did-finish-load', async () => {
      try {
        const result = await win.webContents.executeJavaScript(`
          (async () => {
            const prev = await window.api.loadStore();
            await window.api.saveStore({ replacements: { '自检甲': '全称甲', '自检乙': '全称乙' } });
            store = await window.api.loadStore();   // 与 importTable 一致：赋回模块级变量
            renderStore();
            const rows = document.querySelectorAll('#table-body tr').length;
            const firstRow = document.querySelector('#table-body tr');
            await window.api.saveStore(prev);
            store = await window.api.loadStore();
            renderStore();
            const restoredRows = document.querySelectorAll('#table-body tr').length;
            return {
              rows,
              firstRowText: firstRow ? firstRow.textContent : '',
              restoredRows,
              dragApiReady: typeof window.api.pathForFile === 'function',
              importPathReady: typeof window.api.importPath === 'function',
              fakeFileSafe: (() => { try { return window.api.pathForFile({}) === ''; } catch { return 'THREW'; } })(),
            };
          })()
        `);
        console.log('SELFTEST ' + JSON.stringify(result));
      } catch (e) {
        console.log('SELFTEST_FAIL ' + e.message);
      }
      app.quit();
    });
  }
}

// 汇总扫描结果的占位符（名 -> 总次数）
function aggregateTokens(templates) {
  const all = {};
  for (const t of templates) for (const [k, v] of Object.entries(t.tokens)) all[k] = (all[k] || 0) + v;
  return all;
}

ipcMain.handle('app:info', () => ({ version: app.getVersion(), name: '模板替换工具' }));
ipcMain.handle('app:changelog', () => {
  try {
    return { ok: true, changelog: JSON.parse(fs.readFileSync(path.join(__dirname, 'CHANGELOG.json'), 'utf8')) };
  } catch (err) {
    return { error: '读取更新日志失败：' + err.message };
  }
});
ipcMain.handle('settings:load', () => settings.load(dataDir));
ipcMain.handle('settings:save', (_e, data) => { settings.save(dataDir, data); return { ok: true }; });

ipcMain.handle('center:test', async (_e, serverUrl) => {
  try {
    const r = await sync.testConnection(serverUrl);
    return { ok: true, message: `连接成功，中心版本 v${r.version}` };
  } catch (err) {
    return { ok: false, message: '无法连接：' + (err.name === 'TimeoutError' ? '超时（请检查地址与网络）' : err.message) };
  }
});

ipcMain.handle('center:pull', async (_e, serverUrl) => {
  try {
    const remote = await sync.pull(serverUrl);
    return { ok: true, loaded: remote };
  } catch (err) {
    return { error: '拉取失败：' + (err.name === 'TimeoutError' ? '超时（请检查地址与网络）' : err.message) };
  }
});

ipcMain.handle('center:push', async (_e, serverUrl, adminPass) => {
  try {
    const pass = String(adminPass !== undefined ? adminPass : settings.load(dataDir).adminPass);
    const local = store.load(dataDir);
    const total = Object.values(local.profiles).reduce((n, p) => n + Object.keys(p).length, 0);
    const r = await sync.push(serverUrl, { profiles: local.profiles, active: local.active }, pass);
    return { ok: true, total: r.total, profileCount: Object.keys(r.profiles).length };
  } catch (err) {
    return { error: '推送失败：' + (err.name === 'TimeoutError' ? '超时（请检查地址与网络）' : err.message) };
  }
});

ipcMain.handle('store:load', () => store.load(dataDir));
ipcMain.handle('store:save', (_e, data) => { store.saveActive(dataDir, data.replacements || {}); return { ok: true }; });

function profileResult(loaded) {
  return { ok: true, active: loaded.active, profiles: Object.keys(loaded.profiles), replacements: loaded.replacements };
}
ipcMain.handle('profile:switch', (_e, name) => {
  try { return profileResult(store.switchProfile(dataDir, name)); } catch (err) { return { error: err.message }; }
});
ipcMain.handle('profile:add', (_e, name) => {
  try { return profileResult(store.addProfile(dataDir, name)); } catch (err) { return { error: err.message }; }
});
ipcMain.handle('profile:rename', (_e, oldName, newName) => {
  try { return profileResult(store.renameProfile(dataDir, oldName, newName)); } catch (err) { return { error: err.message }; }
});
ipcMain.handle('profile:delete', (_e, name) => {
  try { return profileResult(store.deleteProfile(dataDir, name)); } catch (err) { return { error: err.message }; }
});

ipcMain.handle('preview', (_e, sourcePath, mode) => {
  try {
    const kind = sourceKind(sourcePath);
    const op = mode === 'reverse' ? { reverse: buildReversePairs() } : { forward: true };
    return { ok: true, ...previewSource(sourcePath, kind, op) };
  } catch (err) {
    return { error: '预览失败：' + err.message };
  }
});

ipcMain.handle('dialog:pickZip', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: '选择模板包（zip）',
    filters: [{ name: '模板包', extensions: ['zip'] }],
    properties: ['openFile'],
  });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('dialog:pickFolder', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: '选择已解压的模板文件夹',
    properties: ['openDirectory'],
  });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('dialog:pickFile', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: '选择单个文档（docx / xlsx）',
    filters: [{ name: '文档', extensions: ['docx', 'xlsx'] }],
    properties: ['openFile'],
  });
  return r.canceled || r.filePaths.length === 0 ? null : r.filePaths[0];
});

ipcMain.handle('scan', (_e, sourcePath, mode) => {
  try {
    const kind = sourceKind(sourcePath);
    let templates, month, totals;
    if (mode === 'reverse') {
      const pairs = buildReversePairs();
      if (pairs.length === 0) return { error: '替换表为空，没有可反向替换的条目。请先在替换表中添加条目或导入。' };
      const r = scanReverse(sourcePath, kind, pairs);
      templates = r.templates;
      month = r.month;
      totals = r.totals;
    } else {
      const r = scanSource(sourcePath, kind);
      templates = r.templates;
      month = r.month;
    }
    if (templates.length === 0) return { error: '所选位置没有找到 .docx/.xlsx 文件' };
    // 疑似 zip 内文件名乱码（GBK 无 UTF-8 标志）：提示改用文件夹入口
    if (kind === 'zip') {
      const bad = templates.some((t) => /\uFFFD/.test(t.rel)) ||
        templates.every((t) => /[ÚÄÂÈËÎÏÔÖÜÃÑÆØ]{2,}/.test(path.basename(t.rel)));
      if (bad) return { error: '压缩包内文件名出现乱码（编码不兼容）。请把压缩包解压后，改用「选择文件夹」入口。' };
    }
    const dirPrefix = mode === 'reverse' ? '反向' : '成品';
    return {
      sourcePath, kind, mode: mode === 'reverse' ? 'reverse' : 'forward',
      templates, month, totals,
      outDirName: month ? `${dirPrefix}-${month}` : `${dirPrefix}成品`,
      tokens: aggregateTokens(templates),
    };
  } catch (err) {
    return { error: '读取失败：' + err.message };
  }
});

// 从文件导入替换表并合并进当前激活 profile（对话框与拖入共用）
async function importTableFile(filePath) {
  try {
    const { mappings, rows, skipped, sheet } = parseMappingFile(filePath);
    if (rows === 0) {
      return { error: `没有从文件中解析到条目（${sheet ? `工作表「${sheet}」` : ''}${skipped ? `，${skipped} 行被跳过` : ''}）。` +
        '请确认格式：第一列=占位符名/简称，第二列=替换值；或首行表头含「简称」「全称」。' };
    }
    const data = store.load(dataDir);
    let added = 0, updated = 0;
    for (const [k, v] of Object.entries(mappings)) {
      if (Object.prototype.hasOwnProperty.call(data.replacements, k)) {
        if (data.replacements[k] !== v) updated++;
      } else added++;
      data.replacements[k] = v;
    }
    store.saveActive(dataDir, data.replacements);
    return { ok: true, rows, skipped, added, updated, total: Object.keys(data.replacements).length };
  } catch (err) {
    return { error: '导入失败：' + err.message };
  }
}

ipcMain.handle('mapping:import', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: '选择替换表文件（xlsx / csv）',
    filters: [{ name: '替换表', extensions: ['xlsx', 'csv'] }],
    properties: ['openFile'],
  });
  if (r.canceled || r.filePaths.length === 0) return { canceled: true };
  return importTableFile(r.filePaths[0]);
});
ipcMain.handle('mapping:importPath', (_e, p) => importTableFile(p));

ipcMain.handle('mapping:export', async () => {
  const r = await dialog.showSaveDialog(win, {
    title: '导出替换表',
    defaultPath: '替换表.xlsx',
    filters: [{ name: '替换表', extensions: ['xlsx', 'csv'] }],
  });
  if (r.canceled || !r.filePath) return { canceled: true };
  try {
    const count = exportMappingsFile(r.filePath, store.load(dataDir).replacements);
    return { ok: true, path: r.filePath, count };
  } catch (err) {
    return { error: '导出失败：' + err.message };
  }
});

ipcMain.handle('generate', (_e, req) => {
  const { sourcePath, outDirName, replacements, persistTokens, mode } = req || {};
  const isReverse = mode === 'reverse';
  try {
    const kind = sourceKind(sourcePath);
    let op;
    if (isReverse) {
      const pairs = buildReversePairs();
      if (pairs.length === 0) return { error: '替换表为空，没有可反向替换的条目。' };
      op = { reverse: pairs };
    } else {
      // 正向：重新扫描，并以主进程的解析规则（精确→前缀兜底）构建替换表——不放过任何 {{
      const { templates } = scanSource(sourcePath, kind);
      const all = aggregateTokens(templates);
      const storeData = store.load(dataDir);
      const lookup = {};
      for (const token of Object.keys(all)) {
        const r = resolveToken(token, storeData.replacements);
        if (r) lookup[token] = r.value;
      }
      // 界面当场补录的值优先（本次生成的临时值）
      for (const [k, v] of Object.entries(replacements || {})) {
        const vv = String(v || '').trim();
        if (vv) lookup[k] = vv;
      }
      const missing = Object.keys(all).filter((k) => !String(lookup[k] || '').trim());
      if (missing.length > 0) return { error: '以下占位符没有替换值，已阻止生成：' + missing.join('、') };
      op = { forward: lookup };
    }

    const outDir = path.join(path.dirname(sourcePath), outDirName || (isReverse ? '反向成品' : '成品'));
    fs.mkdirSync(outDir, { recursive: true });
    const result = generate(sourcePath, kind, outDir, op);

    // 当场补录并勾选「存入替换表」的，写入当前激活替换表（仅正向）
    if (!isReverse && Array.isArray(persistTokens) && persistTokens.length > 0) {
      store.persistAdhoc(dataDir, persistTokens, replacements);
    }

    if (result.leftovers.length > 0) {
      return { error: '安全网触发，成品中仍残留占位符：' +
        result.leftovers.map((l) => `${l.rel}: ${Object.keys(l.tokens).join('、')}`).join('；') };
    }

    shell.openPath(outDir);
    const written = result.files.filter((f) => isOfficeFile(f.rel));
    return { ok: true, outDir, files: written, remaining: result.remaining };
  } catch (err) {
    return { error: '生成失败：' + err.message };
  }
});

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
