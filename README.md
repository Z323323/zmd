<p align="center">
  <img src="data/zmd.svg" width="112" alt="zmd icon">
</p>

<h1 align="center">zmd</h1>

<p align="center">A minimal Markdown editor for Linux and macOS that renders while you type, styled after Claude's built-in Markdown editor.</p>

<p align="center">
  <img src="docs/screenshot-light.png" width="49%" alt="zmd, light theme">
  <img src="docs/screenshot-dark.png" width="49%" alt="zmd, dark theme">
</p>

<p align="center"><b>Version 1.1.1</b> · Linux and macOS · <a href="CHANGELOG.md">What's new</a></p>

## What it is

zmd opens a `.md` file and shows it already formatted, the way GitHub renders it. You edit the formatted text directly: there is no split preview, and the file is saved back as the same plain Markdown.

What renders while you type (GitHub Flavored Markdown):

- Headings, bold, italic, strikethrough, inline code, links, images, quotes, horizontal rules.
- Lists, numbered lists and task lists, nested as deep as you like: press Tab (Shift+Tab to go back), or start a new item with `- ` / `1. ` (spaces before it are optional). Right after a list, a line starting with two or more spaces and `- ` / `1. ` becomes a sub-list of the last item, as on GitHub. Numbers and round bullets at every level.
- Code blocks: write ```` ```python ```` (or ```` ```text ````, or just ```` ``` ````) and press Enter; ```` ``` ```` + Enter on the last line closes the block. Syntax highlighting for about 190 languages, as on GitHub (the less common ones load only when a document uses them).
- Tables: a header row `| a | b |`, Enter, `|---|---|`, Enter. A `| x | y |` row typed right under a table adds a row.
- Math (KaTeX): `$x^2$`, `` $`x^2`$ ``, `$$ … $$` and ```` ```math ```` blocks. Click a formula to edit its source.
- Mermaid diagrams (```` ```mermaid ````), alerts (`> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`), footnotes (`[^1]`), emoji shortcodes (`:rocket:`), HTML entities (`&copy;`), and the HTML GitHub allows (`<kbd>`, `<sub>`, `<sup>`, `<details>`, `<img>`, `<p align="center">`…).
- Escapes: `\#`, `\*`, `\|`… show the bare symbol and trigger nothing; `\\` is a backslash. The syntax reappears when the cursor is next to it.

- Opens and saves only Markdown files (`.md`, `.markdown`).
- New, open, save, save as, unsaved-changes prompt, recent files, print, find (Ctrl+F), zoom.
- Raw Markdown view with Ctrl+U, formatting toolbar on selection, Ctrl+click opens links.
- Light/dark theme (follows the system), sans or serif font.
- Fast: typing costs about 0.3 ms per key on a normal document; all editing runs in the web engine, not in Python.
- Reloads the file when another program changes it on disk.
- Built with GTK 4 + libadwaita on Linux and AppKit on macOS (window), and the system WebKit + TipTap/ProseMirror (editor). No Electron.

The interface is in Italian.

### Keyboards and input methods

Markdown is recognised from the text that reaches the document, not from which keys were pressed, so it works with any keyboard layout. zmd is tested with the Italian layout and handles the cases that trip up other editors on Linux: characters typed with AltGr, dead keys (French `^`, German accents, US‑International) and input methods such as IBus. US, UK, French, German, Spanish and other Western layouts work the same way.

## Requirements

Linux with Python GObject, GTK 4, libadwaita ≥ 1.5 and WebKitGTK 6.0. Fedora Silverblue/Kinoite and Fedora Workstation 40+ already ship them. On other distributions:

```bash
sudo dnf install python3-gobject gtk4 libadwaita webkitgtk6.0                # Fedora
sudo apt install python3-gi gir1.2-gtk-4.0 gir1.2-adw-1 gir1.2-webkit-6.0    # Debian 13+, Ubuntu 24.04+
sudo pacman -S python-gobject gtk4 libadwaita webkitgtk-6.0                   # Arch
```

On macOS, see [macOS](#macos) below. Windows is not supported.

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

## macOS

The macOS version is a native app (AppKit, Swift) that runs the same editor in the system WebKit: no Python, nothing to install besides the app. It needs macOS 12 or later and works on both Apple Silicon and Intel.

Build it on a Mac with the Xcode Command Line Tools (`xcode-select --install`) and Node.js:

```bash
git clone https://github.com/Z323323/zmd.git ~/zmd && cd ~/zmd
npm ci && npm run build
macos/build.sh --install    # → ~/Applications/zmd.app and a `zmd` command in ~/.local/bin
```

Or download the ready-made app from [Releases](https://github.com/Z323323/zmd/releases/latest) (`zmd-<version>-macos.zip`, unzip and move `zmd.app` to Applications); every push to `main` also builds one on GitHub Actions (*Actions* → *macOS* → *Artifacts*). These builds have an ad hoc signature, not an Apple one: the first time, open it with right-click → *Open*, or run `xattr -dr com.apple.quarantine zmd.app`.

On macOS the shortcuts use ⌘ instead of Ctrl, documents open in native windows (tabs, *Open Recent*, *Revert*), and theme, font and zoom are in the *Vista* menu.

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
| Tab / Shift+Tab | Indent / outdent a list item (or type `  - ` / `  1. ` at the start of an item) |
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
| `macos/` | macOS app: `main.swift` (window, menus, files), `Info.plist`, icon, `build.sh` |
| `src/gfm/` | GitHub-style rendering engine (live conversions, math, diagrams, alerts…) |
| `install.sh`, `uninstall.sh` | Per-user install and removal |

Agents working on this repository: see [AGENTS.md](AGENTS.md).

## Contributing and reporting bugs

- **Bug or request:** open an [issue](https://github.com/Z323323/zmd/issues/new). For a bug, say what you typed, what you expected and what happened, plus your distribution (or macOS version) and keyboard layout.
- **Fix or improvement:** fork the repository, make the change on a branch and open a [pull request](https://github.com/Z323323/zmd/pulls). Edit `src/`, run `npm run build`, and commit `src/` and `web/` together (see [AGENTS.md](AGENTS.md)).
- **Security problem:** report it privately through [Security → Report a vulnerability](https://github.com/Z323323/zmd/security/advisories/new) instead of a public issue.

## License

[MIT](LICENSE)
