# 0001 - 使用 Electron 作为应用框架

目标环境是麒麟 V10 + 飞腾 ARM 的完全离线内网机，要求免安装、依赖全部打包。Tauri 等 WebView 方案依赖系统 WebKit，在麒麟上不可靠；Java Swing 包小但 UI 粗糙、开发慢。选定 Electron：自带 Chromium，不依赖目标机任何运行时，有官方 linux-arm64 构建，docx/xlsx 占位符替换全部用纯 JS 完成（零原生模块），因此在 Windows 开发机上可直接产出 Win x64 与 Linux arm64 两个解压即用的分发包。

## Considered Options

- **Electron（选定）**：自带渲染引擎，麒麟 ARM 可靠；代价是 ~150MB 包体，内网单机场景可接受
- **Tauri / Wails**：包小，但依赖系统 WebView（WebKit2GTK），麒麟飞腾机上版本与可用性不可控，排除
- **Java Swing + jlink**：无 WebView 风险，但 UI 开发成本高，且交叉产出 ARM 运行时镜像较繁琐

## Consequences

- 开发机（Windows，可联网）负责构建，产物经 U 盘拷入内网；应用内绝不引入任何原生模块，否则交叉打包失效
- 数据持久化采用应用目录内 `data/`，保持绿色版「整目录拷贝即备份」的习惯
