# IDRL 视觉识别接入记录

本应用（模板替换工具）按团队统一 VI（[idrl-vi](../../../idrl-vi) 仓库）接入品牌样式。本页即 DESIGN.md「同步与验收」要求的下游记录。

## 来源

- 源仓库：idrl-vi，commit `5603be691a8927c2ed020ae3b7916f2f66d051eb`（2026-12-02，sourceDirty=false）
- token 版本：**0.2.1**（tokens.json 为唯一来源，未私改任何品牌数值）
- 契约文档：DESIGN.md；接入指南：docs/design/adoption.md

## 复制范围（app/renderer/brand/）

| 文件 | 用途 |
|---|---|
| tokens-values.css | 生成 token 变量（唯一颜色来源，不手改） |
| logo/lockup-zh.svg | 页眉横向中文字标（浅色底） |
| logo/favicon-tile.svg | 应用图标源（固定底色图块，DESIGN 认可的应用图标用途） |
| fonts/InterVariable.woff2 + 两个 NotoSansCJKsc web.woff2 | 自托管字体 |
| fonts/Inter-LICENSE.txt、Noto-LICENSE.txt | 字体授权（OFL），随文件保留 |

## 本地适配（应用命名空间，不覆盖 VI）

- 本应用为原生 HTML/CSS/JS（未换 React），按接入指南「先接主题与字体」层级消费 token：style.css `@import './brand/tokens-values.css'`，控件样式全部使用语义变量（--surface/--primary/--border 等）；字体栈用 --font-sans，数字/代码 --font-mono。
- 圆角/字号/动效直接引用 tokens-values.css 提供的 --radius-*/--type-*/--motion-*；间距未引入 --space-* 变量，沿用 4px 基数的既有值（12/16/24/48，与 token 刻度一致）。
- 中文字体使用完整 web.woff2（非子集）：本应用为本地工具，无首屏体积压力。
- 主题：当前仅 light（html data-theme="light"）；tokens-values.css 的 dark 值已随文件就位，后续可零成本启用。
- 应用图标：favicon-tile.svg 经 Electron 光栅化为 256px PNG（`--rasterize-icon`，见 main.js）→ `build/icon.png`，`make-icon.js --wrap-ico` 包为 ICO。
- 日志面板底色使用 --brand-navy（深底），其上文字为浅色，符合深浅底规则。

## 验证状态

- 已验证：浅色主题、页面无溢出、应用构建与业务测试（npm test）、截图（docs/screenshots/）。
- 未验证/剩余项：dark 主题切换、320–1440px 全断点人工走查、屏幕阅读器（无 AppShell 场景，风险低）。
