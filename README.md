# Ninefold Sudoku

A Chrome extension with 100 sudoku levels, a daily puzzle and streaks. It saves every move, works offline and tracks nothing.

![Playing a level](store/screenshots/2-play.png)

## Features

- 100 levels: 20 each of Easy, Medium, Hard, Expert and Evil, every one with a single solution
- Daily puzzle, current and best streak, six month calendar
- Autosave of numbers, notes, undo history and timer; resume any time
- Pencil notes, fill all notes, automatic note cleanup, undo and redo
- Hints that say why, optional mistake highlighting
- Mouse, touch and keyboard; double tap a number to lock it
- Light, dark, forest and sunset themes
- Stars, best times, badges, backup export and import

## Install

1. Download this repository (Code → Download ZIP) and unzip it, or clone it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and pick the `extension` folder.
4. Click the toolbar icon, or press `Alt+Shift+S`.

## Keys

| Key | Action |
|---|---|
| Arrows | Move |
| 1-9 | Enter a number |
| Backspace | Erase |
| N | Notes mode |
| H | Hint |
| Z / Y | Undo / redo |
| P | Pause |

## How the puzzles are made

`tools/generate.py` fills a random grid, then removes numbers while the puzzle still has exactly one solution. A second solver works through each puzzle the way a person would, and the hardest technique it needs sets the grade:

| Grade | Needs |
|---|---|
| Easy, Medium | Singles (split by number of clues) |
| Hard | Locked candidates, pairs |
| Expert | Triples, X-wing, XY-wing, swordfish |
| Evil | More than the grader knows |

The grades come from the solver alone and have not been checked against human solve times.

## Development

Plain HTML, CSS and JavaScript with no build step. Scripts need [uv](https://docs.astral.sh/uv/).

```bash
uv run tools/generate.py      # rebuild extension/levels.js
uv run tools/icons.py         # rebuild the icons
uv run --with playwright playwright install chromium   # once
uv run tools/test_and_shoot.py   # browser tests, screenshots, promo images
(cd extension && zip -r ../ninefold-sudoku-1.0.0.zip .)      # store package
```

Set `CHROMIUM=/path/to/chrome` to test with a particular Chromium build. Branded Google Chrome cannot load extensions from the command line.

Chrome Web Store listing text is in [store/listing.md](store/listing.md).

## Why this exists

I had weekly Claude quota left over and posted about it. [Someone replied with a prompt](https://www.reddit.com/r/ClaudeCode/s/VXjwfRP5fp). This is the result, built with Claude Code.

## Privacy

No data leaves your browser. See the [privacy policy](store/privacy-policy.md).

## License

[MIT](LICENSE)
