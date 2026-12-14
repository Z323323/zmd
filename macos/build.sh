#!/bin/sh
# Costruisce zmd.app per macOS 12 o successivo (universale: Apple Silicon + Intel).
# Serve un Mac con gli Xcode Command Line Tools (xcode-select --install).
#
#   macos/build.sh             → build/zmd.app
#   macos/build.sh --install   → anche copia in ~/Applications e crea il comando `zmd`
set -e
cd "$(dirname "$0")/.."

[ "$(uname -s)" = Darwin ] || { echo "macos/build.sh gira solo su macOS." >&2; exit 1; }
command -v swiftc >/dev/null || { echo "Manca swiftc: esegui  xcode-select --install" >&2; exit 1; }
if [ ! -f web/editor.js ] || [ ! -f web/vendor/hljs-all.js ]; then
  echo "Manca l'editor web: esegui  npm ci && npm run build" >&2
  exit 1
fi

APP=build/zmd.app
rm -rf build
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/web" "$APP/Contents/Resources/it.lproj"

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
# firma "ad hoc": obbligatoria per eseguire codice su Apple Silicon
codesign --force --sign - "$APP"
echo "Creato $APP"

if [ "$1" = "--install" ]; then
  mkdir -p "$HOME/Applications" "$HOME/.local/bin"
  rm -rf "$HOME/Applications/zmd.app"
  cp -R "$APP" "$HOME/Applications/"
  cat > "$HOME/.local/bin/zmd" <<'SH'
#!/bin/sh
# zmd file.md [altri.md …] — apre i file in zmd (li crea al primo salvataggio)
for f in "$@"; do
  case "$f" in *.md|*.markdown) [ -e "$f" ] || : > "$f" ;; esac
done
exec open -a "$HOME/Applications/zmd.app" "$@"
SH
  chmod +x "$HOME/.local/bin/zmd"
  echo "Installato in ~/Applications/zmd.app; comando: ~/.local/bin/zmd"
  case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) echo "Aggiungi ~/.local/bin al PATH per usare il comando zmd." ;; esac
fi
