// Shared helpers for tui-agents-list and its session providers (Claude Code, Antigravity/agy).
import { image, svg } from "gpui-kit";
import { exec, panes } from "herdr";

// Normalized task state word -> list status word.
export const TASK_STATUS = {
  running: "working",
  completed: "done",
  failed: "blocked",
  killed: "idle",
  expired: "idle",
  gone: "idle",
};

// The glyph of each kind of task; ◇ for a subagent.
export const GLYPH = { shell: "$", monitor: "◎", workflow: "◈" };

export const RECENT_MS = 30 * 60000;
export const MAX_TASKS = 8;

// Kills the processes that write a shell's output file: the shell the agent started and its children.
// The machine finds them with lsof, or, without it, through the output and error links in /proc.
export const STOP_SCRIPT = `if command -v lsof >/dev/null 2>&1; then lsof -F pa -- "$1" 2>/dev/null | awk '/^p/{p=substr($0,2)} /^a[wu]/{print p}'; else for d in /proc/[0-9]*; do for fd in "$d/fd/1" "$d/fd/2"; do [ "$(readlink "$fd" 2>/dev/null)" = "$1" ] && echo "\${d#/proc/}"; done; done; fi | sort -u | xargs kill 2>/dev/null; true`;

// What a shell's window runs: the output as it grows, and ctrl-c stops the shell itself.
// The tail runs in the background, where the shell ignores ctrl-c for it, so the trap ends it.
export const VIEW_SCRIPT = `f=$1
stop() { ${STOP_SCRIPT}; }
trap 'stop "$f"; kill $t 2>/dev/null; printf "\\nStopped.\\n"; exit 130' INT
tail -n +1 -f "$1" & t=$!
wait $t`;

// What a monitor's window runs: its events as they come, with -F because the file may appear
// at the first event. The window has no Stop, because STOP_SCRIPT kills processes holding the
// output file open, and between events no process does. Ctrl-c ends only this terminal.
export const MONITOR_VIEW_SCRIPT = `exec tail -n +1 -F "$1"`;

export const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();

export function lead(tab, all = panes()) {
  const mine = all.filter((p) => p.tab === tab.id && p.terminal);
  return mine.find((p) => p.program?.agent) ?? mine.find((p) => p.focused) ?? mine[0];
}

export function isTellingTitle(value, program) {
  const live = clean(value);
  return Boolean(
    live &&
    live !== program?.name &&
    !/^[~/]|^[A-Za-z]:\\/.test(live) &&
    !live.includes("@") &&
    live.toLowerCase() !== program?.key,
  );
}

// Prefers an explicit session title (e.g. OSC 7501 status.title from agy) over the terminal's
// own title when the tab has no user-assigned name.
export function title(tab, l, sessionTitle = null) {
  const prog = l?.program?.name;
  const candidate = isTellingTitle(sessionTitle, l?.program)
    ? clean(sessionTitle)
    : isTellingTitle(l?.title, l?.program)
      ? clean(l?.title)
      : null;
  return (tab.name === prog || !tab.named) && candidate ? candidate : tab.name;
}

export function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// The agent's icon from the app's program table: a one-color glyph or a picture.
export function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

// The machine of an address (`vps/t7`), null for this one.
export const machineOf = (address) => (address.includes("/") ? address.split("/")[0] : null);

// XML-like tag helpers shared by providers whose transcripts wrap notifications in tags.
export const tag = (text, name) => text.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1];

export const extractTagBlocks = (text, name) =>
  text.match(new RegExp(`<${name}>[\\s\\S]*?</${name}>`, "g")) ?? [];

export const textOf = (content) =>
  typeof content === "string" ? content : (content ?? []).map((c) => c.text ?? "").join("");

// Parses `[Message] key=val ... content=<rest>` headers emitted in agent message blocks.
export function parseMessageHeader(block) {
  const body = (block ?? "").replace(/^<[^>]+>\s*/, "").replace(/\s*<\/[^>]+>$/, "");
  const m = body.match(/\[Message\]\s+([^\n]+)/);
  if (!m) return null;
  const rest = m[1];
  const contentIdx = rest.indexOf("content=");
  const headerPart = contentIdx >= 0 ? rest.slice(0, contentIdx).trim() : rest.trim();
  const attrs = {};
  for (const part of headerPart.split(/\s+/)) {
    const eq = part.indexOf("=");
    if (eq > 0) attrs[part.slice(0, eq)] = part.slice(eq + 1);
  }
  const afterHeader = body.slice(m.index + m[0].length);
  const inlineContent = contentIdx >= 0 ? rest.slice(contentIdx + "content=".length) : "";
  attrs.content = (inlineContent + afterHeader).trim();
  return attrs;
}

// Decodes a file:// URI to a plain local path.
export function fileUriToPath(uri) {
  if (!uri) return null;
  const raw = String(uri).trim();
  if (!raw.startsWith("file://")) return raw;
  try {
    return decodeURIComponent(raw.slice("file://".length));
  } catch {
    return raw.slice("file://".length);
  }
}

// Decodes a JSON-quoted string value (e.g. "\"foo\"" -> "foo"), falling back to the raw value.
export function unquoteArg(value) {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try { return JSON.parse(trimmed); } catch {}
  }
  return value;
}

// Runs a per-line callback safely, skipping lines that are malformed or still being written.
export function forEachLine(stdout, onLine) {
  for (const line of stdout.split("\n")) {
    if (!line) continue;
    try { onLine(line); } catch {}
  }
}

// Standardized subagent step formatters shared by both providers.
export const formatTextStep = (text) => `› ${String(text).trim().replace(/\s+/g, " ")}`;
export const formatToolStep = (name, detail) =>
  `⏺ ${name}(${String(detail ?? "").replace(/\s+/g, " ")})`;

export const sortTasks = (tasks, on) =>
  tasks
    .map((x) => ({ ...x, on }))
    .sort((x, y) => (y.state === "running") - (x.state === "running") || (y.ended ?? y.started ?? 0) - (x.ended ?? x.started ?? 0));

// A workflow's key in the set of folded rows, beside the agents' addresses.
export const foldKey = (c) => `wf-${c.provider ?? "cc"}-${c.id}`;
// A task window's key, in the shared list of task windows and in resize/close values.
export const taskKey = (id, provider = "cc") => `${provider}-${id}`;

// A monitor/schedule tooltip: its command or prompt, its event count, and when it expires.
export function monitorTip(c) {
  const kind = c.tipLabel ?? "monitor";
  const count = c.events != null ? ` · ${c.events} ${c.events === 1 ? "event" : "events"}` : "";
  const until = c.state !== "running" ? "" : c.expires ? ` · expires ${new Date(c.expires).toLocaleTimeString()}` : c.expires === null ? " · no timeout" : "";
  return `${kind}: ${c.command ?? c.label}${count}${until}`;
}

// A task leaves the list once its session has the result; a failed one stays until opened.
export const isTaskListed = (x, seen, now) =>
  x.state === "running" ||
  (x.state !== "gone" && !x.delivered && now - (x.ended ?? 0) < RECENT_MS) ||
  (x.state === "failed" && !seen.has(x.id) && now - (x.ended ?? 0) < RECENT_MS);

// Reads a terminal's live info via `hc get --json <address>`.
// Returns null when missing, undefined when `hc get` failed (caller keeps previous state).
export async function terminalInfo(address) {
  const r = await exec("hc", ["get", "--json", address], { timeout: 10000 }).catch(() => null);
  if (r?.code !== 0) return undefined;
  try {
    const data = JSON.parse(r.stdout);
    return {
      foreground: data?.foreground ?? null,
      statusTitle: typeof data?.status?.title === "string" && data.status.title.trim() ? data.status.title.trim() : null,
      title: typeof data?.title === "string" && data.title.trim() ? data.title.trim() : null,
    };
  } catch {
    return undefined;
  }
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
export function answerOf(cx, asking, key, call) {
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
