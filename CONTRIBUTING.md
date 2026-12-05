# Contributing

Thanks for taking a look. Blank Mask is a small, single-file Obsidian plugin (`main.js`), and the bar for changes is deliberately low-tech: keep it dependency-free, keep the tests passing, keep the CSS lint clean.

## Getting set up

```bash
npm install      # jsdom + CodeMirror for the DOM tests, eslint for linting
npm test         # 164 checks: logic, Reading view DOM, Live Preview (real CM6), settings tab
npm run lint     # official Obsidian plugin linter
```

There is no build step: `main.js` is shipped as-is, so a change to `main.js` is a change to the release. Do not add a bundler.

## What belongs here, and what doesn't

The plugin covers `@@answer@@` spans so you can test yourself. It deliberately does **not**:

- read, rewrite or reformat the content of a blank (no auto-summary, no `**bold**`/`==highlight==` conversion)
- run AI to generate blanks
- ship spaced-repetition scheduling, statistics or sync

A pull request that adds any of the above will be turned down — those belong in a separate plugin.

## Rules that keep the plugin coherent

- **The unit of masking is one contiguous span.** Not a line, not a list item, not a table row.
- **Hover reveals, click pins, and the click must never leave a dashed frame behind.** Reading view and Live Preview must behave identically.
- **In editor views the target blank is decided by the pointer**, not by the caret. `cm.state` is the only source of text offsets — never `Editor.getCursor()` / `posToOffset()`, they disagree with Live Preview once `@@` is folded.
- **Adding or removing masks happens in edit mode only**, so Reading view stays read-only.
- **Colour and pin state are keyed by `note path#FNV-1a hash of the blank text`.** Changing the words inside a blank intentionally forgets its state.
- **Warn the user after adding or removing a mask** with a `Notice`; both actions must stay undoable with `Ctrl+Z`.
- **No `!important` and no duplicate property declarations in `styles.css`.** Styles are driven by the `--bm-*` custom properties; raise selector specificity instead of forcing values.
- **UI text is bilingual**, following the Obsidian interface language, via `tr(zh, en)`.

## Before opening a pull request

1. `npm test` and `npm run lint` both clean.
2. If you touched `styles.css`, check all six cover styles plus the pinned / current-segment states — they are easy to break from the cascade.
3. Describe the behaviour change in user terms: what someone does, and what they now see differently.
