// Claude Code session reader and task/transcript parser.
import { exec } from "herdr";
import {
  extractTagBlocks,
  forEachLine,
  formatTextStep,
  formatToolStep,
  sortTasks,
  tag,
  textOf,
} from "./common.js";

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

// Claude Code's word for the state of a session, as the list's status words ("shell": the
// turn ended with a background shell still running).
const SESSION_STATUS = { busy: "working", waiting: "blocked", idle: "idle", shell: "idle" };

// Parses Claude Code <task-notification> blocks into notes and monitor events.
function parseNotifications(text, at, notes, events) {
  for (const note of extractTagBlocks(text, "task-notification")) {
    const id = tag(note, "task-id");
    const event = tag(note, "event");
    const status = tag(note, "status");
    // A monitor's output comes as events: each in a notice without a status while the monitor runs,
    // and the last one beside the status of the notice that ends it. The event that says the monitor expired ends it.
    if (event != null) {
      const tally = events.get(id) ?? { count: 0 };
      if (status == null && event.startsWith("[Monitor expired after ")) tally.expired = { at, summary: event };
      else tally.count += 1;
      events.set(id, tally);
    }
    if (status != null || event == null) {
      notes.set(id, { status, summary: tag(note, "summary"), output: tag(note, "output-file"), at });
    }
  }
}

// The session's state and its tasks, running first, then the ones that ended in the last half hour.
// `on`: the machine of the agent, null for this one. Each machine runs the same script itself.
// Undefined when the files could not be read this time, such as a session file caught in the
// middle of a rewrite, so that the caller keeps what it had; null when the terminal has no session.
async function readSession(pid, on = null) {
  const r = await exec("sh", ["-c", CC_SCRIPT, "sh", String(pid)], { on, timeout: 10000 }).catch(() => null);
  if (!r || r.code !== 0 || r.stdout.startsWith("?")) return undefined;
  if (!r.stdout) return null;

  let session = null;
  let transcript = null;
  let tasksDir = null;
  const metas = [];
  const commands = new Map();
  const launched = new Map();
  const notes = new Map();
  const stops = new Map();
  const monitorUses = new Map();
  const monitorResults = new Map();
  const events = new Map();
  const flows = new Map();
  const runs = new Map();
  const runOf = (id) => runs.get(id) ?? runs.set(id, new Map()).get(id);

  forEachLine(r.stdout, (line) => {
    if (line.startsWith("P ")) {
      session = JSON.parse(line.slice(2));
    } else if (line.startsWith("T ")) {
      transcript = line.slice(2);
    } else if (line.startsWith("O ")) {
      tasksDir = line.slice(2);
    } else if (line.startsWith("M ")) {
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
        if (c.type === "tool_use" && c.input?.run_in_background) {
          commands.set(c.id, { command: c.input.command, label: c.input.description, at });
        }
        if (c.type === "tool_use" && c.name === "Monitor") {
          monitorUses.set(c.id, { command: c.input?.command, label: c.input?.description, at });
        }
      }
      const res = e.toolUseResult;
      if (res?.backgroundTaskId) {
        launched.set(res.backgroundTaskId, {
          use: content?.[0]?.tool_use_id,
          output: textOf(content?.[0]?.content).match(/written to: (\S+?\.output)/)?.[1],
          at,
        });
      }
      if (res?.taskId && "timeoutMs" in res) {
        monitorResults.set(res.taskId, {
          use: content?.[0]?.tool_use_id,
          timeoutMs: res.timeoutMs,
          persistent: Boolean(res.persistent),
          at,
        });
      }
      if (res?.taskType === "local_workflow" && res.taskId) {
        flows.set(res.taskId, { run: res.runId, name: res.workflowName || res.summary, summary: res.summary, at });
      }
      if (res?.task_id && String(res.message).startsWith("Successfully stopped task")) {
        stops.set(res.task_id, at);
      }
      // A notice comes as a user message between turns, and as a queued attachment during one,
      // and one message may hold several.
      const text = textOf(content) || textOf(e.attachment?.prompt);
      parseNotifications(text, at, notes, events);
    }
  });

  // The session file names the session, so without it the rest is not known to be this session's.
  if (!session) return undefined;
  if (!transcript) return null;

  const dir = transcript.replace(/\.jsonl$/, "");
  // How a task ended: notice status (completed without one), else TaskStop/user stop,
  // else monitor expiry, else session finished flag, else gone if older than this process, else running.
  const endOf = (id, at, { finished = false, stopped = false } = {}) => {
    const n = notes.get(id);
    const stop = stops.get(id) ?? (stopped ? at : null);
    const expiry = events.get(id)?.expired;
    const state = n
      ? n.status ?? "completed"
      : stop != null
        ? "killed"
        : expiry
          ? "expired"
          : finished
            ? "completed"
            : at < (session.startedAt ?? 0)
              ? "gone"
              : "running";
    return {
      state,
      ended: n?.at ?? stop ?? expiry?.at ?? (finished ? at : null),
      summary: n?.summary ?? expiry?.summary,
      delivered: Boolean(n) || stop != null || Boolean(expiry),
    };
  };

  const shells = [...launched].map(([id, l]) => {
    const c = commands.get(l.use) ?? {};
    return {
      provider: "claude",
      kind: "shell",
      id,
      label: c.label || c.command || id,
      command: c.command,
      output: notes.get(id)?.output ?? l.output,
      started: c.at ?? l.at,
      ...endOf(id, l.at),
    };
  });

  // The folder of the output files: the one named by the latest background shell, else the default
  // folder of the O line, which misses a folder that CLAUDE_CODE_TMPDIR moved.
  const outputDir = [...launched.values()].map((l) => l.output?.replace(/\/[^/]*$/, "")).filter(Boolean).at(-1) ?? tasksDir;

  const monitors = [...monitorResults].map(([id, w]) => {
    const c = monitorUses.get(w.use) ?? {};
    const started = c.at ?? w.at;
    return {
      provider: "claude",
      kind: "monitor",
      tipLabel: "monitor",
      id,
      label: c.label || c.command || id,
      command: c.command,
      started,
      expires: w.persistent ? null : started + w.timeoutMs,
      events: events.get(id)?.count ?? 0,
      output: notes.get(id)?.output ?? (outputDir && `${outputDir}/${id}.output`),
      ...endOf(id, w.at),
    };
  });

  const subagents = metas.map((m) => {
    const end = endOf(m.id, m.at, { finished: Boolean(m.finished), stopped: Boolean(m.stoppedByUser) });
    return {
      provider: "claude",
      kind: "agent",
      id: m.id,
      label: m.description || m.agentType || m.id,
      type: m.agentType,
      transcript: `${dir}/subagents/agent-${m.id}.jsonl`,
      ...end,
      delivered: end.delivered || m.requestShape !== "background",
    };
  });

  const workflows = [...flows].map(([id, f]) => {
    const end = endOf(id, f.at);
    const { state } = end;
    const agents = [...runOf(f.run)].map(([aid, a]) => ({
      provider: "claude",
      kind: "agent",
      id: aid,
      label: a.label || aid,
      phase: a.phase,
      workflow: f.name,
      on,
      transcript: `${dir}/subagents/workflows/${f.run}/agent-${aid}.jsonl`,
      state: { result: "completed", failed: "failed" }[a.end] ?? (state === "completed" ? "killed" : state),
    }));
    const done = agents.filter((a) => a.state === "completed").length;
    return {
      provider: "claude",
      kind: "workflow",
      id,
      label: f.name || id,
      started: f.at,
      ...end,
      summary: end.summary ?? f.summary,
      count: `${done}/${agents.length}`,
      agents: [...agents.filter((a) => a.state === "running"), ...agents.filter((a) => a.state !== "running").reverse()],
    };
  });

  return {
    status: SESSION_STATUS[session.status] ?? null,
    title: null,
    cwd: typeof session.cwd === "string" && session.cwd.trim() ? session.cwd.trim() : null,
    tasks: sortTasks([...subagents, ...shells, ...monitors, ...workflows], on),
  };
}

// A subagent's steps from the tail of its Claude Code transcript.
function parseSteps(text) {
  const steps = [];
  forEachLine(text, (line) => {
    const e = JSON.parse(line);
    if (e.type !== "assistant") return;
    for (const c of e.message?.content ?? []) {
      if (c.type === "text" && c.text?.trim()) steps.push(formatTextStep(c.text));
      if (c.type === "tool_use") {
        const i = c.input ?? {};
        steps.push(formatToolStep(c.name, i.description ?? i.command ?? i.file_path ?? i.pattern ?? i.url ?? i.query ?? ""));
      }
    }
  });
  return steps;
}

const sendMessagePrompt = (task, text) =>
  `Send this message to your subagent "${task.label}" (agent id ${task.id}) with SendMessage: ${text}`;

export const claudeProvider = {
  id: "claude",
  app: "claude-code",
  label: "Claude Code",
  processNames: ["claude"],
  readSession,
  parseSteps,
  sendMessagePrompt,
};
