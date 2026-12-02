'use strict';
// 持久化：data/store.json
// 现行结构：{ profiles: { <名称>: {占位符名: 替换值} }, active: <名称> }（见 ADR-0002 后的多场景扩展）
// 兼容迁移：{ replacements }（单表）、{ unitFields / mappings / unitName }（更旧）→ 合并为「默认」profile。
// 临时文件 + 改名写入，避免断电损坏。数据目录由 main 注入
// （打包版 = exe 同级 data/，开发态 = 项目 data/）。

const fs = require('fs');
const path = require('path');

const DEFAULT_PROFILE = '默认';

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

// 从任意历史结构的 JSON 合并出一张替换表（旧→新依次覆盖）
function mergeLegacyReplacements(data) {
  const r = {};
  Object.assign(r, normalizeMap(data.unitFields));
  if (data.unitName && r['单位名称'] === undefined) {
    r['单位名称'] = String(data.unitName);
  }
  Object.assign(r, normalizeMap(data.mappings));
  Object.assign(r, normalizeMap(data.replacements));
  return r;
}

function load(dataDir) {
  let profiles = null;
  let active = null;
  try {
    const data = JSON.parse(fs.readFileSync(storeFile(dataDir), 'utf8'));
    if (data.profiles && typeof data.profiles === 'object' && Object.keys(data.profiles).length > 0) {
      profiles = {};
      for (const [k, v] of Object.entries(data.profiles)) {
        const name = String(k).trim();
        if (name) profiles[name] = normalizeMap(v);
      }
      active = typeof data.active === 'string' && profiles[data.active] ? data.active : Object.keys(profiles)[0];
    }
  } catch {
    profiles = null;
  }
  if (!profiles) {
    profiles = { [DEFAULT_PROFILE]: mergeLegacyReplacements(readRaw(dataDir)) };
    active = DEFAULT_PROFILE;
  }
  return { profiles, active, replacements: profiles[active] };
}

function readRaw(dataDir) {
  try {
    return JSON.parse(fs.readFileSync(storeFile(dataDir), 'utf8'));
  } catch {
    return {};
  }
}

function save(dataDir, { profiles, active }) {
  fs.mkdirSync(dataDir, { recursive: true });
  const target = storeFile(dataDir);
  const tmp = target + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ profiles, active }, null, 2), 'utf8');
  fs.renameSync(tmp, target);
}

// 只更新当前激活 profile 的替换表（界面编辑/导入共用）。返回 load 后的完整视图。
function saveActive(dataDir, replacements) {
  const { profiles, active } = load(dataDir);
  profiles[active] = normalizeMap(replacements);
  save(dataDir, { profiles, active });
  return load(dataDir);
}

function switchProfile(dataDir, name) {
  const { profiles } = load(dataDir);
  if (!profiles[name]) throw new Error(`替换表「${name}」不存在`);
  save(dataDir, { profiles, active: name });
  return load(dataDir);
}

function addProfile(dataDir, name) {
  const trimmed = String(name || '').trim();
  if (!trimmed) throw new Error('替换表名称不能为空');
  const { profiles, active } = load(dataDir);
  if (profiles[trimmed]) throw new Error(`替换表「${trimmed}」已存在`);
  profiles[trimmed] = {};
  save(dataDir, { profiles, active });
  return load(dataDir);
}

function renameProfile(dataDir, oldName, newName) {
  const to = String(newName || '').trim();
  if (!to) throw new Error('替换表名称不能为空');
  const { profiles, active } = load(dataDir);
  if (!profiles[oldName]) throw new Error(`替换表「${oldName}」不存在`);
  if (oldName !== to && profiles[to]) throw new Error(`替换表「${to}」已存在`);
  const entries = Object.entries(profiles).map(([k, v]) => (k === oldName ? [to, v] : [k, v]));
  const rebuilt = Object.fromEntries(entries);
  save(dataDir, { profiles: rebuilt, active: active === oldName ? to : active });
  return load(dataDir);
}

function deleteProfile(dataDir, name) {
  const { profiles, active } = load(dataDir);
  if (!profiles[name]) throw new Error(`替换表「${name}」不存在`);
  if (Object.keys(profiles).length <= 1) throw new Error('至少保留一个替换表');
  delete profiles[name];
  const nextActive = active === name ? Object.keys(profiles)[0] : active;
  save(dataDir, { profiles, active: nextActive });
  return load(dataDir);
}

// 当场补录落表：把 tokens 的补录值合并进当前激活 profile（生成流程调用）
function persistAdhoc(dataDir, tokens, valueMap) {
  const { profiles, active } = load(dataDir);
  for (const t of tokens) {
    const v = String(valueMap[t] || '').trim();
    if (t && v) profiles[active][t] = v;
  }
  save(dataDir, { profiles, active });
  return load(dataDir);
}

module.exports = { load, save, saveActive, switchProfile, addProfile, renameProfile, deleteProfile, persistAdhoc, DEFAULT_PROFILE };
