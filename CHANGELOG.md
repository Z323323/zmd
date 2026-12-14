# Changelog

All notable changes to zmd. The project follows [Semantic Versioning](https://semver.org/).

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
