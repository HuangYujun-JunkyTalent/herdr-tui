# herdr-tui

A layout for the [Herdr](https://herdr.dev) app that brings back the look of the Herdr 0.9.5 terminal UI with the dracula theme.
It has flat numbered tab cells, square pane frames that turn purple when focused, and a right sidebar with a file tree, search and replace, git changes and an editor picker.

![herdr-tui](preview.png)

## Install

In the Herdr app, ask your agent:

> Add the layout herdr.dev/layouts/HuangYujun-JunkyTalent/herdr-tui

The agent follows the steps in the app's `AGENTS.md`.
It copies `layouts/`, `themes/` and `mods/` into `~/.config/herdr-app/` and merges `keys.json`.
Then it switches to the layout.
To go back to your own layout, open the layout switcher (cmd-shift-l on macOS).

To install by hand, copy the same folders into `~/.config/herdr-app/` without overwriting anything.
Add the section of `keys.json` to your own `keys.json`.
Then pick herdr-tui under Settings → Layout.

## Options

From Herdr 0.1.19 on, the herdr-tui card at the top of Settings → Look has these options.

| Option | Choices | What it changes |
|---|---|---|
| Terminal text | 12 to 16 px, 13 at first | The text of the terminals, the file preview and the diff |
| Panel text | 11 to 16 px, 13 at first | The text, icons and rows of the tab bar, the machines and agents lists, the right sidebar and the menus, and the width of the left column |
| Density | Normal, 90 %, 80 %, 70 %, 60 % or 50 % | The height of the rows, the line height and the padding of the lists, the agents panel, the menus and the diff, and the space around the panes |
| Look | herdr-tui at first, or Herdr | The whole window. Herdr shows the official tab bar, rounded sheet, pane headers and sidebar buttons of the Herdr layout, with the spaces list, the agents list, the right sidebar and the menus of herdr-tui in it |
| Pane gaps | With the look, Off, 4, 8 or 12 px | The space between split panes |
| Corners | With the look, Square or Rounded | The corners of the panes |
| Fade other panes | With the look, Off, 15 %, 30 % or 45 % | How much the panes you are not in fade |
| Pane headers | With the look, Off, On hover or Always | A header on each pane with its program, folder and git branch |
| Space marks | With the look, Color or Letter | The mark before each space: `▸` in herdr-tui, a color dot in Herdr, or a colored square with the first letter |
| Helpers | Show or Folded | Whether the subagents, shells, monitors and workflows of each agent start folded. A fold you click is kept, and a helper that needs you always shows |
| Quiet spaces | Folded or Show | Whether the cmd-p picker lists the spaces where no agent runs, or folds them into one row |
| Sidebar button | Fold to rail or Hide | What the button of the left column does in the Herdr look |
| Sidebar keys | cmd-e shows or cmd-e focuses | Whether cmd-e shows or hides the right sidebar and cmd-shift-e moves the keyboard to it, or the other way round |

"With the look" takes what the chosen look does.
The theme stays the one you pick in the theme menu, because a layout option cannot change it.

To order the idle agents, right-click an agent and give it an attention level from 1 to 9.
In the Priority sort, the Idle section lists the agents of level 1 first and the agents without a level last, each level under a thin divider with its number.
A click on a divider folds its level.
Drag an idle agent onto another idle agent to put it there, in that agent's level, or onto a divider to put it at the top of that level.
Drag a pinned agent onto another pinned agent to put it there in the Pinned list, in either sort. A newly pinned agent comes last.
The same right-click menu closes the agent's tab.

The right sidebar keeps the width you drag it to.

The files that git ignores are faded in the file tree at first.
To hide them or show them like the other files, press i in the sidebar or use its gear menu.
The command palette, opened with cmd-shift-p, has the same choices as "Sidebar: Hide git-ignored files", "Sidebar: Fade git-ignored files" and "Sidebar: Show git-ignored files", while the sidebar is shown.

## Requirements

- The font [MesloLGS NF](https://github.com/romkatv/powerlevel10k#fonts), for the text and the Nerd Font icons. Without it, the icons show as boxes.
- macOS, for the right-click "Open in …" apps and the editor picker. On other systems, the sidebar offers its own preview, terminal editors and Herdr tabs.
- Optional: `rg` makes search faster; without it, search uses `grep`.
- For the subagents, background shells, monitors and workflows of Claude Code: `sh`, `grep`, `sed`, `awk`, `date`, `tail`, `sort`, `xargs`, `id` and `kill` on each machine where Claude Code runs. macOS and Linux have them. Stopping a shell also takes `lsof`, or `/proc` on Linux. Herdr reaches another machine through herdr-core (`hc`), which it installs there when it saves the machine.

## What's in it

| Part | What it does |
|---|---|
| `layouts/herdr-tui.json` | The layout: a left column, the tab bar, the panes, and a right sidebar that is hidden at first |
| `themes/herdr-tui.json` | Dark `#15191f` with dracula accents |
| `mods/tui-tabs` | The tab bar of the TUI: flat cells, a number on every tab, drag with an insert marker |
| `mods/tui-spaces` | Machines and spaces, with `▸` for the active space |
| `mods/tui-agents-list` | Agents led by their tab names, on two lines or one wrapped line, with the subagents, background shells, monitors and workflows of each Claude Code session under it, and the agents of each workflow under the workflow, each opening a window of its own |
| `mods/tui-menu` | The right-click menu, with one highlight for both mouse and keys |
| `mods/tui-picker` | The cmd-p picker, whose tabs read as in the agents list: the agent's title, then the machine, the program, the time and the helpers |
| `mods/tui-sidebar` | The file tree, VS Code-style search and replace, and the editor picker |
| `mods/tui-changes` | The git changes, in the frame of the sidebar |
| `mods/tui-open` | The sidebar's right-click menu: Finder, terminals, editors, copy path |

`RECIPE.md` describes the whole layout in detail, so that an agent can rebuild it from scratch.

## Keys

| Key | Where | Action |
|---|---|---|
| cmd-e | anywhere | Show or hide the right sidebar |
| cmd-shift-e | anywhere | Move the keyboard to the sidebar and back |
| ↑ ↓ ← → or j k h l | sidebar | Move and fold; ↑ from the top selects the root folder |
| Enter | sidebar | Open the file, or the menu on the root |
| f / t / v | sidebar | Open the folder in Finder, a terminal or the editor |
| n / s | sidebar | Open the folder in a new Herdr tab or split |
| y / p | sidebar | Copy the path or the relative path |
| m | sidebar | Open the menu |
| 1 / 2 / 3 | sidebar | Files, search, git |
| e | sidebar | Choose the editor |
| i | sidebar | Hide, fade or show the files that git ignores, in turn |
| Escape | sidebar | Go back to the pane |
| cmd-shift-x | anywhere | Close the newest task window, which leaves the task running |
| cmd-alt-= or cmd-alt-+ / cmd-alt-- | anywhere | Grow or shrink the newest task window |
| ctrl-c | shell window | Stop the shell, as ■ Stop does |

The option "Sidebar keys" swaps cmd-e and cmd-shift-e.
If you merged `keys.json` before this option came, merge it again, because cmd-e now goes to the tab bar's mod.

## What the mods run

The mods run `git`, `rg` or `grep`, and `perl` (for Replace) in the folders you open, on the machine of the space.
On your Mac, they run `open`, `pbcopy` and the apps you pick from the menus.
The agents list reads the files that Claude Code keeps under `~/.claude/` and in its temporary folder, to list the subagents, background shells, monitors and workflows of each session, on the machine where that Claude Code runs.
It runs `hc` to show a shell's output in a window there, and `lsof` or `/proc` with `kill` when you stop a shell.
A message to a subagent is typed into its Claude Code session with `hc send`.
For a space on another machine, they reach it over SSH through Herdr, and nothing else goes over the network.

## Credits

Built on the shipped mods of the Herdr app, and drawn after the Herdr 0.9.5 TUI.
Colors from the [Dracula](https://draculatheme.com) theme.

## License

Copyright 2026 Yujun Huang.
Licensed under the [Apache License 2.0](LICENSE), the license of the Herdr app.
Six of the mods are modified from the mods that ship with the Herdr app, and the first line of each says which.
