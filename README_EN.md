# Template Replacer

English | [简体中文](README.md)

**A fully offline, install-free placeholder replacement tool for Word/Excel templates.** Feed it a template pack (ZIP, folder, or a single file) containing `{{placeholders}}`, and it fills them from a portable **replacement table** that can be imported, exported, and shared. It also works in reverse — replacing full names in finished documents back to their short keys. First built for graduate research-assistant stipend paperwork; useful for any document set with well-defined replacement pairs.

> 🔒 Nothing leaves your machine: pure local processing, zero network requests. Built for air-gapped intranets (Kylin V10 + Phytium ARM64 is a first-class target).

## ✨ Features

- **Two directions** — forward: `{{placeholder}}` → value; reverse: value → key in finished documents
- **Three input types, all drag-and-droppable** — ZIP packs, extracted folders, single .docx/.xlsx files
- **Portable replacement tables** — edit in-app, import/export as .xlsx/.csv, and hand the file to a colleague or another machine
- **Flexible keys** — exact match first; plain short keys fall back to longest-prefix matching (`Key-…`)
- **On-the-fly completion** — new placeholders found in templates can be filled inline and saved into the table
- **Safety rails** — generation is blocked while any placeholder is unmatched; finished files are re-scanned to guarantee zero leftover `{{`
- **Format-safe engine** — handles placeholders split across Word runs, preserves xlsx sheet names, keeps all non-text parts byte-identical
- **Green distribution** — unzip and run; data lives in `data/store.json` next to the app (copy the folder = full backup)

## 📦 Install

Grab the archive for your platform from [Releases](../../releases) — no runtime required:

| File | Platform |
|---|---|
| `模板替换工具-x.y.z-win.zip` | Windows 10/11 x64 |
| `template-replacer-x.y.z-arm64.zip` | Kylin V10 / Phytium ARM64 (Linux) |

- Windows: run `模板替换工具.exe` after extracting
- Linux (Kylin): run `./template-replacer`, then optionally `bash install-desktop-entry.sh` to add a desktop menu entry

## 🚀 Usage

### Generate (forward)

1. **Drag a template pack into the window** or use one of the picker buttons
2. Review the placeholder list — ✓ matched (shows the value and its source) / ✗ unmatched → type the value inline and tick "save into table"; use **位置 (Locate)** to inspect every occurrence with surrounding context
3. Click **生成 (Generate)** → output lands in `成品-<year-month>/` next to the source; templates are never modified

### Reverse (value → key)

Switch to the reverse mode, pick a finished document (no placeholders), and generate — every table value found in the document is written back as its key. Absent values are skipped; longer values win to avoid substring collisions.

### Replacement table format

`.xlsx` / `.csv`, two columns (key, value — or auto-detected headers, column order agnostic):

| Placeholder | Value |
|---|---|
| `单位名称` | Some Research Center |
| `项目A-zsx` | Some Project A full title |
| `项目A` | (plain key, matched via prefix fallback) |

Match order: **exact → prefix fallback (placeholder starting with `Key-`, longest key wins)**.

## 🛠 Build from source

```bash
cd app
npm install          # if the Electron binary is missing (npm blocked postinstall): node node_modules/electron/install.js
npm test             # synthetic + import/store tests (no real templates needed)
npm run test:real -- <your template zip or folder>   # real-template regression (requires test/real-fixtures.json, see example)
npm start            # run locally
npm run icons        # regenerate build/icon.png + .ico
npm run dist:win     # Windows x64 portable zip → dist/
npm run dist:linux   # Linux arm64 portable zip (Kylin/Phytium)
```

> Zero native modules (only pure-JS `adm-zip`), so both platform packages can be cross-produced from a Windows dev machine.

## 🌐 Replacement Table Center (intranet server)

Need multiple people sharing one replacement table? `server/` ships a **Dockerized replacement-table center**: everyone maintains the authoritative table in the browser (same IDRL look), while the desktop apps sync via one-click pull/push. Fully offline — the image is delivered with `docker save/load`.

Quick start (offline intranet):

```bash
# 1. on an internet-connected build machine
cd server
docker build -t template-center:1.1.0 .
docker save -o template-center-1.1.0.tar template-center:1.1.0
# 2. copy the tar + docker-compose.yml into the intranet server
docker load -i template-center-1.1.0.tar
mkdir -p data && docker compose up -d      # data persisted in ./data, port 8787
```

Recommended: set the `ADMIN_PASS` environment variable in `docker-compose.yml` — reads stay open, **all writes require the admin password** (web editing, import, profile management, and desktop push). Desktop apps connect in the "替换表中心" card with `http://<server-ip>:8787`.

Full guide: [server/DEPLOY.md](server/DEPLOY.md) · Architecture: [docs/adr/0003](docs/adr/0003-bs-replacement-table-center.md) (server holds the authoritative table; documents stay on workstations)

## 📁 Project structure

```
├── app/
│   ├── main.js               # Electron main process: window, IPC, data dir
│   ├── preload.js            # contextBridge API (incl. webUtils drop paths)
│   ├── renderer/             # single-window UI (vanilla HTML/CSS/JS)
│   ├── lib/
│   │   ├── engine.js         # core scan/replace (run-splitting, entities, attribute safety)
│   │   ├── ooxml.js          # docx/xlsx packaging; zip/folder/file inputs; preview
│   │   ├── importer.js       # table import/export (multi-sheet, header detection)
│   │   ├── resolve.js        # key resolution rules (exact → prefix fallback)
│   │   └── store.js          # persistence (atomic writes, profiles, legacy migration)
│   ├── scripts/              # icon & demo-template generators
│   └── test/                 # dependency-free tests (node test/run-tests.js)
├── docs/
│   ├── adr/                  # architecture decision records
│   └── spec.md               # specification
└── CONTEXT.md                # domain glossary (Chinese)
```

## ❓ FAQ

**Q: Does it upload my documents anywhere?**
No. The app runs fully offline and contains no networking code.

**Q: Are Excel sheet names renamed too?**
No. The engine only touches the XML text layer; sheet names live in attributes and are intentionally preserved.

**Q: A placeholder looks fine in Word but doesn't get replaced?**
Word may split `{{xx}}` across text runs — this tool handles that. If you still hit a case, please open an issue with a minimal sample.

**Q: Drop/import did nothing?**
Check the log area. GBK-encoded ZIP entry names are rejected with a hint to use the folder input; table imports with zero parsed rows raise an explicit format error.

## 🗺 Roadmap

- [x] Screenshots & English README
- [x] Replacement preview (inspect every occurrence before generating)
- [x] Multiple named replacement-table profiles
- [x] App icon & Linux desktop entry installer
- [ ] GitHub Actions dual-platform builds with release artifacts
- [ ] Replacement history & rollback

## 🤝 Contributing

Issues and PRs welcome. Please make sure `npm test` passes before submitting, and **never** commit real fixtures, templates, or generated documents containing real data.

## 📄 License

[MIT](LICENSE)
