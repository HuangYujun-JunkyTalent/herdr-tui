// Modified from the mod `agents` 0.1.12 shipped with the Herdr app, under the Apache License 2.0.
// Agents in grouped or priority views; parents take their most urgent sub-agent's place.
// A viewed done agent stays in Done until left.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { agents, terminals, panes, machines, focused, spaces, run, exec, notify, nextCommand, theme, settings, shared, setShared, setAgentOrder, openOverlay, closeOverlay, props, window, layout, layoutOptions } from "herdr";

// "Panel text" sets the size of the text in px, and the sizes of the mod in px grow with it from 13.
const panelTextScale = () => Number(layoutOptions().ui_text ?? 13) / 13 || 1;
const scaled = (px) => Math.round(px * panelTextScale() * 4) / 4;
// "Density" is a percentage that shortens rows, padding above and below, and the line height of the text.
// A row stays at least 18 px before the scale of the text, and a line at least 1.1 times its text,
// so that a line still fits. GPUI's own line height is 1.618 times the text.
const density = () => Math.min(1, Number(layoutOptions().density ?? 100) / 100 || 1);
const spaced = (px) => scaled(Math.max(px * density(), Math.min(px, 18)));
const padded = (px) => scaled(px * density());
const lineHeight = () => Math.max(1.1, 1.618 * density());

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  const wasNarrow = (width ?? Infinity) < 160;
  if (!wasNarrow) setShared("sidebar.width", width);
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !wasNarrow);
  run("layout.resize", { id: "sidebar", px: wasNarrow ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44 });
}

const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();

function lead(tab, all = panes()) {
  const mine = all.filter(p => p.tab === tab.id && p.terminal);
  return mine.find(p => p.program?.agent) ?? mine.find(p => p.focused) ?? mine[0];
}

function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  const telling = live && live !== prog && !/^[~/]|^[A-Za-z]:\\/.test(live) && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}
const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the news.
const kidStatus = (k, listed) => {
  const s = listed.get(k.address) ?? k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};

// Claude Code runs its subagents and background shells inside its own process, so
// herdr-core never sees them; its files do. The pid in the terminal names the session
// (~/.claude/sessions/<pid>.json), the session's folder holds a meta.json per subagent,
// and its transcript records each background shell, monitor and workflow and the notice of its end,
// or the result of the TaskStop that stopped it, which gets no notice. A monitor's call and its
// result (`taskId`) are separate lines, and its events are notices without a status. Its result
// names no output file, so the script prints the folder that Claude Code uses by default (the O line).
// A workflow's agents sit in a folder of its run, whose journal records each one's start
// (S lines, whole) and its result or failure (E lines, cut to the agent's id: a result is long).
// A terminal switched to another session with the arrow keys shows the job it names in
// parkedJobId, which a live background process of Claude Code holds as its jobId.
// The first sessionId of a session file is the session it runs. The ones after it, in formerNames, are
// sessions that the process ran before.
// The transcript's copies of the system prompt name the same words, and are left out.
// A queued notice also comes with two copies that Claude Code renders for the model, and the sed drops them,
// because they are as long as the rest of the line.
// A session file without its session, as in the middle of a rewrite, prints "?". The lines go
// out with printf, because the echo of macOS's sh turns a JSON \n into a line break.
const CC_SCRIPT = `
s=$(cat "$HOME/.claude/sessions/$1.json" 2>/dev/null) || exit 0
job=$(printf '%s' "$s" | sed -n 's/.*"parkedJobId":"\\([^"]*\\)".*/\\1/p')
if [ -n "$job" ]; then
  for f in "$HOME"/.claude/sessions/*.json; do
    grep -q "\\"jobId\\":\\"$job\\"" "$f" 2>/dev/null && kill -0 "$(basename "$f" .json)" 2>/dev/null && { s=$(cat "$f"); break; }
  done
fi
id=$(printf '%s' "$s" | grep -o '"sessionId":"[^"]*"' | sed -n '1s/"sessionId":"\\(.*\\)"/\\1/p')
[ -n "$id" ] || { echo "?"; exit 0; }
for t in "$HOME"/.claude/projects/*/"$id".jsonl; do [ -f "$t" ] && break; done
[ -f "$t" ] || exit 0
printf 'P %s\\n' "$s"
echo "T $t"
echo "O /tmp/claude-$(id -u)/$(basename "$(dirname "$t")")/$id/tasks"
for m in "\${t%.jsonl}"/subagents/*.meta.json; do
  [ -f "$m" ] || continue
  printf 'M %s %s %s\\n' "$(date -r "\${m%.meta.json}.jsonl" +%s 2>/dev/null || echo 0)" "$(basename "$m" .meta.json)" "$(tr -d '\\n' < "$m")"
done
for j in "\${t%.jsonl}"/subagents/workflows/*/journal.jsonl; do
  [ -f "$j" ] || continue
  r=$(basename "$(dirname "$j")")
  grep '^{"type":"started"' "$j" | sed "s/^/S $r /"
  sed -nE 's/^\\{"type":"(result|failed)",("key":"[^"]*",)?"agentId":"([^"]*)".*/E '"$r"' \\1 \\3/p' "$j"
done
grep -F -e '"run_in_background":true' -e '"backgroundTaskId"' -e '"local_workflow"' -e '<task-notification>' -e 'Successfully stopped task' -e '"name":"Monitor","input"' -e '"toolUseResult":{"taskId"' "$t" | grep '^{"parentUuid"' |
  grep -v -E '^\\{"parentUuid":[^,]*,"isSidechain":[a-z]*,"attachment":\\{"type":"prompt_snapshot"' |
  sed -E 's/,"rendered":\\[.*\\],"renderedRole"/,"renderedRole"/'
exit 0
`;
// Claude Code's word for how a task ended, as the list's status words.
const CC_STATUS = { running: "working", completed: "done", failed: "blocked", killed: "idle", expired: "idle", gone: "idle" };
// The glyph of each kind of task, ◇ for a subagent.
const GLYPH = { shell: "$", monitor: "◎", workflow: "◈" };
// Claude Code's word for the state of a session, as the list's status words ("shell": the
// turn ended with a background shell still running).
const SESSION_STATUS = { busy: "working", waiting: "blocked", idle: "idle", shell: "idle" };
const CC_RECENT = 30 * 60000;
const CC_MAX = 8;

const tag = (text, name) => text.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1];
const textOf = (content) => typeof content === "string" ? content : (content ?? []).map((c) => c.text ?? "").join("");

// The session's state and its tasks, running first, then the ones that ended in the last half hour.
// `on`: the machine of the agent, null for this one. Each machine runs the same script itself.
// Undefined when the files could not be read this time, such as a session file caught in the
// middle of a rewrite, so that the caller keeps what it had; null when the terminal has no session.
async function ccTasks(pid, on = null) {
  const r = await exec("sh", ["-c", CC_SCRIPT, "sh", String(pid)], { on, timeout: 10000 }).catch(() => null);
  // A run that failed or was cut off by the timeout exits other than 0.
  if (!r || r.code !== 0 || r.stdout.startsWith("?")) return undefined;
  if (!r.stdout) return null;
  let session = null, transcript = null, tasksDir = null;
  const metas = [], commands = new Map(), launched = new Map(), notes = new Map(), stops = new Map();
  // Each monitor's call by tool use, its result by task id, and the tally of its events by task id.
  const monitorUses = new Map(), monitorResults = new Map(), events = new Map();
  // Each workflow by task id, and each run's agents by agent id, in the order they started.
  const flows = new Map(), runs = new Map();
  const runOf = (id) => runs.get(id) ?? runs.set(id, new Map()).get(id);
  // A line that does not read, such as one Claude Code is still writing, is skipped.
  for (const line of r.stdout.split("\n")) try {
    if (line.startsWith("P ")) session = JSON.parse(line.slice(2));
    else if (line.startsWith("T ")) transcript = line.slice(2);
    else if (line.startsWith("O ")) tasksDir = line.slice(2);
    else if (line.startsWith("M ")) {
      const [, at, name, ...meta] = line.split(" ");
      metas.push({ id: name.replace(/^agent-/, ""), at: Number(at) * 1000, ...JSON.parse(meta.join(" ")) });
    } else if (line.startsWith("S ")) {
      const [, id, ...rest] = line.split(" ");
      const s = JSON.parse(rest.join(" "));
      runOf(id).set(s.agentId, { label: s.label, phase: s.phase, end: null });
    } else if (line.startsWith("E ")) {
      const [, id, end, agent] = line.split(" ");
      const a = runOf(id).get(agent);
      if (a) a.end = end;
    } else if (line.startsWith("{")) {
      const e = JSON.parse(line);
      const at = Date.parse(e.timestamp);
      const content = e.message?.content;
      for (const c of Array.isArray(content) ? content : []) {
        if (c.type === "tool_use" && c.input?.run_in_background) commands.set(c.id, { command: c.input.command, label: c.input.description, at });
        if (c.type === "tool_use" && c.name === "Monitor") monitorUses.set(c.id, { command: c.input?.command, label: c.input?.description, at });
      }
      const res = e.toolUseResult;
      if (res?.backgroundTaskId) launched.set(res.backgroundTaskId, { use: content?.[0]?.tool_use_id, output: textOf(content?.[0]?.content).match(/written to: (\S+?\.output)/)?.[1], at });
      if (res?.taskId && "timeoutMs" in res) monitorResults.set(res.taskId, { use: content?.[0]?.tool_use_id, timeoutMs: res.timeoutMs, persistent: Boolean(res.persistent), at });
      if (res?.taskType === "local_workflow" && res.taskId) flows.set(res.taskId, { run: res.runId, name: res.workflowName || res.summary, summary: res.summary, at });
      if (res?.task_id && String(res.message).startsWith("Successfully stopped task")) stops.set(res.task_id, at);
      // A notice comes as a user message between turns, and as a queued attachment during one,
      // and one message may hold several.
      const text = textOf(content) || textOf(e.attachment?.prompt);
      for (const note of text.match(/<task-notification>[\s\S]*?<\/task-notification>/g) ?? []) {
        const id = tag(note, "task-id"), event = tag(note, "event"), status = tag(note, "status");
        // A monitor's output comes as events: each in a notice without a status while the monitor runs,
        // and the last one beside the status of the notice that ends it. The event that says the monitor expired ends it.
        if (event != null) {
          const tally = events.get(id) ?? { count: 0 };
          if (status == null && event.startsWith("[Monitor expired after ")) tally.expired = { at, summary: event };
          else tally.count += 1;
          events.set(id, tally);
        }
        if (status != null || event == null) notes.set(id, { status, summary: tag(note, "summary"), output: tag(note, "output-file"), at });
      }
    }
  } catch {}
  // The session file names the session, so without it the rest is not known to be this session's.
  if (!session) return undefined;
  if (!transcript) return null;
  const dir = transcript.replace(/\.jsonl$/, "");
  // How a task ended: the word of its notice (completed without one), else killed when TaskStop stopped it or the user
  // did, else expired when it was a monitor whose time ran out, else completed when its session marked it finished,
  // else gone when it started before this process (it died with the old one), else running. The transcript holds a
  // notice once Claude Code has taken it in, so a notice, a stop by the session or an expiry is also its delivery.
  const endOf = (id, at, { finished = false, stopped = false } = {}) => {
    const n = notes.get(id), stop = stops.get(id) ?? (stopped ? at : null), expiry = events.get(id)?.expired;
    const state = n ? n.status ?? "completed" : (stop != null ? "killed" : expiry ? "expired" : finished ? "completed" : at < (session.startedAt ?? 0) ? "gone" : "running");
    return { state, ended: n?.at ?? stop ?? expiry?.at ?? (finished ? at : null), summary: n?.summary ?? expiry?.summary, delivered: Boolean(n) || stop != null || Boolean(expiry) };
  };
  const shells = [...launched].map(([id, l]) => {
    const c = commands.get(l.use) ?? {};
    return { kind: "shell", id, label: c.label || c.command || id, command: c.command, output: notes.get(id)?.output ?? l.output, started: c.at ?? l.at, ...endOf(id, l.at) };
  });
  // The folder of the output files: the one that the result of the latest background shell names, else the default
  // folder of the O line, which misses a folder that CLAUDE_CODE_TMPDIR moved.
  const outputDir = [...launched.values()].map((l) => l.output?.replace(/\/[^/]*$/, "")).filter(Boolean).at(-1) ?? tasksDir;
  // A monitor, with the count of its events and the time it expires, which is null for a persistent one.
  const monitors = [...monitorResults].map(([id, w]) => {
    const c = monitorUses.get(w.use) ?? {};
    const started = c.at ?? w.at;
    return {
      kind: "monitor", id, label: c.label || c.command || id, command: c.command, started,
      expires: w.persistent ? null : started + w.timeoutMs, events: events.get(id)?.count ?? 0,
      output: notes.get(id)?.output ?? (outputDir && `${outputDir}/${id}.output`), ...endOf(id, w.at),
    };
  });
  // A subagent the user stopped is marked so, and gets neither "finished" nor a notice. Older
  // versions of Claude Code mark no subagent "finished", and its notice ends it. A subagent in
  // the foreground hands its result back as it finishes. Its time is that of its transcript.
  const subagents = metas.map((m) => {
    const end = endOf(m.id, m.at, { finished: Boolean(m.finished), stopped: Boolean(m.stoppedByUser) });
    return { kind: "agent", id: m.id, label: m.description || m.agentType || m.id, type: m.agentType, transcript: `${dir}/subagents/agent-${m.id}.jsonl`, ...end, delivered: end.delivered || m.requestShape !== "background" };
  });
  // A workflow, with its agents under it: running first, then the latest to end. An agent with
  // no end in the journal ended with its workflow, unless the workflow still runs.
  const workflows = [...flows].map(([id, f]) => {
    const end = endOf(id, f.at), { state } = end;
    const agents = [...runOf(f.run)].map(([aid, a]) => ({
      kind: "agent", id: aid, label: a.label || aid, phase: a.phase, workflow: f.name, on,
      transcript: `${dir}/subagents/workflows/${f.run}/agent-${aid}.jsonl`,
      state: { result: "completed", failed: "failed" }[a.end] ?? (state === "completed" ? "killed" : state),
    }));
    const done = agents.filter((a) => a.state === "completed").length;
    return {
      kind: "workflow", id, label: f.name || id, started: f.at, ...end, summary: end.summary ?? f.summary,
      count: `${done}/${agents.length}`,
      agents: [...agents.filter((a) => a.state === "running"), ...agents.filter((a) => a.state !== "running").reverse()],
    };
  });
  const tasks = [...subagents, ...shells, ...monitors, ...workflows]
    .map((x) => ({ ...x, on }))
    .sort((x, y) => (y.state === "running") - (x.state === "running") || (y.ended ?? y.started ?? 0) - (x.ended ?? x.started ?? 0));
  return { status: SESSION_STATUS[session.status] ?? null, tasks };
}

// A workflow's key in the set of folded rows, beside the agents' addresses.
const foldKey = (c) => `wf-${c.id}`;
// A task window's key, in the shared list of task windows and in the resize and close values.
const taskKey = (id) => `cc-${id}`;

// A monitor's tooltip: its command, its count of events and, while it runs, when it expires.
const monitorTip = (c) => {
  const until = c.state !== "running" ? "" : c.expires ? ` · expires ${new Date(c.expires).toLocaleTimeString()}` : " · no timeout";
  return `monitor: ${c.command ?? c.label} · ${c.events} ${c.events === 1 ? "event" : "events"}${until}`;
};

// A task leaves the list once its session has the result; a failed one stays until opened.
const listed = (x, seen, now) =>
  x.state === "running" ||
  (x.state !== "gone" && !x.delivered && now - (x.ended ?? 0) < CC_RECENT) ||
  (x.state === "failed" && !seen.has(x.id) && now - (x.ended ?? 0) < CC_RECENT);

// Kills the processes that write a shell's output file: the shell Claude Code started and its children.
// The machine finds them with lsof, or, without it, through the output and error links in /proc.
const STOP_SCRIPT = `if command -v lsof >/dev/null 2>&1; then lsof -F pa -- "$1" 2>/dev/null | awk '/^p/{p=substr($0,2)} /^a[wu]/{print p}'; else for d in /proc/[0-9]*; do for fd in "$d/fd/1" "$d/fd/2"; do [ "$(readlink "$fd" 2>/dev/null)" = "$1" ] && echo "\${d#/proc/}"; done; done; fi | sort -u | xargs kill 2>/dev/null; true`;
// What a shell's window runs: the output as it grows, and ctrl-c stops the shell itself.
// The tail runs in the background, where the shell ignores ctrl-c for it, so the trap ends it.
const VIEW_SCRIPT = `f=$1
stop() { ${STOP_SCRIPT}; }
trap 'stop "$f"; kill $t 2>/dev/null; printf "\\nStopped.\\n"; exit 130' INT
tail -n +1 -f "$1" & t=$!
wait $t`;
// What a monitor's window runs: its events as they come, with -F because Claude Code may create the
// file at the first event. The window has no Stop, because STOP_SCRIPT kills the processes that hold
// the output file open, and between events no process does. Ctrl-c ends only this terminal.
const MONITOR_VIEW_SCRIPT = `exec tail -n +1 -F "$1"`;

// Whether a task window closes by itself: when its task ends, and when another tab is chosen.
const CLOSES = [
  { id: "close-on-end", label: "When the task ends" },
  { id: "close-on-leave", label: "When I leave the tab" },
];
const closes = (id) => shared(`tui-agents.${id}`) ?? true;

// A title wider than its room turns round in it, one character every 180 ms: each frame
// is the title rotated by one, and the box cuts it to its width. The room is guessed from
// the window's width, less the bar's other parts, at 7.5 px a character of the 12.5 px font.
const charPx = () => scaled(7.5);
// The bar's width besides the title: icons, Stop, the state and ×.
const barPx = (task) => (task.kind === "shell" && task.state === "running" ? 350 : 220);
function scrolling(el, text, roomPx) {
  if (text.length * charPx() <= roomPx) return el.child(text);
  const loop = `${text}     `;
  return el.frames([...loop].map((_, i) => loop.slice(i) + loop.slice(0, i)), 180);
}

// Failed tasks that were opened or stopped, which then leave the list. Shared, because the
// bar over the terminal of a shell or a monitor is another copy of this mod.
const seenTasks = () => new Set(shared("tui-agents.seen-tasks") ?? []);
function markSeen(id) {
  const seen = seenTasks();
  if (!seen.has(id)) setShared("tui-agents.seen-tasks", [...seen, id].slice(-200));
}

// Opens, or reopens in place at another size, a task's window, and records it in the shared
// list of open task windows, newest last, which the close key takes from.
function showTaskWindow(shown) {
  // Each opening has its own number, so the copy it replaces knows it is no longer the window.
  const task = { ...shown, opening: Date.now() };
  const { width, height, terminal } = task;
  const key = taskKey(task.id);
  const overlay = openOverlay(terminal
    ? { kind: "window", key, width, height, layout: { type: "column", children: [
        { type: "block", size: { px: 28 }, content: { mod: "tui-agents-list", props: { task } } },
        { type: "block", content: { terminal } },
      ] } }
    : { mod: "tui-agents-list", kind: "window", key, width, height, props: { task } });
  const open = (shared("tui-agents.task-windows") ?? []).filter((w) => w.key !== key);
  setShared("tui-agents.task-windows", [...open, { key, overlay, terminal: terminal ?? null, task }]);
}

function forgetTaskWindow(key) {
  const open = shared("tui-agents.task-windows") ?? [];
  if (open.some((w) => w.key === key)) setShared("tui-agents.task-windows", open.filter((w) => w.key !== key));
}

// The machine of an address (`vps/t7`), null for this one.
const machineOf = (address) => (address.includes("/") ? address.split("/")[0] : null);

// The program in the foreground of a terminal ({pid, name, argv, cwd}), on whichever machine it runs:
// null when the terminal shows none, and undefined when `hc get` gave no answer, so that the caller keeps what it had.
async function foreground(address) {
  const r = await exec("hc", ["get", address], { timeout: 10000 }).catch(() => null);
  if (r?.code !== 0) return undefined;
  try { return JSON.parse(r.stdout)?.foreground ?? null; } catch { return undefined; }
}

const ASK_LIMIT = 15000;
const ASK_AGAIN = 60000;
const ASK_AGAIN_MAX = 30 * 60000;
// The answer of `call()`, or undefined when the call is still out 15 s after it started, because
// the 10 s timeout of exec does not always end its call. `asking` holds the calls of one copy of
// this mod by what they ask, because the timer of a limit belongs to the copy that set it and stops
// when that copy closes. While a call of `key` is out, answerOf waits for that call instead of
// starting another, so that the list starts no new call in each round while one never settles.
// Once the call is past its limit, answerOf gives undefined at once. A minute after a call started,
// answerOf starts the next call of its key, and each time the earlier call is still out by then,
// the wait doubles, up to half an hour. An answer that comes after its limit is kept, and the next
// time answerOf runs for that key, it gives that answer and starts the next call. When the late call
// took longer than the limit, answerOf does not wait for the next call either.
function answerOf(cx, asking, key, call) {
  const out = asking.get(key);
  if (out?.late) {
    asking.delete(key);
    const next = startCall(cx, asking, key, call, ASK_AGAIN);
    next.waitedFor = !out.late.slow;
    return Promise.resolve(out.late.answer);
  }
  const current = !out || Date.now() - out.at > out.askAgainAfter
    ? startCall(cx, asking, key, call, out ? Math.min(2 * out.askAgainAfter, ASK_AGAIN_MAX) : ASK_AGAIN)
    : out;
  return current.waitedFor ? Promise.race([current.answer, current.limit]) : Promise.resolve(undefined);
}

// Starts `call()` as the call of `key` in `asking`, which answerOf waits for until 15 s after its start.
function startCall(cx, asking, key, call, askAgainAfter) {
  const out = { answer: call(), at: Date.now(), askAgainAfter, waitedFor: true, late: null };
  out.limit = new Promise((resolve) => {
    out.timer = cx.timer.after(ASK_LIMIT, () => { out.waitedFor = false; resolve(undefined); });
  });
  const settle = (answer) => {
    out.timer.cancel();
    if (asking.get(key) !== out) return;
    if (out.waitedFor) asking.delete(key);
    else out.late = { answer, slow: Date.now() - out.at > ASK_LIMIT };
  };
  out.answer.then(settle, () => settle(undefined));
  asking.set(key, out);
  return out;
}

// Claude Code clears its status when the person switches to another of its sessions with the
// arrow keys, and reports none on the way back until its next turn, so agents() drops it.
// Such a terminal, still running claude, comes back as an agent, in its space's place, with
// the state of the session it shows (`statusOf`), idle until that is known.
// Herdr marks its own agents done when a turn ends unseen; `quietStatus` does the same for these.
function withQuiet(list, quiet, statusOf = () => null) {
  if (!quiet.size) return list;
  const known = new Set(list.map((a) => a.address));
  const all = spaces();
  const program = list.find((a) => a.app === "claude-code")?.program;
  const out = [...list];
  const pins = new Map();
  for (const t of terminals()) if (!pins.has(t.address)) pins.set(t.address, Boolean(t.labels?.["herdr.pinned"]));
  for (const p of panes()) {
    if (!p.terminal || known.has(p.terminal) || !quiet.has(p.terminal)) continue;
    const space = all.find((s) => s.tabs.some((t) => t.id === p.tab));
    const tab = space?.tabs.find((t) => t.id === p.tab);
    const pinned = pins.get(p.terminal) ?? false;
    const a = {
      address: p.terminal, pane: p.pane, space: space?.id, space_name: space?.name ?? "", tab: p.tab,
      tab_index: tab?.index ?? 0, tab_name: tab?.name ?? "", status: statusOf(p.terminal) ?? "idle", app: "claude-code",
      program: p.program?.agent ? p.program : program ?? p.program, title: p.title, seq: 0, pinned, focused: p.focused,
    };
    // Before the first agent of a later tab in its space, else after the space's last agent.
    const later = out.findIndex((b) => b.space === a.space && b.tab_index > a.tab_index);
    const last = out.findLastIndex((b) => b.space === a.space);
    out.splice(later >= 0 ? later : last >= 0 ? last + 1 : out.length, 0, a);
  }
  return out;
}

// A subagent's steps from the tail of its transcript: what it said and the tools it called.
function agentSteps(text) {
  const steps = [];
  for (const line of text.split("\n")) {
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (e.type !== "assistant") continue;
    for (const c of e.message?.content ?? []) {
      if (c.type === "text" && c.text.trim()) steps.push(`› ${c.text.trim().replace(/\s+/g, " ")}`);
      if (c.type === "tool_use") {
        const i = c.input ?? {};
        steps.push(`⏺ ${c.name}(${String(i.description ?? i.command ?? i.file_path ?? i.pattern ?? i.url ?? i.query ?? "").replace(/\s+/g, " ")})`);
      }
    }
  }
  return steps;
}

const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
];
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];
const SECTION = { 4: "blocked", 3: "Done", 2: "Working", 1: "Idle" };
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// How an agent row lays out its text: "two" lines, or one line that "wrap"s.
const ROWS = [{ id: "two", label: "Two lines" }, { id: "wrap", label: "One line, wrapped" }];
const rowStyle = () => (ROWS.some(r => r.id === shared("tui-agents.rows")) ? shared("tui-agents.rows") : "two");

// The agent's icon from the app's program table: a one-color glyph or a picture.
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

// Agent address -> helpers folded (true) or shown (false), as the person last chose, kept across
// restarts. Read fresh each time: several copies of this mod share the store.
function helperChoices() {
  try {
    const value = JSON.parse(localStorage.getItem("helpers.folded") ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

// The attention level of each agent, 1 first to 9, by address, and the order its agents were dragged into.
// In the Priority sort, the Idle section lists its agents by level, then in that order, then by the time
// their state last changed. Shared values, so that every copy of this mod re-renders when they change.
const LEVELS = 9;
// The band of the agents without a level, after the numbered ones.
const UNLEVELED = LEVELS + 1;
function levels() {
  const value = shared("tui-agents.attention");
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
const levelOf = (address) => {
  const n = levels()[address];
  return Number.isInteger(n) && n >= 1 && n <= LEVELS ? n : 0;
};
const bandOf = (address) => levelOf(address) || UNLEVELED;
function setLevel(address, n) {
  const value = { ...levels() };
  if (n) value[address] = n;
  else delete value[address];
  setShared("tui-agents.attention", value);
}
const listOf = (key) => {
  const value = shared(key);
  return Array.isArray(value) ? value : [];
};
// Keeps the new order of the idle agents in the places they held in the stored order, so that an
// agent that is working now keeps its place among them for when it is idle again. The pinned agents
// keep theirs in "tui-agents.pinned-order" the same way, for an agent whose machine is away.
function reorder(idle, key = "tui-agents.attention-order") {
  const shown = new Set(idle);
  const out = [];
  let i = 0;
  for (const address of listOf(key)) {
    if (!shown.has(address)) out.push(address);
    else if (i < idle.length) out.push(idle[i++]);
  }
  setShared(key, [...out, ...idle.slice(i)]);
}

// Forgets the level and the place of each terminal of this computer that is gone, because a
// new terminal may get its address. Terminals on other machines are kept while those are away.
function forgetGone(all) {
  const here = new Set(all.map((t) => t.address).filter((x) => !machineOf(x)));
  if (!here.size) return;
  const gone = (x) => !machineOf(x) && !here.has(x);
  const value = levels();
  if (Object.keys(value).some(gone)) setShared("tui-agents.attention", Object.fromEntries(Object.entries(value).filter(([x]) => !gone(x))));
  const order = listOf("tui-agents.attention-order");
  if (order.some(gone)) setShared("tui-agents.attention-order", order.filter((x) => !gone(x)));
  // A pinned place goes with its terminal, and with its pin, so that a new pin comes last.
  const unpinned = new Set(all.filter((t) => !t.labels?.["herdr.pinned"]).map((t) => t.address));
  const pinOrder = listOf("tui-agents.pinned-order");
  if (pinOrder.some((x) => gone(x) || unpinned.has(x))) setShared("tui-agents.pinned-order", pinOrder.filter((x) => !gone(x) && !unpinned.has(x)));
}

export default class Agents extends View {
  // An agent's subagents, shells, monitors and workflows are folded by the person's own choice,
  // else by the option "Helpers".
  helpersFolded(address) {
    return helperChoices()[address] ?? layoutOptions().helpers === "folded";
  }

  toggleHelpers(address) {
    const choices = helperChoices();
    choices[address] = !this.helpersFolded(address);
    localStorage.setItem("helpers.folded", JSON.stringify(choices));
  }

  init(_props, cx) {
    if (props()?.sortMenu || props()?.attention) return;
    if (props()?.task) return this.watchTask(cx);
    this.folded = new Set();
    // A resize asked for before this copy started is not done again.
    this.resized = shared("tui-agents.resize")?.n;
    // Each Claude Code agent's session state, subagents, background shells, monitors and workflows, by address.
    this.cc = new Map();
    // The quiet terminals whose turn ended unseen.
    this.unseen = new Set();
    // The calls of this copy still out (`answerOf`).
    this.asking = new Map();
    cx.spawn(async () => {
      for (;;) {
        const c = await nextCommand();
        if (c === "close-task") this.closeNewestTaskWindow();
        if (c === "grow-task") this.resizeTaskWindow(null, 1.15);
        if (c === "shrink-task") this.resizeTaskWindow(null, 1 / 1.15);
      }
    });
    // The files are read again when Herdr's live data changes (`wakeOnChange`), and every
    // 3 s only while something can change in them unseen (`watching`).
    cx.spawn(async (cx) => {
      for (;;) {
        this.dirty = false;
        // An error in one round must not end the loop, or every state shown stays as it was.
        // A call still out after 15 s counts as unread, so every round ends (`answerOf`).
        if (await this.loadCc(cx).catch(() => false)) cx.notify();
        // A change seen during the reload is read at once.
        if (this.dirty) continue;
        const change = new Promise((resolve) => { this.wake = resolve; });
        await (this.watching() ? Promise.race([change, cx.sleep(3000)]) : change);
      }
    });
    // Each agent's last state and when it changed (ms), kept across restarts.
    this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}");
    this.pendingPins = JSON.parse(localStorage.getItem("pins") ?? "[]");
    if (!this.pendingPins.length) localStorage.removeItem("pins");
    this.migratingPins = new Set();
    cx.timer.every(30000, (cx) => cx.notify());
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    // Gone and old: the list alone is empty right after a start.
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  // Keep offline pins until their terminal returns, and keep each pending until
  // core echoes the label so a failed write doesn't erase the old pin.
  migratePins(all) {
    if (!this.pendingPins.length) return;
    const listed = new Map(all.filter((t) => t.state === "live").map((t) => [t.address, t]));
    const pending = this.pendingPins.filter((address) => {
      const terminal = listed.get(address);
      if (!terminal) return true;
      if (terminal.labels?.["herdr.pinned"]) return false;
      if (!this.migratingPins.has(address)) {
        this.migratingPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length === this.pendingPins.length) return;
    this.pendingPins = pending;
    if (pending.length) localStorage.setItem("pins", JSON.stringify(pending));
    else localStorage.removeItem("pins");
  }

  // The popup of a right-click on an agent: its attention level, 1 to 9, or none, shown as "–",
  // and below it "Close tab", which closes the agent's tab.
  attentionMenu(t) {
    const address = props().attention;
    const on = levelOf(address);
    const chip = (n) => div()
      .id(`level-${n}`)
      .size(scaled(20))
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(4)
      .text_color(n === on ? t.foreground : t.muted)
      .when(n === on, (el) => el.bg(t.selected))
      .hover((el) => el.bg(t.hover).text_color(t.foreground))
      .on_click(() => {
        setLevel(address, n);
        closeOverlay(props().overlay);
      })
      .child(n ? String(n) : "–");
    return v_flex()
      .w_full()
      .p(5)
      .gap(padded(4))
      .bg(t.popover)
      .text_size(scaled(12))
      .line_height(lineHeight())
      .child(div().px(3).text_size(scaled(11)).text_color(t.dim).child("Attention, 1 first"))
      .child(h_flex().gap(2).children([...Array.from({ length: LEVELS }, (_, i) => i + 1), 0].map(chip)))
      .child(div().px(3).text_size(scaled(10.5)).text_color(t.dim).child("Orders Idle. Drag idle rows to place them."))
      .when(Boolean(props().tab), (el) => el
        .child(div().mx(3).h(1).bg(t.border))
        .child(h_flex()
          .id("close-tab")
          .h(spaced(28))
          .px(3)
          .gap(9)
          .rounded(4)
          .items_center()
          .text_color(t.foreground)
          .hover((row) => row.bg(t.hover))
          .on_click(() => {
            closeOverlay(props().overlay);
            run("tab.close", { id: props().tab });
          })
          .child(svg("mods/workspace-chrome/x.svg").size(scaled(14)).flex_none().text_color(t.muted))
          .child("Close tab")));
  }

  // A quiet terminal's state: done from the end of a turn until it is shown, else its session's.
  quietStatus(address) {
    const status = this.cc.get(address)?.status;
    if (status !== "idle") this.unseen.delete(address);
    if (!this.unseen.has(address)) return status;
    // The first render that shows it still says done, so that hold() keeps it in Done until left.
    if (focused()?.terminal === address) this.unseen.delete(address);
    return "done";
  }

  since(a) {
    return this.changed[a.address]?.at ?? 0;
  }

  // Something in Claude Code's files can change without a change in Herdr's live data: an
  // agent at work starts and ends tasks, a task runs, and a quiet terminal reports nothing.
  watching() {
    if (this.quiet?.size) return true;
    if (agents().some((a) => a.app === "claude-code" && a.status === "working")) return true;
    return [...this.cc.values()].some((c) => c.status === "working" || c.tasks.some((x) => x.state === "running"));
  }

  // Called on render: wakes the loop when the Claude Code agents, their states or the
  // terminals that report no status have changed.
  wakeOnChange(list) {
    const reporting = new Set(agents().map((a) => a.address));
    const key = [
      ...list.filter((a) => a.app === "claude-code").map((a) => `${a.address}:${a.status}`),
      ...panes().filter((p) => p.terminal && !reporting.has(p.terminal)).map((p) => p.terminal),
    ].join();
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.dirty = true;
    this.wake?.();
  }

  // Reloads the tasks of every Claude Code agent, here and on other machines; true when any changed.
  // The calls run together, and skip a machine that Herdr cannot reach, so none waits on another.
  async loadCc(cx) {
    let changed = false;
    const unreachable = new Set(machines().filter((m) => m.name && m.layout !== "ready").map((m) => m.name));
    const reachable = (address) => !unreachable.has(machineOf(address));
    const reporting = new Set(agents().map((a) => a.address));
    const open = panes().map((p) => p.terminal).filter(Boolean);
    // Terminals with a pane that report no status, but still run claude.
    const asked = open.filter((t) => !reporting.has(t) && reachable(t));
    const answers = new Map(await Promise.all(asked.map(async (t) => [t, await answerOf(cx, this.asking, `hc get ${t}`, () => foreground(t))])));
    // A quiet terminal that `hc get` did not answer stays quiet, and so does one on a machine that Herdr cannot reach, which is not asked.
    const staysQuiet = (t) => this.quiet?.has(t) && !reporting.has(t) && answers.get(t) === undefined;
    const quiet = new Set(open.filter((t) => answers.get(t)?.name === "claude" || staysQuiet(t)));
    if ([...quiet].join() !== [...(this.quiet ?? [])].join()) changed = true;
    this.quiet = quiet;
    for (const address of this.unseen) if (!quiet.has(address)) this.unseen.delete(address);
    const mine = withQuiet(agents(), quiet).filter((a) => a.app === "claude-code");
    const live = new Set(mine.map((a) => a.address));
    for (const addr of this.cc.keys()) if (!live.has(addr)) changed = this.cc.delete(addr);
    await Promise.all(mine.filter((a) => reachable(a.address)).map(async (a) => {
      const program = answers.has(a.address) ? answers.get(a.address) : await answerOf(cx, this.asking, `hc get ${a.address}`, () => foreground(a.address));
      // A terminal that `hc get` did not answer, and files that did not read this time, leave the last state in place.
      if (program === undefined) return;
      const pid = program?.pid ?? null;
      const on = machineOf(a.address);
      const read = pid ? await answerOf(cx, this.asking, `tasks ${on ?? ""}:${pid}`, () => ccTasks(pid, on)) : null;
      if (read === undefined) return;
      const { status = null, tasks = [] } = read ?? {};
      const old = this.cc.get(a.address);
      if (old && old.status === status && JSON.stringify(old.tasks) === JSON.stringify(tasks)) return;
      // A quiet terminal's turn that ends while another terminal is shown is done until shown.
      if (quiet.has(a.address) && old?.status && old.status !== "idle" && status === "idle" && focused()?.terminal !== a.address) this.unseen.add(a.address);
      this.cc.set(a.address, { pid, status, tasks });
      changed = true;
    }));
    return changed;
  }

  // A task's window, or the bar over the terminal of a shell or a monitor: it reloads the task while open,
  // and closes itself when the task ends or another tab is chosen, as the options say.
  watchTask(cx) {
    this.task = null;
    this.lines = [];
    // The calls of this copy still out (`answerOf`).
    this.asking = new Map();
    // A workflow's agent answers its workflow alone, so it takes no message.
    if (props().task.kind === "agent" && !props().task.workflow) {
      this.input = InputState.new({ placeholder: "Message to this subagent, through its session" });
    }
    cx.spawn(async (cx) => {
      const { pid, id, kind, terminal, on } = props().task;
      for (;;) {
        // A call still out after 15 s leaves the window as it was, as in the list (`answerOf`).
        const read = await answerOf(cx, this.asking, `tasks ${on ?? ""}:${pid}`, () => ccTasks(pid, on));
        const task = read?.tasks.flatMap((x) => [x, ...(x.agents ?? [])]).find((x) => x.id === id) ?? this.task;
        // Only an end seen while open closes it: a task opened after it ended stays to be read.
        if (task?.state === "running") this.sawRunning = true;
        if (this.sawRunning && task.state !== "running" && closes("close-on-end")) return this.close("the task ended");
        // The output of a shell or a monitor runs in its own terminal under the bar; the window shows the subagent's steps.
        const tail = !terminal && task?.transcript
          ? await answerOf(cx, this.asking, `tail ${on ?? ""}:${task.transcript}`, () => exec("tail", ["-n", "80", task.transcript], { on, timeout: 10000 }).catch(() => null))
          : null;
        this.task = task;
        if (kind === "agent" && tail !== undefined) this.lines = agentSteps(tail?.stdout ?? "").slice(-120);
        cx.notify();
        await cx.sleep(2000);
      }
    });
  }

  // Closes the window and ends the viewer's terminal with a hangup, which its ctrl-c trap
  // doesn't catch, so the task itself keeps running.
  // Why the last task window closed itself is kept in the shared value tui-agents.closed.
  close(reason) {
    // The runtime's final cleanup call comes here too; the list and the sort menu have no window.
    if (!props()?.task) return;
    if (this.closed) return;
    const mine = (shared("tui-agents.task-windows") ?? []).find((w) => w.key === taskKey(props().task.id));
    if (reason !== "×" && mine && mine.task.opening !== props().task.opening) return;
    this.closed = true;
    setShared("tui-agents.closed", { reason, key: taskKey(props().task.id), opening: props().task.opening, at: new Date().toISOString() });
    const { terminal, id } = props().task;
    forgetTaskWindow(taskKey(id));
    if (terminal) run("terminal.kill", { terminal });
    closeOverlay(props().overlay);
  }

  // Types the message into the parent Claude Code, which alone can reach its subagent.
  send(task) {
    const text = this.input.value().trim();
    if (!text) return;
    this.input.set_value("");
    this.note = "Sending…";
    // The reloaded task knows nothing of the list; the parent's address came with the click.
    const agent = props().task.agent;
    exec("hc", ["send", agent, `Send this message to your subagent "${task.label}" (agent id ${task.id}) with SendMessage: ${text}`])
      .then((r) => { this.note = r.code === 0 ? `Sent to ${agent}.` : r.stderr.trim() || "Not sent."; })
      .catch(() => { this.note = "Not sent: hc did not run."; });
  }

  stop(task) {
    markSeen(task.id);
    if (task.output) exec("sh", ["-c", STOP_SCRIPT, "sh", task.output], { on: task.on });
  }

  button(t, id, label, action) {
    return div()
      .id(id)
      .flex_none()
      .px(6)
      .text_size(scaled(11.5))
      .text_color(t.dim)
      .cursor_pointer()
      .hover((s) => s.text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        action();
      })
      .child(label);
  }

  taskBar(t, task) {
    const st = CC_STATUS[task.state] ?? "idle";
    // As wide as its window, not as its title: a longer title would push × out.
    return h_flex()
      .w_full()
      .overflow_hidden()
      .h(spaced(28))
      .px(10)
      .gap(8)
      .flex_none()
      .items_center()
      .bg(t.chrome)
      .border_b(1)
      .border_color(t[st] ?? t.border)
      .child(this.status(t, { status: st }))
      // Stop sits on the left, far from ×: closing the window leaves the task running.
      .when(task.kind === "shell" && task.state === "running", (el) => el
        .child(this.button(t, "stop", "■ Stop", () => this.stop(task)))
        .child(div().text_size(scaled(11)).text_color(t.dim).child("or ctrl-c")))
      .child(div().flex_none().text_size(scaled(11)).text_color(t.dim).child(GLYPH[task.kind] ?? "◇"))
      .child(scrolling(div().flex_1().min_w(0).overflow_hidden().whitespace_nowrap().text_size(scaled(12.5)).text_color(t.foreground),
        task.label, (props().task.width ?? 640) - barPx(task)))
      .child(div().flex_none().text_size(scaled(11)).text_color(t[st] ?? t.dim).child(task.state))
      .child(this.button(t, "smaller", "−", () => this.resize(1 / 1.15)))
      .child(this.button(t, "larger", "+", () => this.resize(1.15)))
      .child(this.button(t, "close", "×", () => this.close("×")));
  }

  taskWindow(t) {
    const task = this.task ?? props().task;
    // The tab shown when the window first drew; choosing another one closes it.
    this.tab ??= focused()?.tab;
    // A copy that a resize replaced draws once more; only the current window closes itself.
    if (closes("close-on-leave") && focused()?.tab && this.tab && focused().tab !== this.tab) {
      this.close(`left the tab ${this.tab} for ${focused().tab}`);
      return div();
    }
    if (props().task.terminal) return this.taskBar(t, task);
    const when = (ms) => (ms ? new Date(ms).toLocaleTimeString() : null);
    const facts = task.workflow
      ? [`agent of the workflow ${task.workflow}`, task.phase ? `phase ${task.phase}` : null]
      : [`subagent${task.type ? ` · ${task.type}` : ""}`, task.ended ? `ended ${when(task.ended)}` : null];
    const about = facts.filter(Boolean).join(" · ");
    return v_flex()
      .size_full()
      .bg(t.background)
      .child(this.taskBar(t, task))
      .child(v_flex()
        .px(10)
        .py(padded(6))
        .gap(2)
        .flex_none()
        .border_b(1)
        .border_color(t.border)
        .text_size(scaled(11))
        .text_color(t.dim)
        .child(div().child(about))
        .when(Boolean(task.summary), (el) => el.child(div().child(task.summary))))
      .child(v_flex()
        .id("task-output")
        .flex_1()
        .min_h(0)
        .px(10)
        .py(padded(6))
        .overflow_y_scrollbar()
        .font_family(settings().font_family ?? "MesloLGS NF")
        .text_size(scaled(11.5))
        .text_color(t.foreground)
        .when(this.lines.length === 0, (el) => el.child(div().text_color(t.dim).child(this.task ? "No steps yet." : "Loading…")))
        .children(this.lines.map((l) => div().whitespace_normal().child(l || " "))))
      .when(Boolean(this.input), (el) => el.child(v_flex()
        .px(10)
        .py(padded(6))
        .gap(4)
        .flex_none()
        .border_t(1)
        .border_color(t.border)
        .child(div()
          .id("message")
          .h(spaced(28))
          .px(8)
          .flex()
          .items_center()
          .border_1()
          .border_color(t.input)
          .bg(t.chrome)
          .cursor_text()
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_key_down((e) => { if (e.key === "enter") this.send(task); })
          .child(Input.new(this.input).h_full().w_full().text_size(scaled(12)).text_color(t.foreground)))
        .when(Boolean(this.note), (el) => el.child(div().text_size(scaled(11)).text_color(t.dim).child(this.note)))));
  }

  // A shell or a monitor opens as a terminal that follows its output, under a bar of this mod;
  // a subagent opens as this mod's window of its steps.
  async openTask(c, pid, agent) {
    const tab = focused()?.tab;
    markSeen(c.id);
    // Wide enough for the whole title when it fits within 1100 px; a longer one turns round.
    const width = Math.round(Math.min(1100, Math.max(c.kind === "agent" ? 640 : 720, c.label.length * charPx() + barPx(c) + 24)));
    const task = { ...c, pid, agent, tab, width, height: 440 };
    if (c.kind === "agent") return showTaskWindow(task);
    const where = c.on ? ["--on", c.on] : [];
    const script = c.kind === "monitor" ? MONITOR_VIEW_SCRIPT : VIEW_SCRIPT;
    const r = c.output ? await exec("hc", ["run", "--json", "--bg", "--no-parent", "--no-notify", "--rm", ...where, "--label", `tui-agents.task=${c.id}`, "--", "sh", "-c", script, "sh", c.output]).catch(() => null) : null;
    let terminal = null;
    try { terminal = JSON.parse(r?.stdout ?? "").address; } catch {}
    // A terminal on another machine is addressed as machine/tN.
    if (terminal && c.on && !terminal.includes("/")) terminal = `${c.on}/${terminal}`;
    if (!terminal) return notify({ title: `Could not open the ${c.kind}'s output`, body: r?.stderr || c.output || "Claude Code named no output file.", level: "error" });
    showTaskWindow({ ...task, terminal });
  }

  // The close key: the newest task window closes, and its task keeps running.
  closeNewestTaskWindow() {
    const open = shared("tui-agents.task-windows") ?? [];
    const last = open.at(-1);
    if (!last) return;
    setShared("tui-agents.task-windows", open.slice(0, -1));
    if (last.terminal) run("terminal.kill", { terminal: last.terminal });
    closeOverlay(last.overlay);
  }

  // Asks the list to resize this window: a window that reopens itself under its own key closes.
  resize(factor) {
    setShared("tui-agents.resize", { key: taskKey(props().task.id), factor, n: Date.now() });
  }

  // Opens a task window again under its key, larger or smaller by a factor: the open one is
  // replaced in its place. Closing it first loses the new one too.
  resizeTaskWindow(key, factor) {
    const open = shared("tui-agents.task-windows") ?? [];
    const w = key ? open.find((x) => x.key === key) : open.at(-1);
    if (!w) return;
    const { task } = w;
    showTaskWindow({ ...task, width: Math.round(Math.max(420, task.width * factor)), height: Math.round(Math.max(240, task.height * factor)) });
  }

  // The tree's connector lines in front of a row under an agent.
  treeLines(t, lines) {
    return lines.map(l => div().self_start().mt(-4).w(scaled(9)).h(scaled(17)).mr(4).flex_none()
      .when(Boolean(l), el => el.border_l(1.5).border_color(t.input))
      .when(l === "└" || l === "├", el => el.border_b(1.5).rounded_bl(6)));
  }

  ccRow(t, s) {
    const c = s.cc;
    const st = CC_STATUS[c.state] ?? "idle";
    return h_flex()
      .id(`cc-${c.id}`)
      .pl(39)
      .pr(8)
      .rounded(0)
      .h(spaced(26))
      .flex_none()
      .items_center()
      .text_size(scaled(12.5))
      .cursor_pointer()
      .hover((el) => el.bg(t.hover))
      .tooltip(c.kind === "shell" ? `$ ${c.command ?? c.id}`
        : c.kind === "monitor" ? monitorTip(c)
        : c.kind === "workflow" ? `workflow: ${c.summary ?? c.label}`
        : c.workflow ? `${c.phase ? `${c.phase}: ` : ""}${c.label}` : `${c.type ?? "subagent"}: ${c.label}`)
      // A workflow folds its agents; any other task opens its window.
      .on_click((_e, cx) => {
        if (c.kind !== "workflow") return this.openTask(c, s.pid, s.agent);
        markSeen(c.id);
        this.folded.has(foldKey(c)) ? this.folded.delete(foldKey(c)) : this.folded.add(foldKey(c));
        cx.notify();
      })
      .children(this.treeLines(t, s.lines))
      .child(div().w(scaled(14)).mr(6).flex_none().text_size(scaled(11)).text_color(t.dim).child(GLYPH[c.kind] ?? "◇"))
      .child(div().flex_1().truncate().text_color(c.state === "running" ? t.foreground : t.muted).child(c.label))
      // A workflow: its agents done of those started, and ▸ when folded.
      .when(c.kind === "workflow", (el) => el.child(div().flex_none().mr(6).text_size(scaled(11)).text_color(t.dim)
        .child(`${c.count}${this.folded.has(foldKey(c)) ? " ▸" : ""}`)))
      .child(this.status(t, { status: st }, true));
  }

  // A row under an agent: a herdr-core sub-agent, or a task of a Claude Code session.
  subStatus(s) {
    return s.cc ? CC_STATUS[s.cc.state] ?? "idle" : kidStatus(s.t, this.listed);
  }

  // The agent's herdr-core sub-agents, then its Claude Code tasks, on one tree.
  subs(trees, a, seen, now) {
    const kids = trees.get(a.address);
    const tasks = (this.cc?.get(a.address)?.tasks ?? []).filter((x) => listed(x, seen, now)).slice(0, CC_MAX);
    if (!tasks.length) return kids;
    // The last sub-agent is no longer last: its corner becomes a tee, and the line runs on.
    const top = kids.reduce((m, k, i) => (k.lines.length === 1 ? i : m), -1);
    const joined = kids.map((k, i) => (i < top ? k : { ...k, lines: k.lines.map((l, j) => (j > 0 ? l : i === top ? "├" : "│")) }));
    const pid = this.cc.get(a.address).pid;
    // A workflow's agents hang one level below it, unless it is folded.
    return [...joined, ...tasks.flatMap((c, i) => {
      const last = i === tasks.length - 1;
      const row = { cc: c, pid, agent: a.address, lines: [last ? "└" : "├"] };
      if (c.kind !== "workflow" || this.folded.has(foldKey(c))) return [row];
      const shown = c.agents.slice(0, CC_MAX);
      return [row, ...shown.map((g, j) => ({ cc: g, pid, agent: a.address, lines: [last ? "" : "│", j === shown.length - 1 ? "└" : "├"] }))];
    })];
  }

  // Looking at a done agent makes it idle; it stays with Done until you leave
  // it rather than drop away under you. Any other change moves it at once.
  hold(list) {
    const cur = list.find((a) => a.focused);
    const same = cur && cur.address === this.held?.address;
    // Arriving, or any change but done turning idle, sets what it was.
    if (!same || cur.status !== "idle") this.held = cur ? { address: cur.address, rank: RANK[cur.status] ?? 0 } : null;
  }

  rank(a) {
    const sawDone = a.address === this.held?.address && this.held.rank === RANK.done && a.status === "idle";
    return sawDone ? RANK.done : RANK[a.status] ?? 0;
  }

  // A row of the sort menu: an optional icon, the label, and a check when chosen.
  menuRow(t, id, label, checked, onClick, leading = null) {
    return h_flex()
      .id(id)
      .h(spaced(31))
      .px(8)
      .gap(9)
      .when(Boolean(leading), (el) => el.rounded(0))
      .items_center()
      .text_color(t.foreground)
      .hover((el) => el.bg(t.hover))
      .on_click(onClick)
      .when(Boolean(leading), (el) => el.child(leading))
      .child(div().flex_1().child(label))
      .when(checked, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(scaled(14)).flex_none().text_color(t.foreground)));
  }

  sortMenu(t) {
    const on = sortOf().id;
    const rows = rowStyle();
    return v_flex()
      .w_full()
      .p(5)
      .bg(t.popover)
      .text_size(scaled(12.8))
      .line_height(lineHeight())
      .child(div().px(8).pt(padded(4)).pb(padded(6)).text_size(scaled(11)).text_color(t.dim).child("Sort agents"))
      .children(SORTS.map((s) => this.menuRow(t, `sort-${s.id}`, s.label, s.id === on, () => {
        setShared("agents.sort", s.id);
        closeOverlay(props().overlay);
      }, svg(`mods/workspace-chrome/${s.icon}.svg`).size(scaled(14)).flex_none().text_color(t.muted))))
      .child(div().px(8).pt(padded(8)).pb(padded(6)).text_size(scaled(11)).text_color(t.dim).child("Rows"))
      .children(ROWS.map((r) => this.menuRow(t, `rows-${r.id}`, r.label, r.id === rows, () => {
        setShared("tui-agents.rows", r.id);
        closeOverlay(props().overlay);
      })))
      .child(div().px(8).pt(padded(8)).pb(padded(6)).text_size(scaled(11)).text_color(t.dim).child("Close task windows"))
      .children(CLOSES.map((c) => this.menuRow(t, `closes-${c.id}`, c.label, closes(c.id), () => setShared(`tui-agents.${c.id}`, !closes(c.id)))));
  }

  peek(addr) {
    run("terminal.peek", { terminal: addr });
  }

  // Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
  // `byParent`: the live terminals by parent, in terminals() order.
  tree(byParent, addr, lead = []) {
    const kids = byParent.get(addr) ?? [];
    return kids.flatMap((k, i) => {
      const last = i === kids.length - 1;
      return [
        { t: k, lines: [...lead, last ? "└" : "├"] },
        ...this.tree(byParent, k.address, [...lead, last ? "" : "│"]),
      ];
    });
  }

  subRow(t, s, shown, compact) {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    const pic = icon(k.program, 14, t.foreground);
    const on = k.address === shown;
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(39)
      .pr(8)
      .rounded(0)
      .h(spaced(26))
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(scaled(12.5))
      .when(on, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_click(() => this.peek(k.address))
      .children(this.treeLines(t, s.lines))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().truncate().text_color(on ? t.foreground : t.muted).child(k.name || k.template || k.program?.name || k.address))
      .child(this.status(t, { status: st }, compact));
  }

  // compact: a ! for blocked where a header already says "blocked".
  status(t, a, compact = false) {
    const color = t[a.status] ?? t.dim;
    if (a.status === "working") return svg("mods/workspace-chrome/spinner.svg").size(scaled(12)).mx(1).flex_none().text_color(t.working).spin(900);
    if (a.status === "blocked" && compact) return div().size(scaled(14)).flex_none().rounded(4).bg(t.blocked + "26").text_size(scaled(10.5)).font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!");
    if (a.status === "blocked") return div().flex_none().px(6).h(spaced(18)).rounded(0).bg(t.blocked + "26").text_size(scaled(10.5)).font_semibold().text_color(t.blocked).flex().items_center().child("blocked");
    // Idle: a ring; done: a dot.
    if (a.status === "idle") return div().size(scaled(7)).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
    return div().size(scaled(7)).mx(3).flex_none().rounded(4).bg(a.status === "done" ? color : t.dim + "00");
  }

  render(cx) {
    const t = theme();
    if (props()?.sortMenu) return this.sortMenu(t);
    if (props()?.attention) return this.attentionMenu(t);
    if (props()?.task) return this.taskWindow(t);
    const ask = shared("tui-agents.resize");
    if (ask && ask.n !== this.resized) {
      this.resized = ask.n;
      this.resizeTaskWindow(ask.key, ask.factor);
    }
    const collapsed = narrow();
    const sort = sortOf();
    let list = withQuiet(agents(), this.quiet ?? new Set(), (address) => this.quietStatus(address));
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    this.wakeOnChange(list);
    const all = terminals();
    this.migratePins(all);
    forgetGone(all);
    const byParent = new Map();
    for (const k of all) if (k.state === "live") { const l = byParent.get(k.parent); if (l) l.push(k); else byParent.set(k.parent, [k]); }
    const shown = focused()?.agent;
    const now = Date.now();
    this.track(list, now);
    this.hold(list);
    const byPriority = sort.id === "priority";
    const trees = new Map(list.map((a) => [a.address, this.tree(byParent, a.address)]));
    const urgency = new Map(list.map((a) => [a.address, Math.max(this.rank(a), ...trees.get(a.address).map((s) => RANK[kidStatus(s.t, this.listed)] ?? 0))]));
    const rankOf = (a) => urgency.get(a.address);
    // Idle agents go by their attention level, then by the order they were dragged into.
    const order = listOf("tui-agents.attention-order");
    const placeOf = (a) => {
      const n = order.indexOf(a.address);
      return n < 0 ? order.length : n;
    };
    const byAttention = (x, y) => rankOf(x) <= RANK.idle && (bandOf(x.address) - bandOf(y.address) || placeOf(x) - placeOf(y));
    if (byPriority) list = [...list].sort((x, y) => rankOf(y) - rankOf(x) || byAttention(x, y) || this.since(y) - this.since(x) || y.seq - x.seq);
    // Pinned agents go in the order they were dragged into, and a pin without a place comes last.
    const pinOrder = listOf("tui-agents.pinned-order");
    const pinPlace = (a) => {
      const n = pinOrder.indexOf(a.address);
      return n < 0 ? pinOrder.length : n;
    };
    const pinned = list.filter((a) => a.pinned).sort((x, y) => pinPlace(x) - pinPlace(y));
    const rest = list.filter((a) => !a.pinned);
    // The rows that drag: the idle agents of the Priority sort, outside the pinned ones, and the
    // pinned ones in either sort, each only among its own kind.
    const movable = (a) => byPriority && !collapsed && !a.pinned && (rankOf(a) || RANK.idle) === RANK.idle;
    const draggable = (a) => movable(a) || (!collapsed && a.pinned);
    const idleOrder = rest.filter(movable).map((a) => a.address);
    const pinnedOrder = pinned.map((a) => a.address);
    const laneOf = (a) => (a.pinned ? pinnedOrder : idleOrder);
    // Ends a drag on an idle agent, given by its address, or on a level's divider, given by its band. The dragged agent
    // goes before or after that agent, or to the top of that level, and takes its level. A pinned agent goes
    // before or after the pinned agent it is dropped on.
    const place = (target) => {
      const from = this.drag?.from;
      this.drag = null;
      if (!from || from === target) return;
      if (pinnedOrder.includes(from)) {
        if (!pinnedOrder.includes(target)) return;
        const moved = pinnedOrder.filter((x) => x !== from);
        moved.splice(moved.indexOf(target) + (pinnedOrder.indexOf(from) < pinnedOrder.indexOf(target) ? 1 : 0), 0, from);
        reorder(moved, "tui-agents.pinned-order");
        return;
      }
      if (!idleOrder.includes(from)) return;
      const moved = idleOrder.filter((x) => x !== from);
      let at;
      let band;
      if (typeof target === "number") {
        band = target;
        at = moved.findIndex((x) => bandOf(x) >= band);
        if (at < 0) at = moved.length;
      } else {
        band = bandOf(target);
        at = moved.indexOf(target) + (idleOrder.indexOf(from) < idleOrder.indexOf(target) ? 1 : 0);
      }
      moved.splice(at, 0, from);
      if (band !== bandOf(from)) setLevel(from, band === UNLEVELED ? 0 : band);
      reorder(moved);
    };
    // Follows the pointer during a drag. `over` is the address or the divider id under it.
    const dragOver = (over) => (e, cx) => {
      if (!this.drag) return;
      if (e.pressed_button !== "left") this.drag = null;
      else if (this.drag.over !== over) this.drag.over = over;
      else return;
      cx.notify();
    };
    const dropOn = (target, over) => (_e, cx) => {
      if (this.drag && this.drag.over === over && this.drag.from !== target) place(target);
      else this.drag = null;
      cx.notify();
    };
    list = [...pinned, ...rest];
    setAgentOrder(list.map((a) => a.address));

    const seenIds = seenTasks();
    const withKids = (a, i) => {
      const subs = collapsed ? [] : this.subs(trees, a, seenIds, now);
      const r = row(a, i, subs);
      // A helper that needs you shows even when its agent is folded.
      if (this.helpersFolded(a.address) && !subs.some((s) => this.subStatus(s) === "blocked")) return [r];
      return [r, ...subs.map((s) => (s.cc ? this.ccRow(t, s) : this.subRow(t, s, shown, byPriority)))];
    };

    // The fold chevron; folded, the count too, colored by the most urgent one. The count is of
    // the agents, shells and monitors that ended out of all of them: a workflow counts as all its agents,
    // folded or not, and never as a row of its own.
    const fold = (a, subs) => {
      const units = subs.flatMap((s) => (s.cc?.kind === "workflow" ? s.cc.agents.map((g) => ({ cc: g })) : s.cc?.workflow ? [] : [s]));
      const sts = units.map((s) => this.subStatus(s));
      const ended = units.filter((s, i) => (s.cc ? s.cc.state !== "running" : sts[i] !== "working" && sts[i] !== "blocked")).length;
      const top = sts.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
      const open = !this.helpersFolded(a.address);
      return div()
        .id(`fold-${a.address}`)
        .h(spaced(18))
        .px(3)
        .gap(3)
        .flex()
        .items_center()
        .rounded(4)
        .text_size(scaled(11))
        .text_color(open ? t.dim : (t[top] ?? t.dim))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          this.toggleHelpers(a.address);
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(scaled(11)).flex_none())
        .when(!open, (el) => el.child(`${ended}/${units.length}`));
    };

    // A row reads "space \u00b7 detail": the detail is a tab someone named or the
    // agent's own title, never an automatic tab number unless two rows would
    // otherwise read the same.
    const allPanes = panes();
    const tabs = new Map();
    for (const tab of spaces().flatMap(s => s.tabs)) if (!tabs.has(tab.id)) tabs.set(tab.id, tab);
    const labels = new Map();
    const label = (a) => {
      if (labels.has(a)) return labels.get(a);
      const tab = tabs.get(a.tab);
      const l = tab ? title(tab, lead(tab, allPanes)) : a.title || a.program?.name || "";
      labels.set(a, l);
      return l;
    };
    const detail = new Map(list.map(a => [a.address, /^\d+$/.test(label(a)) ? null : label(a)]));
    const seen = {};
    for (const a of list) { const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`; seen[k] = (seen[k] ?? 0) + 1; }
    for (const a of list) {
      if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, label(a));
    }

    const row = (a, i, subs = []) => {
      const pic = icon(a.program, 16, t.foreground);
      const more = detail.get(a.address);
      // An agent on another machine (`vps/t7`) says which.
      const machine = machineOf(a.address);
      if (collapsed) {
        return h_flex()
          .id(`ag-${a.address}`)
          .h(spaced(26))
          .px(8)
          .flex_none()
          .items_center()
          .gap(4)
          .hover((s) => s.bg(t.hover))
          .on_click(() => run("pane.focus", { pane: a.pane }))
          .child(div().flex_1().min_w(0).whitespace_nowrap().text_right().text_color(t.muted).child(String(i + 1)))
          .child(h_flex().w(scaled(14)).flex_none().items_center().justify_center().child(this.status(t, a, true)));
      }
      const when = this.since(a);
      const idle = a.status === "idle" && !a.focused;
      const isPinned = a.pinned;
      const pin = div()
        .id(`pin-${a.address}`)
        .flex_none()
        .p(2)
        .rounded(4)
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(isPinned ? "Unpin" : "Pin to the top")
        .on_click((_e, cx) => {
          cx.stop_propagation();
          run("terminal.pin", { terminal: a.address, pinned: !isPinned });
          // The row moves away from under the pointer, and no hover-out comes.
          this.hovered = null;
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(scaled(13)));
      // Under a space header the space goes without saying; an automatic tab number says nothing.
      // Without a space header above (priority, pinned) the row names its space.
      // The row leads with the name of its tab, or the agent's own title for a tab without one. Its space, when no space header is above it
      // (priority, pinned), the program, the machine and the time follow, on a second line or
      // after the name, wrapping, as the shared "tui-agents.rows" says.
      const full = byPriority || isPinned;
      const heading = label(a);
      // Every row names its machine, this Mac as "Local", as the TUI does.
      const facts = [machine ?? "Local", full ? a.space_name : null, a.program?.name, when ? duration(now - when) : null].filter(Boolean);
      const two = rowStyle() === "two";
      const nameEl = div().min_w(0).text_size(scaled(12)).text_color(idle ? t.muted : t.foreground).when(two, el => el.truncate()).child(heading);
      const factEls = facts.map((f, j) => div().flex_none().text_size(scaled(11)).text_color(t.dim).child(j === 0 && two ? f : `\u00b7 ${f}`));
      const text = two
        ? v_flex().flex_1().min_w(0).child(nameEl).child(h_flex().min_w(0).gap(6).overflow_hidden().children(factEls))
        : h_flex().flex_1().min_w(0).flex_wrap().items_baseline().gap_x(6).child(nameEl).children(factEls);
      // As a dragged space: the held row is painted while it moves, and a line marks where it lands.
      const drag = this.drag;
      const lane = laneOf(a);
      const from = drag ? lane.indexOf(drag.from) : -1;
      const here = lane.indexOf(a.address);
      return h_flex()
        .relative()
        .id(`ag-${a.address}`)
        .px(8)
        .py(padded(4))
        .min_h(spaced(30))
        .flex_none()
        .items_center()
        .gap(9)
        .when(a.focused, (el) => el.bg(t.selected))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .when(drag?.from === a.address && drag.over !== null && drag.over !== a.address, (el) => el.bg("#6272a4"))
        .when(from >= 0 && here >= 0 && drag.over === a.address && from !== here, (el) => el.child(
          div().absolute().left(0).right(0).h(2).bg(t.accent)
            .when(from < here, (line) => line.bottom(0))
            .when(from > here, (line) => line.top(0)),
        ))
        .when(draggable(a), (el) => el.on_mouse_down("left", () => { this.drag = { from: a.address, over: a.address }; }))
        .on_mouse_move(dragOver(draggable(a) ? a.address : null))
        .on_mouse_up("left", dropOn(a.address, a.address))
        .on_mouse_down("right", (_e, cx) => {
          cx.stop_propagation();
          openOverlay({ mod: "tui-agents-list", kind: "popup", width: scaled(236), height: a.tab ? scaled(110) + spaced(28) + padded(4) * 2 + 1 : scaled(110), props: { attention: a.address, tab: a.tab } });
        })
        .on_hover((on, cx) => {
          if (on) this.hovered = a.address;
          else if (this.hovered === a.address) this.hovered = null;
          cx.notify();
        })
        .on_click(() => run("pane.focus", { pane: a.pane }))
        .when(Boolean(pic), el => el.child(div().id(`agent-fold-${a.address}`)
          .when(subs.length > 0, el => el.on_click((_e, cx) => {
            cx.stop_propagation();
            this.toggleHelpers(a.address);
            cx.notify();
          })).child(pic)))
        .child(text)
        .when(subs.length > 0, el => el.child(fold(a, subs)))
        .when(this.hovered === a.address, el => el.child(pin))
        .child(this.status(t, a, byPriority && !isPinned));
    };

    // Groups in list order: spaces (grouped) or priority sections. Agents of a
    // space are next to each other in agents(), so neighbours make a group.
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", status: null, members: pinned }] : [];
    for (const a of rest) {
      const r = rankOf(a) || RANK.idle;
      const id = byPriority ? `sec-${r}` : `sp-${a.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(a);
      else groups.push({ id, label: byPriority ? SECTION[r] : a.space_name || "", status: byPriority ? SECTION_STATUS[r] : null, members: [a] });
    }

    // A group's header; it folds the group. Folded, it says how many and the most urgent state.
    const header = (g) => {
      const open = !this.folded.has(g.id);
      const top = g.members.reduce((m, a) => ((RANK[a.status] ?? 0) > (RANK[m] ?? 0) ? a.status : m), null);
      return h_flex()
        .id(g.id)
        .px(8)
        .pt(padded(8))
        .h(spaced(30))
        .flex_none()
        .gap(6)
        .items_center()
        .text_size(scaled(11))
        .font_medium()
        .cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => {
          open ? this.folded.add(g.id) : this.folded.delete(g.id);
          cx.notify();
        })
        .child(div().truncate().text_color(t[g.status] ?? t.dim).child(g.label))
        .when(byPriority || !open, (el) => el.child(div().text_color(t.dim).child(String(g.members.length))))
        .child(div().flex_1())
        .when(!open, (el) => el
          .when(!byPriority && top && top !== "idle", (el) => el.child(this.status(t, { status: top }, true)))
          .child(svg("mods/workspace-chrome/chevron-right.svg").size(scaled(11)).flex_none().text_color(t.dim)));
    };
    // A level's divider in Idle: its number and a rule, then, folded, how many. It folds the level,
    // and an agent dropped on it goes to the top of the level.
    const foldedLevels = new Set(listOf("tui-agents.attention-folded"));
    const divider = (band, members) => {
      const id = `lv-${band}`;
      const open = !foldedLevels.has(band);
      return h_flex()
        .relative()
        .id(id)
        .px(8)
        .h(spaced(18))
        .flex_none()
        .gap(6)
        .items_center()
        .text_size(scaled(10.5))
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .tooltip(band === UNLEVELED ? "No attention level: right-click an agent to set one" : `Attention ${band}`)
        .on_click((_e, cx) => {
          const next = open ? [...foldedLevels, band] : [...foldedLevels].filter((n) => n !== band);
          setShared("tui-agents.attention-folded", next);
          cx.notify();
        })
        .on_mouse_move(dragOver(id))
        .on_mouse_up("left", dropOn(band, id))
        .when(this.drag?.over === id && idleOrder.includes(this.drag.from), (el) => el.child(div().absolute().left(0).right(0).bottom(0).h(2).bg(t.accent)))
        .child(div().flex_none().child(band === UNLEVELED ? "–" : String(band)))
        .child(div().flex_1().h(1).bg(t.border))
        .when(!open, (el) => el
          .child(div().flex_none().child(String(members.length)))
          .child(svg("mods/workspace-chrome/chevron-right.svg").size(scaled(10)).flex_none()));
    };
    // Idle by level, once any idle agent has one, and as before otherwise.
    const idleRows = (members) => {
      if (!members.some((a) => levelOf(a.address))) return members.flatMap(withKids);
      const bands = [];
      for (const a of members) {
        const band = bandOf(a.address);
        if (bands.at(-1)?.band === band) bands.at(-1).members.push(a);
        else bands.push({ band, members: [a] });
      }
      return bands.flatMap((b) => [divider(b.band, b.members), ...(foldedLevels.has(b.band) ? [] : b.members.flatMap(withKids))]);
    };
    const rows = collapsed
      ? list.flatMap(withKids)
      : groups.flatMap((g) => [header(g), ...(this.folded.has(g.id) ? [] : byPriority && g.id === `sec-${RANK.idle}` ? idleRows(g.members) : g.members.flatMap(withKids))]);

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(scaled(13))
      .line_height(lineHeight())
      .when(!collapsed, (el) =>
        el.child(
          h_flex()
            .px(16)
            .h(spaced(41))
            .pt(padded(14))
            .pb(padded(5))
            .flex_none()
            .items_center()
            .justify_between()
            // "agents 6", or "Agents 6" in the Herdr look: the count of all agents.
            .child(h_flex().gap(6).items_center().text_size(scaled(11.5)).font_medium().text_color(t.dim)
              .child(layoutOptions().look === "herdr" ? "Agents" : "agents")
              .when(list.length > 0, (el) => el.child(div().opacity(0.8).child(String(list.length)))))
            .child(
              div()
                .id("ag-sort")
                .text_size(scaled(11))
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(() => openOverlay({ mod: "tui-agents-list", kind: "popup", width: scaled(220), height: scaled(360), props: { sortMenu: true } }))
                .tooltip(`Sort agents: ${sort.label}`)
                .child(svg(`mods/workspace-chrome/${sort.icon}.svg`).size(scaled(14))),
            ),
        ),
      )
      .when(list.length === 0 && !collapsed, (el) =>
        el.child(div().px(12).text_size(scaled(12)).text_color(t.dim).child("No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.")),
      )
      .child(v_flex().id("ag-list").flex_1().min_h(0).px(collapsed ? 0 : 8).overflow_y_scrollbar().mode("always")
        .on_mouse_up("left", (_e, cx) => { if (this.drag) { this.drag = null; cx.notify(); } })
        .children(rows))
      .when(collapsed, (el) =>
        el.child(
          h_flex()
            .h(spaced(28))
            .items_center()
            .justify_center()
            .child(
              div()
                .id("collapse")
                .text_size(scaled(13))
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(toggleSidebar)
                .child("»"),
            ),
        ),
      );
  }
}
