#!/bin/sh
# Removes the app-grid entry, icon, `zmd` command and the Tab-completion lines added by install.sh.
# The project folder and the settings in ~/.config/zmd are left untouched.
rm -f "$HOME/.local/share/applications/dev.zmd.Zmd.desktop" \
      "$HOME/.local/share/icons/hicolor/scalable/apps/zmd.svg" \
      "$HOME/.local/bin/zmd"
for rc in "$HOME/.zshrc" "$HOME/.bashrc"; do
  [ -f "$rc" ] && sed -i -e '/^# zmd: Tab completes only Markdown files$/d' \
                         -e '/compdef .* zmd$/d' -e '/^complete .* zmd$/d' "$rc"
done
update-desktop-database -q "$HOME/.local/share/applications" 2>/dev/null || true
echo "zmd uninstalled."
