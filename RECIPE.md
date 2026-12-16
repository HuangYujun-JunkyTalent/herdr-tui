# Herdr TUI

The look of the Herdr 0.9.5 terminal UI with the dracula theme, in the Herdr app.
The window has a dark, square frame: a narrow list of machines, spaces and agents on the left, and a one-row tab bar of flat colored cells above the panes.
Panes have thin square borders that turn purple when focused.
A sidebar on the right, opened with cmd-e, has a file tree, a VS Code-style search and replace, the git changes, and a picker for the editor that opens files.

![Herdr TUI](preview.png)

## What you see

Left to right:

1. **The left column**, 232 px, background `#15191f`, not resizable. The brand block and the status bar of the shipped layout are hidden.
   - **Spaces** (`tui-spaces`), headed "machines". Each machine is a header row with `+` and a status dot. A click on the header folds it, and a drag moves it, with this computer first and the others by name until the first drag. Each space under it is led by `▸` when active and `·` otherwise, instead of the letter avatars of the shipped mod. Corners are square.
   - **Agents** (`tui-agents-list`), grouped by status (Done, Working, Idle, …). Each row leads with the name of its tab at 12 px, or with the agent's own title when the tab has no name. Below it come the facts, joined by ` · `: the machine ("Local" for this one), the space (when it doesn't fit otherwise), the program and the time.
     A right-click on an agent opens a popup of attention levels, `1` to `9` and `–` for none, kept by terminal address in the shared value `tui-agents.attention`. Below the levels, after a rule of 1 px, a row "Close tab" with the `x` icon closes the agent's tab (`tab.close`). In the Priority sort, the Idle section lists its agents by level, `1` first and the agents without a level last, then in the order they were dragged into (`tui-agents.attention-order`), then by the time their state changed. Once any idle agent has a level, each level present starts with a divider row of 18 px: its number in 10.5 px, a rule of 1 px, and, folded, the count and `›`. A click on a divider folds its level (`tui-agents.attention-folded`). An idle agent dragged onto another idle row goes before or after it, with a line of 2 px where it lands, and takes that row's level. An agent dropped on a divider goes to the top of that level. A new order keeps the places of the agents that are not idle now. The Pinned group, in either sort, lists its agents in the order they were dragged into (`tui-agents.pinned-order`), and a newly pinned agent comes last. A pinned agent dragged onto another pinned row goes before or after it, with the same line of 2 px; pinned and idle rows move only among their own kind. The levels and places of the terminals of this computer that are gone are forgotten, and a pinned place is forgotten when its agent is unpinned.
     Under a Claude Code agent, on this Mac or another machine, foldable tree rows list the subagents (`◇`), background shells (`$`), monitors (`◎`) and dynamic workflows (`◈`) of its session, at most eight. A folded agent shows how many of its agents, shells and monitors have ended out of all of them (`6/8`), counting a workflow as all its agents and never as a row of its own, folded or not. A workflow row shows how many of its started agents are done (`3/5`), and its agents hang one level below it, the running ones first and then the latest to end, at most eight; a click on the row folds them (`▸`). A click on an agent of a workflow opens the window of its steps, with its workflow and phase in place of its type and without the message box. A row stays while its task runs and leaves once the session has the result or has stopped the task itself (TaskStop); a failed task stays until it is opened or stopped. A click on a shell opens a window with a bar (state and ■ Stop on the left; the title; − and + to shrink or grow the window by 15 %, and × on the right) over a real terminal that follows the output with `tail -f`; Stop, or ctrl-c in that terminal, kills the processes that write the output, and closing the window ends only that terminal, never the shell. A click on a monitor opens the same window over a terminal that follows its events with `tail -F`, without Stop, so ctrl-c there ends only that terminal; the tooltip of a monitor names its command, its count of events and when it expires. Closing a subagent window leaves the subagent running. A click on a subagent opens a window of its latest steps, refreshed every 2 s, with a box whose message is typed into the parent Claude Code (`hc send`), asking it to pass the message on with SendMessage. A window opens wide enough for its title, up to 1100 px, and only a longer title turns round. cmd-shift-x closes the newest task window, and closing never stops the task; cmd-alt-= or cmd-alt-+ and cmd-alt-- grow and shrink it. A resize, by key or button, is done by the agents list, which closes the window and opens it again under the same key, so it keeps its place; a window that reopens itself under its own key closes instead. Both windows close by themselves when the task ends and when another tab is chosen; the sort menu's "Close task windows" section turns each off (the shared values `tui-agents.close-on-end` and `tui-agents.close-on-leave`).
   - The shipped footer (`workspace-chrome` with `footer: true`): Settings and Add machine.
2. **The work column.**
   - **The tab bar** (`tui-tabs`), 18 px, background `#282a36`. Tabs are flat cells, `#44475a`, with text `#828cb4` (named) or `#6272a4` (unnamed). The focused tab is `#bd93f9` with text `#282a36`, bold when named. A tab is as wide as its label plus four cells, and at least eight; one cell is 7.8 px. The label is centered and always starts with the tab's number (`2`, or `3 Claude Code`), so cmd-number is easy to read. A `●` follows the label when the tab is blocked or done. `+` sits right after the last tab. At the far right, `«` or `»` shows or hides the right sidebar.
   - **The panes**: padding [2, 4], square borders `#44475a`, focused `#bd93f9`. A lone pane keeps its frame. There are no pane headers.
   - **The right sidebar**, 340 px (min 240, max 900), hidden by default. It's a stack of two blocks:
     - `files` (`tui-sidebar`): a frame `#6272a4` (purple and bold when focused) with the title "Sidebar" set into its top line, as the TUI draws it. Below it are four view icons (Nerd Font glyphs; inactive `#9a9a9a`, active white on `#7f7f7f`): files, search, git and settings. Then come the root folder's name in caps, the tree, the key hints, the editor picker ("e open in VS Code ▴") and a footer with the branch, `⟳ behind↓ ahead↑` and `«` to hide.
     - `changes` (`tui-changes`): the shipped Changes view inside the same frame and icons, so the folder, search and gear icons lead back to `files`.
3. **Theme** `herdr-tui`: background `#15191f`, foreground `#dcdcdc`, the ANSI colors of an iTerm2 profile, and dracula accents: `#bd93f9` accent, `#f1fa8c` working, `#ff5555` blocked, `#50fa7b` done, `#6272a4` muted.
4. **Fonts**: MesloLGS NF, 13 px, for terminals and UI.
   The Herdr look uses Herdr's own fonts, apart from the right sidebar.
   Three options of the layout in Settings › Look change the sizes.
   "Terminal text" sets the terminals to 12, 13, 14, 15 or 16 px.
   "Panel text" sets the text of the mods to 11 to 16 px, and scales their icons, row heights and cell width, the tab bar and the left column by the same factor, the size divided by 13.
   "Density" is Normal, 90 %, 80 %, 70 %, 60 % or 50 %.
   It multiplies the row heights of the mods by that factor, down to 18 px before the text factor, and the line height of their text, 1.618 at Normal, down to 1.1.
   In the agents list and the spaces list it also multiplies the padding above and below, and in the layout the space around the panes.
   The right sidebar keeps the width that you drag it to.

## How it behaves

- **Agent status** follows the theme: working is yellow, blocked red, done green, idle and unknown `#6272a4`. On a tab, blocked and done add a `●` in that color.
- **Tabs**: a click selects; a double click renames; a right-click opens `tui-menu` (Rename, New tab, Close); the scroll wheel goes to the next or previous tab. To move a tab, drag it: while held, a 2 px accent bar shows where it will land, in the gap before or after the tab under the pointer, and letting go there moves it (`tab.move`). `+` opens the shipped `new-menu`. A new tab always lands last, however it was opened (cmd-t, `+`, a menu), as in the TUI: Herdr puts it right of the active tab, and `tui-tabs` then moves it to the end (`tab.move`).
- **Spaces**: a dragged space or machine header gets the background `#6272a4` while it moves, and a 2 px accent line marks where it lands. Its right-click menu is `tui-menu`.
- **Agents**: the sort menu (the clock icon) has a "Rows" section: "Two lines" or "One line, wrapped". The choice is the shared value `tui-agents.rows`. Its "Close task windows" section has "When the task ends" and "When I leave the tab", both on at first.
- **Menus** (`tui-menu`, also the terminal menu): one highlight only. The pointer moves the same choice as ↑/↓.
- **Right sidebar**:
  - cmd-e shows or hides it. cmd-shift-e shows it, gives it the keyboard, and on a second press gives the keyboard back to the pane that had it; Escape does the same. cmd-alt-arrows (`pane.go`) also reach it.
    The option "Sidebar keys" (`sidebar_keys`, `normal` or `swapped`, `normal` at first) swaps the two keys, and the tooltip of the tab bar's sidebar button names the key that shows or hides it.
  - It remembers per space whether it's open, and which of files and changes it shows.
  - **Tree**: `▸`/`▾` folders and file glyphs. Git marks color names (M `#ffb86c`, A `#50fa7b`, D and U `#ff5555`) with a `●`; a folder takes the strongest mark below it. The root folder's name is a row too: it highlights on hover and can be selected with ↑ from the first row or ← from a top-level row.
  - **Ignored files**: the files and folders that git ignores, and everything under an ignored folder, are hidden, faded to 45 % opacity, or shown like the others. Fade is the default. The choice is the shared value `tui-sidebar.ignored` (`hide`, `fade` or `show`), set by the key i, which cycles it, by the three buttons above the editor picker, and by three entries of the command palette ("Sidebar: Hide git-ignored files" and the like), which `mod.json` declares as the mod commands `tui-sidebar.ignored-hide`, `-fade` and `-show` and which reach the sidebar only while it is shown. The ignored paths come from the status call of the git marks, with `--ignored=matching`, which names an ignored folder once without its contents.
  - **Keys**: ↑↓ or jk move, ←→ or hl fold, Enter opens (on the root, the menu), r refreshes, `.` shows dotfiles, i cycles the ignored files, e opens the editor picker, 1/2/3 switch to files, search and git, b hides. On the selected row or the root: f Finder, t terminal, v editor, n Herdr tab, s Herdr split, y copy path, p copy relative path, m or shift-F10 the menu.
  - **Right-click** on a row or the root name opens `tui-open`, which lists only apps installed on this Mac. A file shows "Reveal in Finder" and opens its own folder in a terminal. Entries, in order:
    - Finder, plus Path Finder, ForkLift, Commander One, QSpace Pro or Marta;
    - iTerm2, Terminal, Warp, Ghostty, WezTerm, kitty or Alacritty;
    - a new Herdr tab or split there;
    - VS Code, Cursor, Zed or Sublime Text;
    - Copy Path and Copy Relative Path.

    Each entry shows its key. For a space on another machine, only the Herdr tab and split, VS Code and Cursor over their SSH remote, and the copy items remain.
  - **Hover actions** over the tree, as in VS Code: New File, New Folder, Refresh, Collapse. New File and New Folder open an inline name field, refuse a name that exists, and a new file opens in the chosen editor.
  - **Search** (2 or the magnifier): a Search box with Aa (case), ab (word) and .* (regex), and a Replace box with "all", which asks "Replace N in M files?" first. The search starts 250 ms after the last key, with rg when the machine has it and grep otherwise. Results are grouped by file with a count, and the match is highlighted. A click opens the file at that line.
  - **Editor picker** (e or the gear), under the buttons Hide, Fade and Show of the ignored files: Preview (inside the sidebar), the installed apps among VS Code, Cursor, Zed, Sublime Text, BBEdit, Nova, TextMate and TextEdit, the terminal editors found with `command -v` (vim, Neovim, nano, Helix, micro, Emacs), which open in a split pane, and Default app. On another machine, only terminal editors on it and the apps with an SSH remote show. A saved choice that is missing falls back to Preview.

## Built from

- **Layout** `layouts/herdr-tui.json`, cloned from the shipped `main` (0.1.12). Root: a row with `theme: "herdr-tui"`, `font` and `ui_font` "MesloLGS NF", `font_size` 13, `terminal_padding` [2, 4], `terminal_menu: "tui-menu"`, and no `titlebar` key, so macOS draws its own title bar. `preview: "layouts/herdr-tui.svg"` is the 320×200 sketch that Settings shows for the layout, drawn in the colors of the theme.
  The root also declares eleven `options` of kind `choice`, which Herdr 0.1.19 and later shows in Settings › Look.
  When several options set the same field, the last one in file order wins, so the order is part of the design.
  `terminal_text` patches `font_size` of `root`.
  `ui_text` patches the `size` of `tabs` (18 px at 13) and of `sidebar` (232 px at 13).
  `density` patches the `padding` of `main` and of `work-body` and the `gap` of `sheet`.
  `look`, with the values `tui` and `herdr`, comes after `density`, whose paddings it overrides.
  A patch cannot change the content of a block, so the layout holds the blocks of both looks, and `herdr` swaps them with `hidden`.
  `herdr` clears `font` and `ui_font`, sets `terminal_padding` [6, 18], shows `sidebar-top` and `sidebar-foot-herdr` of `sheet-side`, `tabs-herdr` of `sheet-tabs`, `sheet-right-margin` and `work-bottom`, and hides `sidebar-footer`.
  It sets `tabs` to 0 px instead of hiding it, because `tui-tabs` must keep running for cmd-shift-e and for new tabs landing last, and it renders nothing in that look.
  The value `herdr` gives `sheet` the rounded `corners` of the official layout, and the pane frame of `main` a 1 px gap on `border`, `veil` 0.15 and a 32 px header with `program_background`.
  It never patches `sidebar` or `panel`, because the show, hide and resize commands of the keys and of the fold refuse a field that an option sets.
  `pane_gaps`, `corners`, `veil` and `pane_headers` come after `look` and override it.
  Their first choice, `look`, has no patch.
  Rounded panes set `corners` on the pane frame with `outside: "chrome"`, give `main` the background `chrome`, and clear the corners of `sheet`, because Herdr ignores corners inside a rounded container.
  The pane header is the shipped `sheet-pane` in both looks, 0 px high unless an option gives it a height, because a patch cannot remove a header.
  `space_marks`, `helpers` and `sidebar_button` have no patch: `tui-spaces`, `tui-agents-list`, `sheet-side` and `sheet-tabs` read them from `layoutOptions()`, under the keys that the official layout uses.
  `quiet_spaces` and `sidebar_keys` have no patch either: `tui-picker` and `tui-tabs` read them from `layoutOptions()`.
  Each mod reads `layoutOptions()` and routes its sizes in px through one function `scaled`, its row heights through `spaced`, its padding above and below through `padded`, and its line height through `lineHeight`, the last three of which apply the density.
  `tui-tabs` multiplies the width of the left column by the same factor where it reads it from `layout()`, because `layout()` leaves out the options.
  The right sidebar has no patch, because a patched size cannot be dragged.
  ```
  root (row)
    sidebar (column, 232 px): brand (hidden), sidebar-top: sheet-side {top} (hidden), sidebar-lists [spaces: tui-spaces, agents: tui-agents-list],
                              sidebar-footer: workspace-chrome {footer}, sidebar-foot-herdr: sheet-side {foot} (hidden)
    work (column): tabs (18 px): tui-tabs
                   tabs-herdr (46 px, hidden): sheet-tabs
                   work-body (row, padding [2,4]):
                     sheet-left-margin (8 px, hidden; sheet-tabs shows it while the sidebar is hidden)
                     sheet (row, gap 8):
                       main: {tab: "active", pane: {radius 0, border, focus accent, lone, header: sheet-pane 0 px}}, padding [8.5, 0]
                       panel (column, 340 px, hidden): panel-body (stack): files: tui-sidebar, changes: tui-changes
                     sheet-right-margin (8 px, hidden)
                   work-bottom (8 px, hidden)
                   status (hidden): workspace-status
  ```
- **Theme** `themes/herdr-tui.json`.
- **Keys** `keys.json`: the section `layout:herdr-tui` with `cmd-e: tui-tabs.cmd-e`, `cmd-p: mod.open:tui-picker`, `cmd-shift-e: tui-tabs.cmd-shift-e`, `cmd-shift-x: tui-agents-list.close-task`, `cmd-alt-=` and `cmd-alt-+: tui-agents-list.grow-task`, and `cmd-alt--: tui-agents-list.shrink-task`.
- **Mods**:
  - `tui-tabs`, from the shipped `tabs`. The cells and colors are those of Herdr 0.9.5 `src/client/shell/tabs.rs`. It calls `tab.select`, `tab.rename`, `tab.move`, `tab.prev` and `tab.next`, and `layout.toggle {id: "panel"}`. It keeps the shipped per-space panel memory. It takes `cmd-e` and `cmd-shift-e` from `nextCommand()`, and `sidebar-focus` as cmd-shift-e for an older `keys.json`. With `sidebar_keys` at `swapped` the two trade places. Showing or hiding is `layout.toggle {id: "panel"}`. Focusing goes through the tab bar because the sidebar's mod runs only while shown: the tab bar shows the files view if needed and sets `tui-sidebar.toggle-focus`.
  - `tui-spaces`, from `spaces`.
    "Space marks" chooses `▸` and `·`, a color dot, or a colored square with the first letter or the leading emoji.
    The dot takes the color of the space in the shared value `space.colors`, and the square takes the strong color of the official spaces list for that color.
    In the Herdr look, the mod heads the list "Spaces", rounds the rows and uses the dot unless "Space marks" says otherwise.
  - `tui-agents-list`, from `agents`.
    The heading of the list counts all agents.
    "Helpers" folds the subagents, shells, monitors and workflows of each agent at first.
    A click on the fold is kept per agent in the `localStorage` key `helpers.folded`, and a blocked helper shows under a folded agent.
  - `tui-menu`, from `menu`.
  - `tui-picker`, from `picker`, opened by cmd-p in place of the shipped picker.
    A tab with an agent leads with the name that the agents list gives it: the tab's name, or the agent's own title when nobody named the tab.
    Under the name come the machine ("Local" for this one), the programs, the time since an agent of the tab last changed state (`since` of `agents()`), and the count of its helpers, joined by ` · `.
    The program's icon sits before the name, and a tab without an agent keeps one line.
    "Quiet spaces" lists the spaces where no agent is running, or folds them into the row "earlier", as the shipped picker does, which is the default.
  - `tui-changes`, from `changes`. It sends `setShared("tui-sidebar.open", {view, at})` and `layout.select` to go back to `files`.
  - `tui-sidebar`, from `files`, focusable. It takes `focus` and `toggle-focus` from `nextCommand()`, and toggles its focus when the shared value `tui-sidebar.toggle-focus` changes, also when it has just started.
  - `tui-open`, the popup that gets `{items}` from `tui-sidebar`. Each item is `{label, glyph, key, exec | run}`.
  - Shipped mods used as they are: `workspace-chrome`, `workspace-status`, `new-menu`, `worktree`, and for the Herdr look `sheet-side`, `sheet-tabs` and `sheet-pane`.
    The Files and Changes buttons of `sheet-tabs` select the children `files` and `changes` of `panel-body`, which are `tui-sidebar` and `tui-changes`.
  - `tui-sidebar` and `tui-changes` set the font MesloLGS NF on their own root, because the Herdr look clears `ui_font` and their icons are Nerd Font glyphs.
- **Programs** the mods run, on the space's machine unless noted:
  - `git` (status, branch, ahead and behind, diffs, worktree checks), `sh`, `rg` or `grep`, and `perl -pi` for Replace;
  - on this Mac: `open`, `pbcopy`, the CLIs inside VS Code and Cursor (`Contents/Resources/app/bin/code`), and the terminals' own CLIs (WezTerm, kitty, Alacritty);
  - `hc machine ls --json`, for the SSH target of a remote machine.
  - `hc get <terminal>`, for the pid of the Claude Code in a terminal, then, on the machine of that terminal (`exec` with `on`), `sh`, `grep`, `date`, `id` and `tail` on Claude Code's own files: `~/.claude/sessions/<pid>.json` names the session in its first `sessionId` (those in `formerNames` are earlier sessions of the process) and its state (`busy`, `waiting`, `idle`), or, after a switch of sessions with the arrow keys, the job in `parkedJobId`, whose live background process holds it as its `jobId`, `~/.claude/projects/*/<session>/subagents/*.meta.json` lists its subagents, `<session>/subagents/workflows/<run>/journal.jsonl` records the start (label, phase) and the result or failure of each agent of a workflow, and its transcript `<session>.jsonl` records each background shell and each workflow (`"taskType":"local_workflow"`), its output file and the `<task-notification>` that ends it. It also records each monitor: the `Monitor` call, its result (`taskId`, `timeoutMs`, `persistent`), a notice with an `<event>` and no `<status>` for each batch of its output, and its end, by a notice with a status and the last batch, by TaskStop, or by the event `[Monitor expired after …]`; the output file of a monitor is `<task id>.output` in the folder of the output files of the session's background shells, which by default is `/tmp/claude-<uid>/<project folder>/<session>/tasks/`. The agents list reloads them when the live agents, their states or the terminals that report no status change, and every 3 s only while a Claude Code agent works, a task runs or a terminal runs claude without a status; the calls run together, give up after 10 s, skip a machine that Herdr cannot reach, and leave out the transcript's copies of the system prompt and the two copies of a queued notice that Claude Code renders for the model. A call still out 15 s after it started counts as unread, because the timeout of a call does not always end it, and the same call is not started again while it is out, until a minute after it started; each time it is still out by then, the wait doubles, up to half an hour. An answer that comes after the 15 s is read in the next round, which then does not wait for the next call of a session that took that long. The list and each task window make their own calls. Files that do not read in a round, such as a session file that Claude Code is rewriting, and a terminal that `hc get` does not answer, leave the last state in place, and a failed round never stops the reloads. A terminal that runs claude without a status shows the state of its session, and done, as Herdr marks its own agents, from the end of a turn while another terminal is shown until it is shown. A shell window runs `hc run --bg --no-parent --rm [--on <machine>] -- sh -c <script> <output>`, a `tail -f` whose ctrl-c trap and the Stop button kill the processes that write the output, which the machine finds with `lsof`, or through `/proc` without it.

  They read files of the open folders with `readTextFile` and watch them with `watchFolder`. Nothing reaches the network beyond SSH to your own machines.
- **Art**: Nerd Font glyphs (MesloLGS NF); the shipped SVGs `mods/pane/close.svg` and `mods/workspace-chrome/*.svg`; the window-button SVGs in `tui-tabs`.

## Watch out

- Write a new mod's `mod.json` (`"place": "none"`) before its `main.js`. A folder the app sees without one is docked into the shown layout as a 320 px block.
- `MouseMoveEvent.bounds` is `{x, y, width, height}`; `bounds.size.width` throws and breaks tab drag silently.
- `flex_shrink()` needs an argument; use `flex_shrink_1()`.
- With the theme's hover equal to popover, menu hovers are invisible; `hover` is `#323548` for that reason.
- The frame title must be drawn as two pieces of the top line, or the line strikes through it; both frames sit `ROW/2` (8.5 px) lower so their tops line up with the pane borders.
- The panel is hidden by default and its state lives in `layouts/.state/`. A restart that drops that file hides it, which is why the tab bar has the `«`/`»` button.
- The app draws text with thicker strokes than iTerm2, so the fonts look heavier than the TUI.
- The app has no cursor-shape setting, and herdr-core doesn't keep a shape a program set across a restart of the app. A shell that wants a bar cursor sends `ESC [ 5 q` itself.
- The editor and app detection is for macOS. Other systems get Preview, the terminal editors and the Herdr entries.
- Search draws at most about 600 rows, 2,000 lines and 50 per file.

## Done when

- `herdr-app check` passes for each of the seven mods, and `layout.switch {name: "herdr-tui"}` shows the tab bar as flat cells numbered `1`, `2`, … with the focused one purple.
- Dragging a tab shows the accent bar between tabs, and letting go moves the tab there.
- cmd-e opens the sidebar with the "Sidebar" frame title. cmd-shift-e focuses it (the frame turns purple), and a second press returns to the pane.
- With "Sidebar keys" at "cmd-e focuses", cmd-e focuses the sidebar and cmd-shift-e shows or hides it.
- ↑ from the first tree row selects the root name. f on it opens the folder in Finder, and a right-click on it lists the installed apps, each with its key.
- Typing in Search lists matches grouped by file, and a click opens that line in the chosen editor.
- The git icon shows Changes in the same frame, and the folder icon goes back to the tree.
- Right-clicking a tab or a space shows a menu with a single highlight that follows both pointer and arrows.
