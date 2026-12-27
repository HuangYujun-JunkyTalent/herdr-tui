// Antigravity (agy) session reader and task/transcript parser.
import { exec } from "herdr";
import {
  extractTagBlocks,
  fileUriToPath,
  forEachLine,
  formatTextStep,
  formatToolStep,
  parseMessageHeader,
  sortTasks,
  unquoteArg,
} from "./common.js";

// Antigravity runs subagents, background commands, schedules and workflows inside its own
// process. A live `agy` process holds an open lock file at
// ~/.gemini/antigravity-cli/presence/<convId>.lock, which maps its pid to its conversation id.
// Its transcript sits at brain/<convId>/.system_generated/logs/transcript.jsonl, its optional
// user title sits in annotations/<convId>.pbtxt, and conversation_summaries.db (when sqlite3 is
// available) carries live run states for the session and its spawned subagents.
const AGY_SCRIPT = `
base="$HOME/.gemini/antigravity-cli"
[ -d "$base" ] || exit 0
if command -v lsof >/dev/null 2>&1; then
  ids=$(lsof -Fn -p "$1" 2>/dev/null | sed -n 's|^n.*/\\.gemini/antigravity-cli/presence/\\([^/]*\\)\\.lock$|\\1|p')
else
  ids=$(for fd in /proc/"$1"/fd/*; do readlink "$fd" 2>/dev/null; done | sed -n 's|.*/\\.gemini/antigravity-cli/presence/\\([^/]*\\)\\.lock$|\\1|p')
fi
[ -n "$ids" ] || exit 0
id=""
newest=""
for cand in $ids; do
  case "$cand" in *[!0-9a-fA-F-]*|"") continue;; esac
  t="$base/brain/$cand/.system_generated/logs/transcript.jsonl"
  [ -f "$t" ] && cand_ref="$t" || cand_ref="$base/presence/$cand.lock"
  if [ -z "$id" ] || [ "$cand_ref" -nt "$newest" ]; then
    id="$cand"
    newest="$cand_ref"
  fi
done
[ -n "$id" ] || exit 0
echo "I $id"
echo "B $base"
ann="$base/annotations/$id.pbtxt"
[ -f "$ann" ] && printf 'A %s\\n' "$(tr -d '\\n' < "$ann")"
db="$base/conversation_summaries.db"
if [ -f "$db" ] && command -v sqlite3 >/dev/null 2>&1; then
  sep=$(printf '\\t')
  sql="SELECT conversation_id, status, not_fully_idle, killed, agent_name, title, parent_conversation_id, spawner_conversation_id, last_modified_time, workspace_uris FROM conversation_summaries WHERE conversation_id = '$id' OR parent_conversation_id = '$id' OR spawner_conversation_id = '$id';"
  (sqlite3 -readonly -noheader -separator "$sep" "$db" ".timeout 1000" "$sql" 2>/dev/null || sqlite3 -noheader -separator "$sep" "$db" ".timeout 1000" "$sql" 2>/dev/null) | sed 's/^/D /'
fi
t="$base/brain/$id/.system_generated/logs/transcript.jsonl"
[ -f "$t" ] || exit 0
echo "T $t"
grep -F -e '"type":"PLANNER_RESPONSE"' -e 'Tool is running as a background task with task id:' -e 'Created the following subagent:' -e '"type":"SYSTEM_MESSAGE"' "$t" |
  grep -E '"(invoke_subagent|run_command|run_workflow|schedule)"|Tool is running as a background task with task id:|Created the following subagent:|"type":"SYSTEM_MESSAGE"'
exit 0
`;

// Antigravity's run status strings -> list status words.
const SESSION_STATUS = {
  CASCADE_RUN_STATUS_RUNNING: "working",
  CASCADE_RUN_STATUS_BUSY: "working",
  CASCADE_RUN_STATUS_CANCELING: "idle",
  CASCADE_RUN_STATUS_IDLE: "idle",
};

const toMs = (iso) => {
  const n = Date.parse(iso);
  return Number.isFinite(n) ? n : 0;
};

// Decodes a pbtxt string field like `title:"check-fund"`.
function parsePbtxtTitle(line) {
  const m = line.match(/\btitle\s*:\s*"((?:\\.|[^"\\])*)"/);
  if (!m) return null;
  try { return JSON.parse(`"${m[1]}"`); } catch { return m[1]; }
}

// Reads clean string args from a tool_call in agy's transcript.jsonl.
function callArgs(tc) {
  const out = {};
  for (const [k, v] of Object.entries(tc?.args ?? {})) out[k] = unquoteArg(v);
  return out;
}

// Extracts the JSON payload from an `invoke_subagent` GENERIC response.
function parseSubagentCreated(content) {
  const m = content.match(/^Created the following subagent:\s*(\{[\s\S]*?\n\})/m);
  if (!m) return null;
  try {
    const obj = JSON.parse(m[1]);
    return obj?.conversationId && /^[0-9a-fA-F-]+$/.test(obj.conversationId) ? obj : null;
  } catch {
    return null;
  }
}

// Parses a background task completion message body into state + summary.
function parseTaskCompletion(content) {
  const exitMatch = content.match(/Command exited with code (-?\d+)/);
  if (exitMatch) {
    const code = Number(exitMatch[1]);
    return {
      state: code === 0 ? "completed" : "failed",
      summary: exitMatch[0],
    };
  }
  if (/failed|error/i.test(content) && !/finished with result/i.test(content)) {
    return { state: "failed", summary: content.split("\n")[0]?.trim() };
  }
  if (/cancell?ed|killed|terminated/i.test(content)) {
    return { state: "killed", summary: content.split("\n")[0]?.trim() };
  }
  const firstLine = content.split("\n").map((l) => l.trim()).find(Boolean);
  return { state: "completed", summary: firstLine };
}

// Maps a conversation_summaries.db row into a normalized task state.
function subagentStateFromDb(row) {
  if (row.killed) return "killed";
  if (row.status === "CASCADE_RUN_STATUS_RUNNING" || row.status === "CASCADE_RUN_STATUS_BUSY" || row.notFullyIdle) {
    return "running";
  }
  if (row.status === "CASCADE_RUN_STATUS_IDLE" || row.status === "CASCADE_RUN_STATUS_CANCELING") {
    return "completed";
  }
  return null;
}

// Parses a JSON array of workspace URIs (e.g. '["file:///path/to/repo"]') into the first local path.
function parseWorkspaceUri(raw) {
  if (!raw) return null;
  try {
    const list = JSON.parse(raw);
    const first = Array.isArray(list) ? list.find((u) => typeof u === "string" && u.trim()) : null;
    const path = first ? fileUriToPath(first) : null;
    return path && path.trim() ? path.trim() : null;
  } catch {
    return null;
  }
}

// Parses an agy DB summary line (`D col1\tcol2...`).
function parseDbRow(line) {
  const parts = line.slice(2).split("\t");
  if (parts.length < 8) return null;
  return {
    id: parts[0],
    status: parts[1],
    notFullyIdle: parts[2] === "1" || parts[2] === "true",
    killed: parts[3] === "1" || parts[3] === "true",
    agentName: parts[4] || null,
    title: parts[5] || null,
    parent: parts[6] || null,
    spawner: parts[7] || null,
    updatedAt: parts[8] ? toMs(parts[8].replace(" ", "T")) : 0,
    cwd: parseWorkspaceUri(parts[9]),
  };
}

// Reads the current conversation's state, title fallback, and tasks for an `agy` pid.
async function readSession(pid, on = null) {
  const r = await exec("sh", ["-c", AGY_SCRIPT, "sh", String(pid)], { on, timeout: 10000 }).catch(() => null);
  if (!r || r.code !== 0) return undefined;
  if (!r.stdout) return null;

  let convId = null;
  let baseDir = null;
  let transcript = null;
  let annotationTitle = null;
  const dbRows = new Map();
  // Maps step_index of a GENERIC result to the tool call that spawned it.
  const callsByStep = new Map();
  // Background tasks keyed by full id (`<convId>/task-<N>`).
  const bgTasks = new Map();
  // Subagents keyed by conversation id.
  const subagents = new Map();
  // Completion / reply messages keyed by sender id.
  const messages = new Map();

  forEachLine(r.stdout, (line) => {
    if (line.startsWith("I ")) {
      convId = line.slice(2).trim();
    } else if (line.startsWith("B ")) {
      baseDir = line.slice(2).trim();
    } else if (line.startsWith("T ")) {
      transcript = line.slice(2).trim();
    } else if (line.startsWith("A ")) {
      annotationTitle = parsePbtxtTitle(line.slice(2)) || annotationTitle;
    } else if (line.startsWith("D ")) {
      const row = parseDbRow(line);
      if (row?.id) dbRows.set(row.id, row);
    } else if (line.startsWith("{")) {
      const e = JSON.parse(line);
      const at = toMs(e.created_at);
      if (e.type === "PLANNER_RESPONSE" && Array.isArray(e.tool_calls)) {
        e.tool_calls.forEach((tc, idx) => {
          callsByStep.set(e.step_index + 1 + idx, {
            name: tc.name,
            args: callArgs(tc),
            at,
          });
        });
      } else if (e.type === "GENERIC") {
        const content = String(e.content ?? "");
        const call = callsByStep.get(e.step_index);
        if (/^Tool is running as a background task with task id:\s*\S+/m.test(content)) {
          const taskId = content.match(/^Tool is running as a background task with task id:\s*(\S+)/m)?.[1];
          const desc = content.match(/^Task Description:\s*([^\n]+)/m)?.[1]?.trim();
          const logUri = content.match(/^Task logs are available at:\s*(\S+)/m)?.[1];
          if (taskId && /^[0-9a-fA-F-]+\/task-\d+$/.test(taskId)) {
            const toolName = call?.name;
            const kind = toolName === "run_workflow" ? "workflow" : toolName === "schedule" ? "monitor" : "shell";
            const command = call?.args?.CommandLine ?? desc;
            const label = call?.args?.toolSummary ?? call?.args?.Description ?? desc ?? taskId.split("/").at(-1);
            const expires = kind === "monitor" && call?.args?.DurationSeconds
              ? at + Number(call.args.DurationSeconds) * 1000
              : kind === "monitor" ? null : undefined;
            bgTasks.set(taskId, {
              id: taskId,
              kind,
              tipLabel: kind === "monitor" ? "schedule" : undefined,
              label,
              command: kind === "monitor" ? (call?.args?.CronExpression || `${call?.args?.DurationSeconds ?? "?"}s` + (call?.args?.Prompt ? ` · ${call.args.Prompt}` : "")) : command,
              output: fileUriToPath(logUri),
              started: call?.at || at,
              expires,
              events: kind === "monitor" ? 0 : undefined,
              summary: call?.args?.Description,
              liveStatus: e.status,
            });
          }
        } else if (/^Created the following subagent:\s*\{/m.test(content)) {
          const created = parseSubagentCreated(content);
          if (created) {
            const subId = created.conversationId;
            subagents.set(subId, {
              id: subId,
              label: call?.args?.Role || call?.args?.TypeName || subId.slice(0, 8),
              type: call?.args?.TypeName || "subagent",
              transcript: fileUriToPath(created.logAbsoluteUri),
              started: call?.at || at,
            });
          }
        }
      } else if (e.type === "SYSTEM_MESSAGE") {
        for (const block of extractTagBlocks(String(e.content ?? ""), "SYSTEM_MESSAGE")) {
          const msg = parseMessageHeader(block);
          if (!msg?.sender) continue;
          const msgAt = toMs(msg.timestamp) || at;
          const prev = messages.get(msg.sender);
          messages.set(msg.sender, {
            at: msgAt,
            content: msg.content,
            count: (prev?.count ?? 0) + 1,
          });
        }
      }
    }
  });

  if (!convId) return undefined;

  const sessionRow = dbRows.get(convId);
  const sessionStatus = sessionRow ? (SESSION_STATUS[sessionRow.status] ?? null) : null;
  const sessionTitle = sessionRow?.title || annotationTitle || null;
  const sessionCwd = sessionRow?.cwd || null;

  // Build normalized background shell / schedule / workflow tasks.
  const tasks = [];
  for (const [taskId, t] of bgTasks) {
    const msg = messages.get(taskId);
    let state = "running";
    let ended = null;
    let summary = t.summary;
    let delivered = false;
    if (msg) {
      const done = parseTaskCompletion(msg.content);
      state = done.state;
      ended = msg.at;
      summary = done.summary ?? summary;
      delivered = true;
    } else if (t.liveStatus === "ERROR") {
      state = "failed";
      ended = t.started;
    }
    const base = {
      provider: "agy",
      kind: t.kind,
      id: taskId,
      label: t.label,
      command: t.command,
      output: t.output,
      started: t.started,
      state,
      ended,
      summary,
      delivered,
    };
    if (t.kind === "monitor") {
      base.tipLabel = t.tipLabel;
      base.expires = t.expires;
      base.events = msg?.count ?? 0;
    } else if (t.kind === "workflow") {
      base.count = state === "completed" ? "done" : "0";
      base.agents = [];
    }
    tasks.push(base);
  }

  // Merge subagents discovered from transcript and conversation_summaries.db.
  const allSubIds = new Set(subagents.keys());
  for (const [id, row] of dbRows) {
    if (id !== convId && (row.parent === convId || row.spawner === convId)) allSubIds.add(id);
  }
  for (const subId of allSubIds) {
    const meta = subagents.get(subId);
    const row = dbRows.get(subId);
    const msg = messages.get(subId);
    const dbState = row ? subagentStateFromDb(row) : null;
    const state = dbState ?? (msg ? "completed" : "running");
    const ended = state === "running" ? null : (msg?.at || row?.updatedAt || null);
    const transcriptPath = meta?.transcript ?? (baseDir ? `${baseDir}/brain/${subId}/.system_generated/logs/transcript.jsonl` : null);
    tasks.push({
      provider: "agy",
      kind: "agent",
      id: subId,
      label: meta?.label || row?.title || row?.agentName || subId.slice(0, 8),
      type: meta?.type || row?.agentName || "subagent",
      transcript: transcriptPath,
      started: meta?.started || row?.updatedAt || 0,
      state,
      ended,
      summary: msg ? msg.content.split("\n").map((l) => l.trim()).find(Boolean) : undefined,
      delivered: Boolean(msg),
    });
  }

  if (!transcript && !tasks.length && !sessionRow) return null;

  return {
    status: sessionStatus,
    title: sessionTitle,
    cwd: sessionCwd,
    tasks: sortTasks(tasks, on),
  };
}

// A subagent's steps from the tail of its Antigravity transcript.
function parseSteps(text) {
  const steps = [];
  forEachLine(text, (line) => {
    const e = JSON.parse(line);
    if (e.type !== "PLANNER_RESPONSE") return;
    if (typeof e.content === "string" && e.content.trim()) {
      steps.push(formatTextStep(e.content));
    }
    for (const tc of e.tool_calls ?? []) {
      const a = callArgs(tc);
      const detail = a.toolSummary ?? a.CommandLine ?? a.Path ?? a.Role ?? a.Description ?? a.Prompt ?? a.query ?? "";
      steps.push(formatToolStep(tc.name, detail));
    }
  });
  return steps;
}

const sendMessagePrompt = (task, text) =>
  `Send this message to your subagent "${task.label}" (conversationId ${task.id}) with send_message: ${text}`;

export const agyProvider = {
  id: "agy",
  app: "antigravity",
  label: "Antigravity",
  processNames: ["agy"],
  readSession,
  parseSteps,
  sendMessagePrompt,
};
