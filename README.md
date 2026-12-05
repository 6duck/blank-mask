# Blank Mask

Turn any `@@answer@@` into a covered blank you can test yourself against — built for active recall in Obsidian.

Hover a blank to peek at the answer, click it to pin it open, or walk through the note blank by blank with the keyboard. Pinned blanks stay open and are remembered per note, so you can open a note tomorrow and see exactly what you had revealed.

The unit of covering is **one contiguous masked span** — one blank is one span, not a line, a list item, or a table row.

Works in both Reading view and Live Preview. Desktop only: the workflow is built around hover and keyboard shortcuts.

## Syntax

```markdown
A TCP connection is established with @@a three-way handshake@@ and closed with @@four waves@@.
```

An answer may be a single word, a whole sentence, or span several lines. Lists, quotes and tables are all fine.

## Features

- **Hover to peek** — the answer shows while the pointer is on the blank, and is covered again when it leaves.
- **Click to pin** — pin any number of blanks at once and compare them side by side. Click again to cover it back.
- **Keyboard walk** — jump blank to blank, toggle the current one, tag the current one with a colour.
- **Pinned state is remembered** — stored per note in the plugin's `data.json`, keyed by note path + hash of the blank text, so it survives closing the note and restarting Obsidian.
- **Six colour tags** — `Alt+1` … `Alt+6`, with customisable levels and palette.
- **Six cover styles** — solid, soft, striped, skeleton, glow, outline. Printing always renders solid blocks.
- **Add / remove masks with the keyboard** — select text and press `Alt+W` to wrap it in `@@…@@`; hover a blank and press `Alt+Shift+W` to strip its markers. Editing only, so Reading view stays read-only, and both are undoable with `Ctrl+Z`.
- **Per-note bulk commands** — unpin everything, clear all colours, or strip every `@@` in the note.
- **Every hotkey is configurable**, with a primary and a backup key per action.
- **English and Chinese UI** — settings, commands and notices follow your Obsidian interface language.

In editor views the target blank is chosen by **mouse position** — the blank under the pointer is the one that gets coloured or toggled; the caret is only a fallback.

## Default hotkeys

| Key | Action |
|---|---|
| `Alt+↓` / `Alt+→` | next blank (hold to keep jumping) |
| `Alt+↑` / `Alt+←` | previous blank (hold to keep jumping) |
| `Alt+Enter` | toggle the current blank |
| `Alt+1` … `Alt+6` | colour the current blank |
| `Alt+0` | clear its colour |
| `Alt+W` | wrap the selection in `@@…@@` (editing only) |
| `Alt+Shift+W` | strip the `@@` around the hovered blank (editing only) |
| `Esc` | leave keyboard mode / un-pin everything |

## Install

### Manual
1. Download `main.js`, `manifest.json` and `styles.css` from the latest release.
2. Put them in `<your vault>/.obsidian/plugins/blank-mask/`.
3. Settings → Community plugins → reload, then enable **Blank Mask**.

## Data

The plugin writes a single `data.json` inside its own folder. Nothing is added to your notes, and no sidecar files are generated. Colour tags and pinned blanks are keyed by `note path#hash of the blank text` — if you change the words inside a blank, its colour and pinned state are forgotten.

## Development

```bash
npm install
npm test
```

## License

MIT
