#!/usr/bin/env bash
# 安装桌面快捷方式（麒麟 V10 及其他 Linux 桌面）
# 用法：把应用解压到任意目录后，在该目录执行： bash install-desktop-entry.sh
set -e
APP_DIR="$(cd "$(dirname "$0")" && pwd)"
BIN="$APP_DIR/stipend-material-generator"
ICON="$APP_DIR/build/icon.png"
[ -x "$BIN" ] || { echo "未找到可执行文件 $BIN，请确认解压完整"; exit 1; }

mkdir -p "$HOME/.local/share/applications" "$HOME/.local/share/icons"
[ -f "$ICON" ] && cp -f "$ICON" "$HOME/.local/share/icons/template-replacer.png"

cat > "$HOME/.local/share/applications/template-replacer.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=模板替换工具
GenericName=Template Replacer
Comment=完全离线的模板占位符替换工具（Word/Excel）
Exec="$BIN" %U
Icon=$HOME/.local/share/icons/template-replacer.png
Terminal=false
Categories=Office;
EOF

echo "桌面项已安装：模板替换工具"
echo "如应用菜单未立即出现，可执行：update-desktop-database ~/.local/share/applications"
