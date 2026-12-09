# Template Replacer 模板替换工具

[English](README_EN.md) | 简体中文

[![Platform](https://img.shields.io/badge/platform-Windows%2010%20%7C%20Kylin%20V10%20ARM64-blue)](#-安装)
[![Electron](https://img.shields.io/badge/Electron-45-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![Tests](https://img.shields.io/badge/tests-80%2B%20passing-brightgreen)](#-从源码构建)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-ff69b4.svg)](#-贡献)

**完全离线、免安装的通用模板占位符替换工具。** 读入带 `{{占位符}}` 的 Word/Excel 模板包（ZIP、文件夹或单个文件），按一张可导入/导出、可传递复用的**替换表**生成成品——也能反向把文档里的全称批量换回简称。首个落地场景是研究生助研津贴发放材料，适用于任何「有明确对应替换关系」的一类文档。

> 🔒 数据不出机器：纯本地运行，无任何网络请求，适配内网/涉密环境（麒麟 V10 + 飞腾 ARM64 实测目标平台）。

---

## ✨ 功能特性

- **双向替换**
  - 正向：`{{占位符}}` → 替换值（支持 `{{单位名称}}`、`{{项目A-zsx}}` 等任意占位符）
  - 反向：替换值 → 键——拿到别人写好全称的成品文档，一键换回简称
- **三种输入方式**：ZIP 压缩包 / 已解压文件夹 / 单个 docx、xlsx，**全部支持拖入窗口**
- **替换表即资产**：应用内编辑，支持 xlsx / CSV 导入导出——表格文件可直接发给同事或另一台内网机器导入使用
- **灵活的键匹配**：整串精确匹配优先；键为纯简称时按「键-」前缀兜底（最长键优先），两种表格都能用
- **当场补录**：扫描发现的新占位符当场输入值，勾选后自动存入替换表，新项目/新字段零配置接入
- **安全网**：存在未匹配占位符时阻止生成，成品复扫确保零残留 `{{`
- **格式安全**：docx 里被 Word 拆散到多个 run 的占位符/全称均可识别替换；xlsx 的 sheet 名保持上游原样；非文本部件逐字节保留
- **离线绿色版**：解压即用，数据存应用旁 `data/store.json`，整个文件夹拷走即完整备份

## 📦 安装

从 [Releases](../../releases) 下载对应平台的压缩包，解压即用，**无需安装任何运行时**：

| 文件 | 平台 |
|---|---|
| `模板替换工具-x.y.z-win.zip` | Windows 10/11 x64 |
| `template-replacer-x.y.z-arm64.zip` | 麒麟 V10 / 飞腾 ARM64（Linux） |

- Windows：解压后运行 `模板替换工具.exe`
- 麒麟：解压后执行 `./template-replacer`（如遇 sandbox 报错，改用 `--no-sandbox` 参数；`bash install-desktop-entry.sh` 可加入应用菜单）

## 📸 界面预览

**主界面**：替换表编辑、多表切换、导入导出

![主界面](docs/screenshots/main.png)

**占位符清单与替换位置预览**（生成前逐处核对上下文）

![替换位置预览](docs/screenshots/preview.png)

## 🚀 使用

### 三步生成（正向）

1. 把模板包 **拖入窗口**，或用「选择 ZIP… / 选择文件夹… / 选择单个文件…」选入
2. 核对占位符清单：✓ 已匹配（显示将替换成的值及来源）/ ✗ 未匹配 → 当场输入值，勾选「存入替换表」
3. 点「**生成**」→ 成品写入模板旁 `成品-<年份月>/`，同名覆盖可重复生成，**模板原件永不改动**

### 反向替换（值 → 键）

切到「反向：值 → 键」模式，选入**没有占位符的成品文档**，点生成即可把文档中出现的替换表「值」写回「键」。未出现的值自动跳过，长值优先避免误伤。

### 替换表格式

支持 `.xlsx` / `.csv` 两列表格（首列键、次列值；或首行表头含「简称/全称」自动识别，列序无关）：

| 占位符名 | 替换值 |
|---|---|
| `单位名称` | 某某研究中心 |
| `项目A-zsx` | 某某项目A技术研究（全称一） |
| `项目A` | 某某项目A技术研究（纯简称，按前缀兜底匹配） |

匹配顺序：**整串精确 → 前缀兜底（占位符名以「键-」开头，取最长键）**。

## 🌐 替换表中心（内网多人共享）

内网多人共用同一份替换表？部署**替换表中心**（Web 服务）：所有人在浏览器里维护同一份权威表，桌面版一键拉取/推送同步。完全离线运行，镜像经 `docker save/load` 离线交付。

| 组件 | 位置 | 用途 |
|---|---|---|
| 替换表中心网页 | 浏览器（任何人） | 维护权威替换表；**上传模板在线生成成品** |
| 桌面版 `app/` | 各人本机（Win x64 / 麒麟 ARM64） | 本机文件替换（正反向），文件不上服务器 |
| 同步与集成 API | 中心服务端 | 桌面版拉取/推送；其他应用读取替换信息 |

### 三步部署（离线内网）

**第 1 步 · 外网构建机上打镜像**（需要联网拉基础镜像与依赖）：

```bash
cd server
docker build -t template-center:1.1.0 .
docker save -o template-center-1.1.0.tar template-center:1.1.0
```

**第 2 步 · 拷入内网服务器并启动**（把 tar 与 `docker-compose.yml` 拷到同一目录）：

```bash
docker load -i template-center-1.1.0.tar
mkdir -p data
docker compose up -d          # 数据持久化在 ./data，端口 8787
```

**第 3 步 · 启用管理口令（推荐）**：编辑 `docker-compose.yml` 加两行，防止他人误改：

```yaml
    environment:
      - ADMIN_PASS=你的管理口令
```

改完 `docker compose up -d` 生效：查看/搜索/导出任何人可用；**修改替换表需输入口令**（网页输一次记住；桌面版填在「管理口令」框）。

> 详细说明（数据备份/恢复、版本升级、常见问题）：[server/DEPLOY.md](server/DEPLOY.md)

### 桌面版接入中心

桌面版「替换表中心」卡片填入 `http://<服务器IP>:8787` → 测试连接 → **从服务器拉取**（拿权威表去生成文件）/ **推送到服务器**（把本地表分享给全团队），操作前均有确认，最后写入胜。

### 其他应用获取替换信息（对外 API）

其他应用/脚本可直接读取替换信息（读开放，已启用 CORS）：

```bash
curl http://<服务器IP>:8787/api/table          # {"占位符名":"替换值",...}
curl "http://<服务器IP>:8787/api/table?profile=其他场景"
curl http://<服务器IP>:8787/api/profiles        # {"profiles":[...],"active":"默认"}
```

完整接口参考（含 JavaScript / Python 示例与管理接口）：[server/API.md](server/API.md)

> 模板含敏感名单时的替代方案：仍以桌面版本机生成为主，网页仅用于同步替换表。

## 📋 更新日志

见 [CHANGELOG.md](CHANGELOG.md)；桌面版应用内「更新日志」面板同步展示。

## 🛠 从源码构建

```bash
cd app
npm install          # 若 electron 二进制缺失（npm 拦截 postinstall）：node node_modules/electron/install.js
npm test             # 合成用例 + 导入/导出/存储测试（无需真实模板）
npm run test:real -- <你的模板zip或文件夹>   # 真实模板回归（需先配置 test/real-fixtures.json，见 example）
npm start            # 本机运行
npm run dist:win     # 产出 Windows x64 免安装包 → dist/*.zip
npm run dist:linux   # 产出 Linux arm64 免安装包（麒麟/飞腾）
```

> 零原生模块依赖（仅纯 JS 的 `adm-zip`），因此在 Windows 开发机上可直接交叉产出两个平台的分发包。

## 📁 项目结构

```
├── app/                      # 桌面版（Electron）
│   ├── main.js               # Electron 主进程：窗口、IPC、数据目录
│   ├── preload.js            # contextBridge API（含 webUtils 拖入路径）
│   ├── renderer/             # 单窗口 UI（原生 HTML/CSS/JS，无框架）
│   ├── lib/
│   │   ├── engine.js         # 核心：占位符/字面量扫描替换（跨 run、实体、属性保护）
│   │   ├── ooxml.js          # docx/xlsx 包处理、zip/文件夹/单文件输入
│   │   ├── importer.js       # 替换表 xlsx/CSV 导入导出（多 sheet、表头识别）
│   │   ├── resolve.js        # 键解析规则（精确→前缀兜底）
│   │   ├── sync.js           # 与替换表中心的拉取/推送
│   │   ├── settings.js       # 中心地址与管理口令持久化
│   │   └── store.js          # 持久化（原子写、旧格式迁移、多 profile）
│   ├── scripts/              # 图标与演示模板生成器
│   ├── linux/                # Linux 桌面项安装脚本
│   └── test/                 # 零依赖测试（npm test 即可跑）
├── server/                   # 替换表中心（内网 Docker 服务，见上方部署章节）
│   ├── server.js             # Express：网页静态托管 + REST API
│   ├── public/               # 网页端（IDRL VI，与桌面版交互一致）
│   ├── Dockerfile / docker-compose.yml
│   └── DEPLOY.md             # 完整部署文档
├── docs/
│   ├── adr/                  # 架构决策记录
│   ├── vi-adoption.md        # IDRL VI 接入记录
│   └── spec.md               # 需求规格
├── CHANGELOG.md              # 更新日志
├── CONTEXT.md                # 领域术语表
└── 使用说明.md                # 面向使用者的操作手册
```

## ❓ FAQ

**Q: 会不会把我的文档上传到哪里？**
不会。应用完全离线运行，不包含任何网络请求代码；所有处理都在本地完成。

**Q: 替换后 Excel 的 sheet 名也变了？**
不会。引擎只处理 XML 文本层，sheet 名位于属性中，天然保持上游原样（有意设计，见 ADR/规格说明）。

**Q: 占位符在 Word 里显示正常但替换不掉？**
Word 可能把 `{{xx}}` 拆到多个文本片段（run），本工具已自动处理；若仍遇到，请提 issue 附上最小复现样例。

**Q: 拖入/导入了没有反应？**
查看日志区错误提示。ZIP 内文件名乱码（GBK 编码）时请解压后改用「选择文件夹」；替换表导入 0 行时会明确提示格式要求。

**Q: 替换表中心部署后，同事怎么访问？**
同一内网浏览器访问 `http://<服务器IP>:8787`；桌面版在「替换表中心」卡片填同一地址。访问不通时优先检查服务器防火墙是否放行 8787 端口。

## 🗺 Roadmap

- [x] 界面截图与英文 README
- [x] 替换预览（生成前高亮替换位置）
- [x] 多替换表 profile 切换（不同文档场景）
- [x] 应用图标与 .desktop 桌面项
- [ ] GitHub Actions 双平台自动构建与 Release 附件
- [ ] 替换历史记录与回滚

## 🤝 贡献

Issue 与 PR 均欢迎。提交前请确保 `npm test` 通过；涉及真实模板的回归测试请**不要**把含真实数据的 fixtures、模板、成品提交入库。

## 🎨 视觉识别

界面采用团队 IDRL（智能设计与鲁棒学习）统一视觉识别：品牌色、字体（Inter + Noto Sans CJK SC）、圆角与间距对齐官方 token（v0.2.1），页眉字标与应用图块来自 `assets/brand/logo/`。接入记录（来源 commit、复制范围、本地适配）见 [docs/vi-adoption.md](docs/vi-adoption.md)。

## 📄 许可

[MIT](LICENSE)
