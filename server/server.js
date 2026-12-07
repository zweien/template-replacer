'use strict';
// 替换表中心：内网多人共用的权威替换表服务。
// - 网页端：替换表管理（CRUD / 多 profile / 搜索 / 导入导出 / 备份下载）
// - API：供桌面版整包拉取/推送（服务端为权威表，LWW）
// 无鉴权（内网完全信任），无操作记录（ADR-0003）。

const express = require('express');
const path = require('path');
const fs = require('fs');
const os = require('os');
const AdmZip = require('adm-zip');
const store = require('../app/lib/store');
const { parseMappingFile, exportMappingsFile } = require('../app/lib/importer');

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
