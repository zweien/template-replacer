# 替换表中心 · 对外 API 参考

替换表中心对内网其他应用提供 REST 只读接口，用于获取替换信息。所有响应为 UTF-8 JSON；读操作无需鉴权；写操作需管理员口令（请求头 `x-admin-pass`，仅在部署时设置了 `ADMIN_PASS` 时启用）。

- 基地址：`http://<中心服务器IP>:8787`
- 跨源：`/api/*` 已开放 CORS（`*`），浏览器类应用可直接调用
- ⚠️ 本服务设计为**内网使用**，请勿将 8787 端口暴露到不受信任的网络

## 获取替换信息

### `GET /api/table` — 扁平键值表（推荐）

返回激活 profile 的 `{"占位符名": "替换值", ...}`。可选 `?profile=名称` 指定其他替换表；未知名称返回 404。

```bash
curl http://<中心>/api/table
# {"单位名称":"某某研究中心","项目A-zsx":"某某项目A技术研究课题",...}

curl "http://<中心>/api/table?profile=其他场景"
```

```js
// JavaScript
const table = await fetch('http://<中心>/api/table').then(r => r.json());
const value = table['单位名称'];
```

```python
# Python
import requests
table = requests.get('http://<中心>/api/table', timeout=5).json()
value = table.get('项目A-zsx')
```

### `GET /api/profiles` — 替换表清单

```json
{ "profiles": ["默认", "其他场景"], "active": "默认" }
```

### `GET /api/store` — 完整内部结构

`{ profiles: {名称: {键:值}}, active, replacements: <激活视图> }`，适合需要一次性拿到全部结构的场景。

### 导出文件

- `GET /api/export.xlsx` / `GET /api/export.csv` — 激活表的文件下载（`Content-Disposition` 附件）
- `GET /api/backup` — 全量数据 zip（store.json + 滚动备份）

## 管理接口（需要口令时）

| 方法 | 路径 | 说明 |
|---|---|---|
| PUT | `/api/replacements` | 覆盖激活表，body `{"replacements": {键:值}}` |
| POST | `/api/profiles/add` / `switch` / `rename` / `delete` | profile 管理，body 见名知义（rename/delete 用 `oldName`/`newName`） |
| PUT | `/api/import?filename=t.xlsx` | 上传 xlsx/csv 原始字节，解析合并进激活表 |
| POST | `/api/sync/full` | 桌面版整包推送 `{profiles, active}`（覆盖全部） |
| GET | `/api/admin/check` | 校验口令（带 `x-admin-pass` 头） |

写接口在部署设置了 `ADMIN_PASS` 时要求请求头 `x-admin-pass: <口令>`；未设置时无需头（无鉴权模式）。

```bash
curl -X PUT http://<中心>/api/replacements \
  -H "Content-Type: application/json" \
  -H "x-admin-pass: 你的口令" \
  -d '{"replacements":{"单位名称":"某某研究中心"}}'
```

## 其他

- `GET /api/version` → `{ version, adminRequired }`（`adminRequired=true` 表示当前部署启用了口令）
- 缓存：`/api/table` 响应带 `Cache-Control: no-cache`，请勿在客户端长期缓存；需要新鲜数据时实时获取

## 变更记录

- **1.2.0**：新增对外集成端点 `/api/table`、`/api/profiles`；`/api/*` 开放 CORS
- 1.1.0：管理员口令（`ADMIN_PASS` + `x-admin-pass`）
- 1.0.0：首发（网页管理 + 桌面版同步 API）
