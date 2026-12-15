<p align="center">
  <img src="data/zmd.svg" width="112" alt="zmd icon">
</p>

<h1 align="center">zmd</h1>

<p align="center">A minimal Markdown editor for Linux and macOS that renders while you type, styled after Claude's built-in Markdown editor.</p>

<p align="center"><b>Version 1.2.5</b> · Linux and macOS · <a href="CHANGELOG.md">What's new</a></p>

<p align="center">
  <img src="docs/screenshot-light.png" width="49%" alt="zmd on Linux, light theme">
  <img src="docs/screenshot-dark.png" width="49%" alt="zmd on Linux, dark theme">
</p>

## What It Is

zmd opens a `.md` file and shows it already formatted, the way GitHub renders it. You edit the formatted text directly: there is no split preview, and the file is saved back as the same plain Markdown.

What renders while you type (GitHub Flavored Markdown):

- Headings, bold, italic, strikethrough, inline code, links, images, quotes, horizontal rules.
- Lists, numbered lists and task lists, nested as deep as you like: press Tab (Shift+Tab to go back), or start a new item with `- ` / `1. `. Right after a list, a line that starts with two or more spaces and `- ` / `1. ` becomes a sub-list of the last item, as on GitHub. Numbers and round bullets at every level.
- Code blocks: write ```` ```python ```` (or ```` ```text ````, or just ```` ``` ````) and press Enter; ```` ``` ```` + Enter on the last line closes the block. Syntax highlighting for about 190 languages, as on GitHub (the less common ones load only when a document uses them).
- Tables: a header row `| a | b |`, Enter, `|---|---|`, Enter. A `| x | y |` row typed right under a table adds a row.
- Math (KaTeX): `$x^2$`, `` $`x^2`$ ``, `$$ … $$` and ```` ```math ```` blocks. Click a formula to edit its source.
- Mermaid diagrams (```` ```mermaid ````), alerts (`> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`), footnotes (`[^1]`), emoji shortcodes (`:rocket:`), HTML entities (`&copy;`), and the HTML GitHub allows (`<kbd>`, `<sub>`, `<sup>`, `<details>`, `<img>`, `<p align="center">`…).
- Escapes: `\#`, `\*`, `\|`… show the bare symbol and trigger nothing; `\\` is a backslash. The syntax reappears when the cursor is next to it.

The order you write things in does not matter. Type `ciao`, then add `_` before and after it, and it becomes italic; the same goes for `**`, `~~` and backticks, whichever delimiter you type first. Put `## ` in front of an existing line and it becomes a heading; in front of a heading it changes its level. A `|---|---|` row inserted under an existing header row, a `---` line, or a `## heading` left as text are converted as soon as the cursor leaves the line, without pressing Enter.

Around the editor:

- Opens and saves only Markdown files (`.md`, `.markdown`).
- New, open, save, save as, unsaved-changes prompt, recent files, print, find with match count, zoom.
- Raw Markdown view (Ctrl+U), formatting toolbar on selection, Ctrl+click opens links (⌘ on macOS).
- Light/dark theme (follows the system), sans or serif font.
- A text cursor sized to the text it types in: tall in a heading, regular in a paragraph, smaller in inline code.
- Reloads the file when another program changes it on disk.
- Fast: typing costs about 0.3 ms per key on a normal document. All editing runs in the system web engine; the native shell only opens and saves files. Diagrams and formulas are drawn only when needed, so scrolling stays smooth on long documents (on Linux, GNOME's Power Saver mode halves WebKit's frame rate: use Balanced for 60 fps).
- Built with GTK 4 + libadwaita on Linux and AppKit on macOS, plus the system WebKit and TipTap/ProseMirror for the editor. No Electron.

### Keyboards and Input Methods

Markdown is recognised from the text that reaches the document, not from which keys were pressed, so it works with any keyboard layout. zmd handles the cases that trip up other editors on Linux: characters typed with AltGr (such as `#` on Italian keyboards), dead keys (French `^`, German accents, US‑International) and input methods such as IBus. It is tested with the Italian layout; US, UK, French, German, Spanish and other layouts work the same way.

## Linux

### Requirements

Python GObject, GTK 4, libadwaita ≥ 1.5 and WebKitGTK 6.0. Fedora Silverblue/Kinoite and Fedora Workstation 40+ already ship them. On other distributions:

```bash
sudo dnf install python3-gobject gtk4 libadwaita webkitgtk6.0                # Fedora
sudo apt install python3-gi gir1.2-gtk-4.0 gir1.2-adw-1 gir1.2-webkit-6.0    # Debian 13+, Ubuntu 24.04+
sudo pacman -S python-gobject gtk4 libadwaita webkitgtk-6.0                   # Arch
```

### Install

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

`~/zmd/uninstall.sh` removes everything `install.sh` added, completion lines included.

### Update

```bash
~/zmd/update.sh
```

It downloads the latest version and refreshes the installed app. Close every zmd window and open zmd again to use it.

## macOS

The macOS version is a native app (AppKit, Swift) that runs the same editor in the system WebKit: no Python, nothing to install besides the app. It needs macOS 12 or later and runs on Apple Silicon and Intel.

<p align="center">
  <img src="docs/screenshot-macos-light.png" width="49%" alt="zmd on macOS, light theme">
  <img src="docs/screenshot-macos-dark.png" width="49%" alt="zmd on macOS, dark theme">
</p>

### Download

Get `zmd-<version>-macos.zip` from [Releases](https://github.com/Z323323/zmd/releases/latest), unzip it and move `zmd.app` to Applications. The app has an ad hoc signature, not an Apple one: the first time, open it with right-click → *Open*, or run `xattr -dr com.apple.quarantine zmd.app`.

### Build from Source and Update

With the Xcode Command Line Tools (`xcode-select --install`):

```bash
git clone https://github.com/Z323323/zmd.git ~/zmd
~/zmd/macos/build.sh --install    # → ~/Applications/zmd.app and a `zmd` command in ~/.local/bin
```

To update later, run `~/zmd/update.sh`: it pulls the latest version and rebuilds the app.

On macOS the shortcuts use ⌘ instead of Ctrl, documents open in native windows (tabs, *Open Recent*, *Revert to Saved*), and theme, font and zoom are in the *View* menu. Settings are kept in the macOS defaults (`dev.zmd.Zmd`).

## Run

```bash
zmd notes.md              # open a file (on Linux it is created on first save if it does not exist)
zmd *.md                  # one window per file
```

Without installing anything on Linux:

```bash
python3 ~/zmd/zmd.py notes.md
```

Files can also be opened from the file manager (Open With → zmd) or dragged onto the window.

### Tab Completion by Hand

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

On macOS use ⌘ for Ctrl and ⌥ for Alt.

| Keys | Action |
| --- | --- |
| Ctrl+N / Ctrl+O | New / open |
| Ctrl+S / Ctrl+Shift+S | Save / save as |
| Ctrl+F | Find |
| Ctrl+U | Toggle raw Markdown |
| Ctrl+B, Ctrl+I, Ctrl+E, Ctrl+K | Bold, italic, inline code, link |
| Ctrl+Alt+1…3 | Heading 1–3 |
| Tab / Shift+Tab | Indent / outdent a list item |
| Ctrl+P | Print |
| Ctrl+? | All shortcuts |

On Linux, settings are stored in `~/.config/zmd/settings.json`.

## Development

```bash
npm ci            # once
npm run build     # src/ → web/ (bundles the editor with esbuild)
ZMD_DEBUG=1 python3 zmd.py docs/example.md   # enables "Inspect element" in the editor
```

| Path | Contents |
| --- | --- |
| `zmd.py` | Linux window, menus, file handling (GTK 4 + libadwaita) |
| `macos/` | macOS app: `main.swift` (window, menus, files), `Info.plist`, icon, `build.sh` |
| `src/editor.js`, `src/editor.css` | Editor (TipTap) and its styling |
| `src/gfm/` | GitHub-style rendering engine (live conversions, math, diagrams, alerts…) |
| `web/` | Built editor loaded by both apps, committed so no build is needed to run |
| `data/` | Icon and desktop entry template |
| `install.sh`, `update.sh`, `uninstall.sh` | Per-user install, update and removal |

Every push to `main` builds the macOS app on GitHub Actions (*Actions* → *macOS* → *Artifacts*).

Agents working on this repository: see [AGENTS.md](AGENTS.md).

## Contributing and Reporting Bugs

- **Bug or request:** open an [issue](https://github.com/Z323323/zmd/issues/new). For a bug, say what you typed, what you expected and what happened, plus your distribution (or macOS version) and keyboard layout.
- **Fix or improvement:** fork the repository, make the change on a branch and open a [pull request](https://github.com/Z323323/zmd/pulls). Edit `src/`, run `npm run build`, and commit `src/` and `web/` together (see [AGENTS.md](AGENTS.md)).

## License

[MIT](LICENSE)
