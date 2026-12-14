#!/bin/sh
# Builds zmd.app for macOS 12 or later (universal: Apple Silicon + Intel).
# Needs a Mac with the Xcode Command Line Tools (xcode-select --install).
#
#   macos/build.sh             → build/zmd.app
#   macos/build.sh --install   → also copies it to ~/Applications and adds a `zmd` command
set -e
cd "$(dirname "$0")/.."

[ "$(uname -s)" = Darwin ] || { echo "macos/build.sh runs only on macOS." >&2; exit 1; }
command -v swiftc >/dev/null || { echo "swiftc not found: run  xcode-select --install" >&2; exit 1; }
if [ ! -f web/editor.js ] || [ ! -f web/vendor/hljs-all.js ]; then
  echo "The web editor is missing: run  npm ci && npm run build" >&2
  exit 1
fi

APP=build/zmd.app
rm -rf build
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/web" "$APP/Contents/Resources/en.lproj"

for arch in arm64 x86_64; do
  swiftc -O -module-name Zmd -target "$arch-apple-macos12.0" \
    -framework AppKit -framework WebKit \
    -o "build/zmd-$arch" macos/main.swift
done
lipo -create -output "$APP/Contents/MacOS/zmd" build/zmd-arm64 build/zmd-x86_64
rm build/zmd-arm64 build/zmd-x86_64

cp macos/Info.plist "$APP/Contents/"
cp macos/zmd.icns "$APP/Contents/Resources/"
cp -R web/index.html web/editor.js web/editor.css web/vendor "$APP/Contents/Resources/web/"
# ad hoc signature: required to run code on Apple Silicon
codesign --force --sign - "$APP"
echo "Built $APP"

if [ "$1" = "--install" ]; then
  mkdir -p "$HOME/Applications" "$HOME/.local/bin"
  rm -rf "$HOME/Applications/zmd.app"
  cp -R "$APP" "$HOME/Applications/"
  cat > "$HOME/.local/bin/zmd" <<'SH'
#!/bin/sh
# zmd file.md [more.md …]: opens the files in zmd (a missing .md file is created empty)
for f in "$@"; do
  case "$f" in *.md|*.markdown) [ -e "$f" ] || : > "$f" ;; esac
done
exec open -a "$HOME/Applications/zmd.app" "$@"
SH
  chmod +x "$HOME/.local/bin/zmd"
  echo "Installed ~/Applications/zmd.app and the command ~/.local/bin/zmd"
  case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) echo "Add ~/.local/bin to your PATH to use the zmd command." ;; esac
fi
