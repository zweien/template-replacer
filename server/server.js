'use strict';
// 替换表中心：内网多人共用的权威替换表服务。
// - 网页端：替换表管理（CRUD / 多 profile / 搜索 / 导入导出 / 备份下载）
// - API：供桌面版整包拉取/推送（服务端为权威表，LWW）
// 无鉴权（内网完全信任），无操作记录（ADR-0003）。

const express = require('express');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const multer = require('multer');
const AdmZip = require('adm-zip');
const store = require('../app/lib/store');
const { parseMappingFile, exportMappingsFile } = require('../app/lib/importer');
const { scanSource, generate } = require('../app/lib/ooxml');

const PORT = parseInt(process.env.PORT || '8787', 10);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const ADMIN_PASS = process.env.ADMIN_PASS || ''; // 未设置 = 无鉴权（读写开放）
const BAK_KEEP = 5; // 滚动保留份数

const app = express();
app.use(express.json({ limit: '20mb' }));

// 对外集成：/api 开放跨源（读开放、写需管理口令），便于其他应用/网页直接调用
app.use('/api', (req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
  res.set('Access-Control-Allow-Headers', 'Content-Type, x-admin-pass');
  res.set('Access-Control-Max-Age', '86400');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// 管理员鉴权：写操作需请求头 x-admin-pass 匹配 ADMIN_PASS（读操作始终开放）。
// ADMIN_PASS 未设置时跳过校验（内网信任模式，兼容现有部署）。
function requireAdmin(req, res, next) {
  if (!ADMIN_PASS) return next();
  if (req.get('x-admin-pass') === ADMIN_PASS) return next();
  res.status(401).json({ error: '需要管理员口令（请联系管理员，或输入后重试）' });
}

// ---------- 写入前滚动备份：store.json → store.json.bak.N ----------
function backupBeforeWrite() {
  const target = path.join(DATA_DIR, 'store.json');
  if (!fs.existsSync(target)) return;
  for (let i = BAK_KEEP - 1; i >= 1; i--) {
    const from = path.join(DATA_DIR, `store.json.bak.${i}`);
    const to = path.join(DATA_DIR, `store.json.bak.${i + 1}`);
    if (fs.existsSync(from)) fs.renameSync(from, to);
  }
  fs.copyFileSync(target, path.join(DATA_DIR, 'store.json.bak.1'));
}

function mutate(fn) {
  backupBeforeWrite();
  return fn();
}

// ---------- API ----------
function currentVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version;
  } catch {
    return require('./package.json').version;
  }
}
app.get('/api/version', (_req, res) => res.json({ version: currentVersion(), adminRequired: !!ADMIN_PASS }));
app.get('/api/admin/check', requireAdmin, (_req, res) => res.json({ ok: true }));
app.get('/api/store', (_req, res) => res.json(store.load(DATA_DIR)));

// 对外集成端点：其他应用获取替换信息（读开放）
// GET /api/profiles → { profiles: [名称...], active }
app.get('/api/profiles', (_req, res) => {
  const s = store.load(DATA_DIR);
  res.json({ profiles: Object.keys(s.profiles), active: s.active });
});
// GET /api/table        → 激活 profile 的扁平键值表 {"占位符名":"替换值",...}
// GET /api/table?profile=X → 指定 profile
app.get('/api/table', (req, res) => {
  const s = store.load(DATA_DIR);
  const name = req.query.profile ? String(req.query.profile) : s.active;
  if (!s.profiles[name]) return res.status(404).json({ error: `替换表「${name}」不存在` });
  res.set('Cache-Control', 'no-cache');
  res.type('application/json; charset=utf-8').json(s.profiles[name]);
});

app.put('/api/replacements', requireAdmin, (req, res) => {
  const r = mutate(() => store.saveActive(DATA_DIR, (req.body && req.body.replacements) || {}));
  res.json({ ok: true, total: Object.keys(r.replacements).length });
});

app.post('/api/profiles/switch', requireAdmin, (req, res) => {
  try { res.json(mutate(() => store.switchProfile(DATA_DIR, req.body.name))); }
  catch (err) { res.status(400).json({ error: err.message }); }
});
app.post('/api/profiles/add', requireAdmin, (req, res) => {
  try { res.json(mutate(() => store.addProfile(DATA_DIR, req.body.name))); }
  catch (err) { res.status(400).json({ error: err.message }); }
});
app.post('/api/profiles/rename', requireAdmin, (req, res) => {
  try { res.json(mutate(() => store.renameProfile(DATA_DIR, req.body.oldName, req.body.newName))); }
  catch (err) { res.status(400).json({ error: err.message }); }
});
app.post('/api/profiles/delete', requireAdmin, (req, res) => {
  try { res.json(mutate(() => store.deleteProfile(DATA_DIR, req.body.name))); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

// 桌面版整包同步：GET = 拉取权威表（开放）；POST = 推送覆盖（需管理员口令）
app.get('/api/sync/full', (_req, res) => res.json(store.load(DATA_DIR)));
app.post('/api/sync/full', requireAdmin, (req, res) => {
  const body = req.body || {};
  if (!body.profiles || typeof body.profiles !== 'object' || Object.keys(body.profiles).length === 0) {
    return res.status(400).json({ error: '推送内容缺少 profiles' });
  }
  const r = mutate(() => {
    const profiles = {};
    for (const [k, v] of Object.entries(body.profiles)) {
      const name = String(k).trim();
      if (name) profiles[name] = v && typeof v === 'object' ? v : {};
    }
    const active = typeof body.active === 'string' && profiles[body.active] ? body.active : Object.keys(profiles)[0];
    store.save(DATA_DIR, { profiles, active });
    return store.load(DATA_DIR);
  });
  const total = Object.values(r.profiles).reduce((n, p) => n + Object.keys(p || {}).length, 0);
  res.json({ ok: true, active: r.active, profiles: Object.keys(r.profiles), total });
});

// 上传导入替换表（xlsx/csv 原始字节），合并进当前激活 profile
app.put('/api/import', requireAdmin, express.raw({ type: () => true, limit: '20mb' }), (req, res) => {
  const name = String(req.query.filename || 'upload.xlsx');
  const tmp = path.join(os.tmpdir(), 'center-import-' + Date.now() + path.extname(name));
  fs.writeFileSync(tmp, req.body);
  try {
    const { mappings, rows, skipped, sheet } = parseMappingFile(tmp);
    if (rows === 0) {
      return res.status(400).json({ error: `没有从文件中解析到条目（${sheet ? `工作表「${sheet}」` : ''}）。` +
        '格式：第一列=占位符名/简称，第二列=替换值；或首行表头含「简称」「全称」。' });
    }
    const data = store.load(DATA_DIR);
    let added = 0, updated = 0;
    for (const [k, v] of Object.entries(mappings)) {
      if (Object.prototype.hasOwnProperty.call(data.replacements, k)) {
        if (data.replacements[k] !== v) updated++;
      } else added++;
      data.replacements[k] = v;
    }
    mutate(() => store.saveActive(DATA_DIR, data.replacements));
    const after = store.load(DATA_DIR);
    res.json({ ok: true, rows, skipped, added, updated, total: Object.keys(after.replacements).length });
  } catch (err) {
    res.status(400).json({ error: '导入失败：' + err.message });
  } finally {
    fs.unlinkSync(tmp);
  }
});

// ---------- 在线替换：上传模板 → 引擎处理 → 下载成品 ----------
// 任务暂存于服务器临时目录；成品下载后立即删除，未取走则 1 小时后过期清理。
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 50 } });
const JOBS = new Map();
const JOB_TTL = 60 * 60 * 1000;

function sweepJobs() {
  const now = Date.now();
  for (const [id, job] of JOBS) {
    if (now - job.createdAt > JOB_TTL) {
      try { fs.rmSync(job.dir, { recursive: true, force: true }); } catch { /* 忽略 */ }
      JOBS.delete(id);
    }
  }
}

function aggregateTokensOf(templates) {
  const all = {};
  for (const t of templates) for (const [k, v] of Object.entries(t.tokens)) all[k] = (all[k] || 0) + v;
  return all;
}

app.post('/api/jobs', upload.array('files', 50), (req, res) => {
  sweepJobs();
  const files = req.files || [];
  if (files.length === 0) return res.status(400).json({ error: '未上传任何文件' });
  const jobId = crypto.randomUUID();
  const dir = path.join(os.tmpdir(), 'center-job-' + jobId);
  const filesDir = path.join(dir, 'files');
  fs.mkdirSync(filesDir, { recursive: true });
  try {
    if (files.length === 1 && /\.zip$/i.test(files[0].originalname)) {
      new AdmZip(files[0].buffer).extractAllTo(filesDir, true);
    } else {
      const used = new Set();
      for (const f of files) {
        // multer/busboy 以 latin1 解码 multipart 文件名——从 latin1 还原 UTF-8，保住中文文件名
        const original = Buffer.from(f.originalname, 'latin1').toString('utf8');
        let base = path.basename(original).replace(/[\\/:*?"<>|]/g, '_');
        if (used.has(base)) base = `${Date.now()}-${base}`;
        used.add(base);
        fs.writeFileSync(path.join(filesDir, base), f.buffer);
      }
    }
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    return res.status(400).json({ error: '压缩包解压失败：' + err.message });
  }
  const scan = scanSource(filesDir, 'folder');
  if (scan.templates.length === 0) {
    fs.rmSync(dir, { recursive: true, force: true });
    return res.status(400).json({ error: scan.badFiles.length > 0
      ? '这些文件损坏或不是有效的 Office 文件：' + scan.badFiles.join('、')
      : '上传内容中没有找到 .docx/.xlsx 文件' });
  }
  const tokens = aggregateTokensOf(scan.templates);
  JOBS.set(jobId, { id: jobId, dir, filesDir, month: scan.month, createdAt: Date.now(), tokens });
  res.json({ ok: true, jobId, files: scan.templates.length, month: scan.month, tokens, badFiles: scan.badFiles });
});

app.post('/api/jobs/:id/generate', (req, res) => {
  const job = JOBS.get(req.params.id);
  if (!job) return res.status(404).json({ error: '任务不存在或已过期，请重新上传模板' });
  const mode = req.body.mode === 'reverse' ? 'reverse' : 'forward';
  const replacements = (req.body && req.body.replacements) || {};
  let op;
  if (mode === 'reverse') {
    const data = store.load(DATA_DIR);
    const pairs = Object.entries(data.replacements)
      .filter(([, v]) => String(v || '').trim())
      .map(([k, v]) => ({ search: String(v).trim(), replace: k }))
      .sort((a, b) => b.search.length - a.search.length);
    if (pairs.length === 0) return res.status(400).json({ error: '替换表为空，反向替换没有可用条目' });
    op = { reverse: pairs };
  } else {
    const scan = scanSource(job.filesDir, 'folder');
    const all = aggregateTokensOf(scan.templates);
    const missing = Object.keys(all).filter((k) => !String(replacements[k] || '').trim());
    if (missing.length > 0) {
      return res.status(400).json({ error: '以下占位符没有替换值：' + missing.join('、') });
    }
    op = { forward: replacements };
  }
  const outDirName = String((req.body && req.body.outDirName) || '').trim() || (mode === 'reverse' ? '反向' : '成品');
  const resultName = outDirName + (job.month ? `-${job.month}` : '') + '.zip';
  const outDir = path.join(job.dir, 'out');
  fs.rmSync(outDir, { recursive: true, force: true });
  const result = generate(job.filesDir, 'folder', outDir, op);
  if (mode === 'forward' && result.leftovers.length > 0) {
    return res.status(400).json({ error: '安全网触发，生成结果仍残留占位符：' +
      result.leftovers.map((l) => `${l.rel}: ${Object.keys(l.tokens).join('、')}`).join('；') });
  }
  const zipPath = path.join(job.dir, 'result.zip');
  const outZip = new AdmZip();
  const addDir = (base, rel) => {
    for (const f of fs.readdirSync(base, { withFileTypes: true })) {
      const abs = path.join(base, f.name);
      const relPath = rel ? `${rel}/${f.name}` : f.name;
      if (f.isDirectory()) addDir(abs, relPath);
      else outZip.addFile(relPath, fs.readFileSync(abs));
    }
  };
  addDir(outDir, '');
  outZip.writeZip(zipPath);
  job.result = zipPath;
  job.resultName = resultName;
  res.json({
    ok: true,
    download: `/api/jobs/${job.id}/result`,
    filename: resultName,
    replacedSummary: result.files.map((f) => ({ rel: f.rel, replaced: f.replaced })),
    remaining: mode === 'reverse' ? result.remaining.map((l) => ({ rel: l.rel, tokens: Object.keys(l.tokens) })) : [],
  });
});

app.get('/api/jobs/:id/result', (req, res) => {
  const job = JOBS.get(req.params.id);
  if (!job || !job.result || !fs.existsSync(job.result)) {
    return res.status(404).json({ error: '生成结果不存在或已过期，请重新上传模板' });
  }
  res.download(job.result, job.resultName, () => {
    // 成品交付后立即删除该任务的全部临时文件（含上传的模板）
    try { fs.rmSync(job.dir, { recursive: true, force: true }); } catch { /* 忽略 */ }
    JOBS.delete(req.params.id);
  });
});

// 请求处理失败统一返回 JSON（如上传超限）
app.use((err, _req, res, _next) => {
  res.status(400).json({ error: '请求处理失败：' + err.message });
});

// 导出与备份下载
app.get('/api/export.xlsx', (_req, res) => {
  const out = path.join(os.tmpdir(), `center-export-${Date.now()}.xlsx`);
  const count = exportMappingsFile(out, store.load(DATA_DIR).replacements);
  res.download(out, `替换表-${count}项.xlsx`, () => fs.unlinkSync(out));
});
app.get('/api/export.csv', (_req, res) => {
  const out = path.join(os.tmpdir(), `center-export-${Date.now()}.csv`);
  const count = exportMappingsFile(out, store.load(DATA_DIR).replacements);
  res.download(out, `替换表-${count}项.csv`, () => fs.unlinkSync(out));
});
app.get('/api/backup', (_req, res) => {
  const zip = new AdmZip();
  for (const f of fs.readdirSync(DATA_DIR)) {
    if (f.startsWith('store.json')) zip.addLocalFile(path.join(DATA_DIR, f));
  }
  res.type('application/zip').attachment('替换表中心-备份.zip').send(zip.toBuffer());
});

// ---------- 静态网页 ----------
app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, () => {
  console.log(`替换表中心已启动: http://0.0.0.0:${PORT}  数据目录: ${DATA_DIR}`);
});
