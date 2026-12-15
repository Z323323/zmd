# Changelog

All notable changes to zmd. The project follows [Semantic Versioning](https://semver.org/).

## [1.2.5] - 2026-12-15

### Changed
- Smoother scrolling in documents with diagrams and formulas. Mermaid diagrams (about 300 ms each, during which the page cannot paint) used to be drawn all at once when a document opened, so scrolling stuttered and new text appeared late for seconds. Now a diagram is drawn only when it is near the screen and scrolling has stopped, one at a time, nearest first, and drawn diagrams are cached. Formulas are drawn ahead of time in small slices while you are not scrolling, so they no longer change line heights mid-scroll. Measured on a test document with 50 diagrams and 100 formulas: no frame over 50 ms during fast scrolling, against frames of up to 300 ms before. Linux and macOS.
- Printing first draws every formula and diagram, including those far from the screen (formulas far from the screen used to print as source).

### Note
- On Linux, GNOME's Power Saver mode makes WebKitGTK render at 30 frames per second instead of 60, in zmd and in every other WebKit app. Use the Balanced profile for fully smooth scrolling.

## [1.2.4] - 2026-12-15

### Fixed
- Linux: a quick two-finger flick on the touchpad no longer sometimes stops dead when you lift your fingers. When the fingers left the touchpad while still moving, WebKitGTK started the glide and cancelled it a moment later. zmd now resumes it with WebKit's own speed and slowdown, and touching the touchpad, clicking or typing still stops it. Other scrolling is unchanged. macOS was not affected.

## [1.2.3] - 2026-12-15

### Fixed
- The text cursor is always as tall as the text you are typing. WebKit drew it as tall as the whole line spacing on every wrapped line of a paragraph, taller than in a heading, so after clicking a heading it seemed to keep the heading's size. zmd now draws its own cursor, sized to the character at the cursor, in the editor and in the raw Markdown view. Linux and macOS.

## [1.2.2] - 2026-12-15

### Fixed
- macOS: 1.2.1 could not open a document window (the editor page address lost its folder when the theme was added to it). The macOS app is now also started on a real Mac by GitHub Actions on every push, which takes the README screenshots.

## [1.2.1] - 2026-12-15

### Fixed
- No more flash when a window opens: the editor starts directly in the chosen theme (dark or light) and font, and the document fades in once it is loaded. Linux and macOS.

## [1.2.0] - 2026-12-14

### Changed
- The interface is in English on Linux and macOS (menus, dialogs, tooltips, messages, editor placeholders).

### Added
- `update.sh`: updates zmd to the latest version (git pull, then refreshes the installed app; on macOS it rebuilds `zmd.app`). `install.sh` is only needed the first time.
- Formatting no longer depends on the order you type in: `_`, `*`, `**`, `~~` and backticks pair up whichever delimiter is typed first, so adding `_` before and after an existing word always makes it italic.
- Block syntax completed without Enter is converted when the cursor leaves the line: a `|---|` row inserted under a header row (the rows below become the table body), `---`, `$$x$$`, and headings, lists or quotes left as text.
- `-`, `*`, `+`, `>` and `1.` typed in front of existing text that starts with a space turn the line into a list or quote.
- GitHub Actions takes screenshots of the macOS app on a real Mac.

## [1.1.1] - 2026-12-14

### Fixed
- Nested lists: `  1. ` or `  - ` right after a list (after leaving it) now becomes a sub-list of the last item, as GitHub reads it, instead of plain text; a numbered sub-list typed under an item that already has a bulleted one stays numbered.
- Headings, lists and quotes may start with up to three spaces, as in GitHub.
- `install.sh` links the icon instead of copying it, so it updates with the repository (run `install.sh` again once).

### Changed
- macOS: the find bar shows the number of matches, as on Linux.

## [1.1.0] - 2026-12-14

### Added
- **macOS app** (macOS 12+, Apple Silicon and Intel): native AppKit window with the same editor, built by `macos/build.sh` or by GitHub Actions.
- GitHub Flavored Markdown rendered while you type: tables (with alignment), math with KaTeX (`$…$`, `$$…$$`, ```` ```math ````), Mermaid diagrams, alerts (`> [!NOTE]` …), footnotes, emoji shortcodes, HTML entities and the HTML GitHub allows (`<kbd>`, `<details>`, `<sub>`, `<sup>`, `<img>` …).
- Backslash escapes: `\#`, `\*`, `\|` … show the symbol and trigger nothing; `\\` is a backslash.
- Nested lists: Tab / Shift+Tab, or type `  - ` / `  1. ` at the start of an item. Numbers and round bullets at every level.
- Syntax highlighting for about 190 languages; the less common ones load on demand.
- Code blocks open only after ```` ```lang ```` + Enter and close with ```` ``` ```` + Enter.

### Fixed
- Headings, tables, lists and quotes not converting with some input methods (IBus, AltGr, dead keys) in WebKitGTK.
- Enter after a heading kept writing in heading style; Enter could duplicate the heading or be lost.
- Deleting a heading's text now returns to plain text; deleting further no longer turns the line above into a heading.
- Backspace in an empty math or code block leaves the block instead of moving it up.
- The text in the icon is now exactly centred.

### Changed
- Faster: incremental rendering, formulas rendered only when visible, quicker loading of large documents.
- The file is saved exactly as written: escapes, entities, inline HTML and reference links are kept as text.

## [1.0.0]

First release: Linux editor (GTK 4, libadwaita, WebKitGTK) that renders Markdown while you type.
