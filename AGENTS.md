# AGENTS.md

Instructions for AI coding agents (Claude Code, Codex, Cursor, …) that install, run or change zmd.

## What zmd is

A Linux desktop Markdown editor that renders while you type. `zmd.py` is a Python GTK 4 + libadwaita app; the editor itself is TipTap/ProseMirror running in a WebKitGTK 6.0 WebView, loaded from `web/index.html`. It opens and saves only `.md` / `.markdown` files. Linux only: macOS has no WebKitGTK.

## Install for the user (non-interactive)

Run these in order and stop at the first failure.

1. Check the platform: `uname -s` must print `Linux`. On macOS, tell the user zmd is not supported and stop.
2. Check the dependencies:
   ```bash
   /usr/bin/python3 -c "import gi; gi.require_version('Gtk','4.0'); gi.require_version('Adw','1'); gi.require_version('WebKit','6.0'); from gi.repository import Gtk, Adw, WebKit; print('ok')"
   ```
   If it fails, the user must install them with the command for their distribution in README.md → Requirements. That needs `sudo`: ask the user first. On image-based systems (Fedora Silverblue/Kinoite) the packages are already there; do not layer anything.
3. Clone and install:
   ```bash
   git clone https://github.com/Z323323/zmd.git ~/zmd   # skip if already cloned
   ~/zmd/install.sh
   ```
   This writes only to `~/.local/share/applications`, `~/.local/share/icons` and `~/.local/bin`. No root, no build.
4. Optional, and only if the user asked for it, because these change the user's own configuration:
   - `~/zmd/install.sh --completion`: appends one Tab-completion line to `~/.zshrc` and/or `~/.bashrc`. It does nothing if the line is already there.
   - `~/zmd/install.sh --default`: makes zmd the default app for `text/markdown` (via `xdg-mime`).
5. Verify:
   ```bash
   command -v zmd                                   # ~/.local/bin/zmd
   desktop-file-validate ~/.local/share/applications/dev.zmd.Zmd.desktop
   timeout 5 /usr/bin/python3 ~/zmd/zmd.py; test $? -eq 124 && echo "starts fine"
   ```
   If `~/.local/bin` is not on `PATH`, `install.sh` prints the line to add. Tell the user rather than editing their rc file unasked.

Uninstall: `~/zmd/uninstall.sh`. It also removes the completion lines added by `--completion`.

## Run

- `zmd file.md [more.md …]`: detached from the terminal. A second call reuses the running instance (D-Bus app id `dev.zmd.Zmd`) and opens new windows.
- `python3 zmd.py file.md`: in the foreground, for debugging. `ZMD_DEBUG=1` enables the WebKit inspector.

## Change the code

- `web/editor.js` and `web/editor.css` are **build output**: never edit them by hand. Edit `src/editor.js` / `src/editor.css`, then run `npm ci` (once) and `npm run build`, and commit `src/` and `web/` together.
- `web/index.html` is hand-written (the HTML shell and the selection toolbar).
- Python ↔ JS bridge: JS posts JSON to `window.webkit.messageHandlers.zmd` (`ready`, `dirty`, `open-link`). Python calls `window.zmd.setMarkdown / getMarkdown / markSaved / setTheme / setFont / setSource / focus`. Keep both sides in step.
- Keyboard shortcuts registered by GTK win over the editor's own (Ctrl+U, Ctrl+Shift+S, Ctrl+P…). Check `ZmdApp.do_startup` before adding one in TipTap.
- Must keep working with libadwaita 1.5 and GTK 4.12 (Ubuntu 24.04). Newer APIs need a `hasattr` fallback, like `Adw.ShortcutsDialog`.
- The UI strings are in Italian. Keep new ones in Italian unless the user asks otherwise.

## Check before committing

```bash
python3 -m py_compile zmd.py && rm -rf __pycache__
npm run build                  # if src/ changed
sh -n install.sh uninstall.sh
```

Then open `docs/example.md` with `python3 zmd.py docs/example.md`. Edit, save (Ctrl+S) and confirm the file on disk is still clean Markdown.
