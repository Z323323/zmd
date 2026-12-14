#!/bin/sh
# zmd installer (Linux, per-user, no root).
#
#   ./install.sh               icon + app-grid entry + `zmd` command in ~/.local/bin
#   ./install.sh --completion  also add Tab completion (.md files only) to ~/.zshrc and/or ~/.bashrc
#   ./install.sh --default     also make zmd the default app for Markdown files
#   ./install.sh --all         all of the above
#
# Safe to run again: every step is idempotent.
set -e

ZMD="$(cd "$(dirname "$0")" && pwd -P)"
COMPLETION=0
DEFAULT=0
for arg in "$@"; do
  case "$arg" in
    --completion) COMPLETION=1 ;;
    --default) DEFAULT=1 ;;
    --all) COMPLETION=1; DEFAULT=1 ;;
    -h|--help) sed -n '2,9p' "$0"; exit 0 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

if [ "$(uname -s)" != "Linux" ]; then
  echo "zmd runs on Linux only (it needs WebKitGTK, which is not available on macOS)." >&2
  exit 1
fi

# 1. Dependencies
if ! /usr/bin/python3 -c "import gi; gi.require_version('Gtk','4.0'); gi.require_version('Adw','1'); gi.require_version('WebKit','6.0'); from gi.repository import Gtk, Adw, WebKit" 2>/dev/null; then
  cat >&2 <<'MSG'
Missing dependencies: Python GObject + GTK 4 + libadwaita + WebKitGTK 6.0. Install them, then run this again:
  Fedora:         sudo dnf install python3-gobject gtk4 libadwaita webkitgtk6.0
  Debian/Ubuntu:  sudo apt install python3-gi gir1.2-gtk-4.0 gir1.2-adw-1 gir1.2-webkit-6.0
  Arch:           sudo pacman -S python-gobject gtk4 libadwaita webkitgtk-6.0
(Fedora Silverblue/Kinoite already ship all of them.)
MSG
  exit 1
fi

# 2. Icon, app-grid entry, command
APPS="$HOME/.local/share/applications"
ICONS="$HOME/.local/share/icons/hicolor/scalable/apps"
BIN="$HOME/.local/bin"
mkdir -p "$APPS" "$ICONS" "$BIN"
chmod +x "$ZMD/zmd" "$ZMD/zmd.py"
# a link, not a copy: the icon follows the repository after git pull
rm -f "$ICONS/zmd.svg"
ln -s "$ZMD/data/zmd.svg" "$ICONS/zmd.svg"
sed "s|@ZMD@|$ZMD|g" "$ZMD/data/dev.zmd.Zmd.desktop" > "$APPS/dev.zmd.Zmd.desktop"
ln -sf "$ZMD/zmd" "$BIN/zmd"
touch "$HOME/.local/share/icons/hicolor"   # tell the desktop the icons changed
gtk-update-icon-cache -q -t -f "$HOME/.local/share/icons/hicolor" 2>/dev/null || true
update-desktop-database -q "$APPS" 2>/dev/null || true
echo "✓ zmd installed: app-grid entry \"zmd\" and command $BIN/zmd"
case ":$PATH:" in
  *":$BIN:"*) ;;
  *) echo "! $BIN is not in your PATH: add  export PATH=\"\$HOME/.local/bin:\$PATH\"  to your shell rc file." ;;
esac

# 3. Tab completion (optional)
if [ "$COMPLETION" = 1 ]; then
  if [ -f "$HOME/.zshrc" ] || [ "$(basename "${SHELL:-}")" = zsh ]; then
    if ! grep -qs "compdef.*zmd" "$HOME/.zshrc"; then
      printf '\n# zmd: Tab completes only Markdown files\n(( $+functions[compdef] )) && compdef %s zmd\n' \
        "'_files -g \"*.(md|markdown)(-.)\"'" >> "$HOME/.zshrc"
    fi
    echo "✓ zsh completion in ~/.zshrc (open a new terminal)"
  fi
  if [ -f "$HOME/.bashrc" ] || [ "$(basename "${SHELL:-}")" = bash ]; then
    if ! grep -qs "complete .* zmd" "$HOME/.bashrc"; then
      printf '\n# zmd: Tab completes only Markdown files\ncomplete -o plusdirs -f -X %s zmd\n' \
        "'!*.@(md|markdown)'" >> "$HOME/.bashrc"
    fi
    echo "✓ bash completion in ~/.bashrc (open a new terminal)"
  fi
fi

# 4. Default app for .md (optional)
if [ "$DEFAULT" = 1 ]; then
  xdg-mime default dev.zmd.Zmd.desktop text/markdown
  xdg-mime default dev.zmd.Zmd.desktop text/x-markdown
  echo "✓ zmd is now the default app for Markdown files"
fi
