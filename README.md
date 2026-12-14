<p align="center">
  <img src="data/zmd.svg" width="112" alt="zmd icon">
</p>

<h1 align="center">zmd</h1>

<p align="center">A minimal Markdown editor for Linux that renders while you type, styled after Claude's built-in Markdown editor.</p>

<p align="center">
  <img src="docs/screenshot-light.png" width="49%" alt="zmd, light theme">
  <img src="docs/screenshot-dark.png" width="49%" alt="zmd, dark theme">
</p>

> **zmd was oneshotted by [Claude Code](https://claude.com/claude-code).** The editor, the icon, the installer and these docs were written by Claude Code in a single session, from one request.

## What it is

zmd opens a `.md` file and shows it already formatted. You edit the formatted text directly: there is no split preview. Typing `# `, `- `, `[ ] `, `> ` or ```` ``` ```` turns the line into a heading, list, task, quote or code block, and the file is saved back as plain Markdown.

- Opens and saves only Markdown files (`.md`, `.markdown`).
- New, open, save, save as, unsaved-changes prompt, recent files, print, find (Ctrl+F), zoom.
- Raw Markdown view with Ctrl+U, formatting toolbar on selection, Ctrl+click opens links.
- Light/dark theme (follows the system), sans or serif font.
- Reloads the file when another program changes it on disk.
- Built with GTK 4 + libadwaita (window) and WebKitGTK + TipTap/ProseMirror (editor). No Electron.

The interface is in Italian.

## Requirements

Linux with Python GObject, GTK 4, libadwaita ≥ 1.5 and WebKitGTK 6.0. Fedora Silverblue/Kinoite and Fedora Workstation 40+ already ship them. On other distributions:

```bash
sudo dnf install python3-gobject gtk4 libadwaita webkitgtk6.0                # Fedora
sudo apt install python3-gi gir1.2-gtk-4.0 gir1.2-adw-1 gir1.2-webkit-6.0    # Debian 13+, Ubuntu 24.04+
sudo pacman -S python-gobject gtk4 libadwaita webkitgtk-6.0                   # Arch
```

**macOS is not supported.** zmd needs WebKitGTK, which is not available on macOS (Homebrew does not ship it).

## Install

```bash
git clone https://github.com/Z323323/zmd.git ~/zmd
~/zmd/install.sh
```

This adds **zmd** to the app grid (GNOME, KDE and any desktop that reads `~/.local/share/applications`), installs the icon, and puts a `zmd` command in `~/.local/bin`. It needs no root and no build step: the compiled editor is in the repository.

Optional extras:

```bash
~/zmd/install.sh --completion   # Tab completion for zsh/bash that suggests only .md files and folders
~/zmd/install.sh --default      # make zmd the default app for Markdown files
~/zmd/install.sh --all          # both
```

`install.sh` can be run again at any time. `~/zmd/uninstall.sh` removes everything it added, completion lines included.

## Run

```bash
zmd notes.md              # open a file (it is created on first save if it does not exist)
zmd *.md                  # one window per file
```

Without installing anything:

```bash
python3 ~/zmd/zmd.py notes.md
```

Files can also be opened from the file manager (Open With → zmd) or dragged onto the window.

### Tab completion by hand

If you prefer not to let `install.sh` touch your shell config, add one line yourself and open a new terminal.

zsh, in `~/.zshrc`:

```zsh
compdef '_files -g "*.(md|markdown)(-.)"' zmd
```

bash, in `~/.bashrc` (needs bash-completion, which most distributions enable by default):

```bash
complete -o plusdirs -f -X '!*.@(md|markdown)' zmd
```

## Shortcuts

| Keys | Action |
| --- | --- |
| Ctrl+N / Ctrl+O | New / open |
| Ctrl+S / Ctrl+Shift+S | Save / save as |
| Ctrl+F | Find |
| Ctrl+U | Toggle raw Markdown |
| Ctrl+B, Ctrl+I, Ctrl+E, Ctrl+K | Bold, italic, inline code, link |
| Ctrl+Alt+1…3 | Heading 1–3 |
| Ctrl+P | Print |
| Ctrl+? | All shortcuts |

Settings are stored in `~/.config/zmd/settings.json`.

## Development

```bash
npm ci            # once
npm run build     # src/ → web/ (bundles the editor with esbuild)
ZMD_DEBUG=1 python3 zmd.py docs/example.md   # enables "Inspect element" in the editor
```

| Path | Contents |
| --- | --- |
| `zmd.py` | GTK window, menus, file handling |
| `src/editor.js`, `src/editor.css` | Editor (TipTap) and its styling |
| `web/` | Built editor loaded by the window, committed so no build is needed to run |
| `data/` | Icon and desktop entry template |
| `install.sh`, `uninstall.sh` | Per-user install and removal |

Agents working on this repository: see [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE)
