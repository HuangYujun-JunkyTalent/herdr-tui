// Modified from the mod `spaces` 0.1.12 shipped with the Herdr app, under the Apache License 2.0.
// Workspace spaces: stable colored avatars, worktrees under their checkout,
// grouped by machine when more than one is known. After a space's name, the repo
// its first terminal is in now, only where unusual: branch, ahead/behind. Agent state lives in the agents list, not here. Click to
// switch, right-click for its menu, drag to reorder. Drag a machine's header to reorder the machines.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, machines, panes, run, openOverlay, exec, hc, theme, shared, setShared, watchFolder, window, layout, layoutOptions } from "herdr";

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
// "Look" Herdr rounds the rows and heads the list "Spaces", as the official spaces list does.
const herdrLook = () => layoutOptions().look === "herdr";
const corner = () => (herdrLook() ? 7 : 0);
// "Space marks": a color dot or a colored square with the first letter, else the TUI's ▸ and ·,
// which the Herdr look replaces with the dot.
function marks() {
  const v = layoutOptions().space_marks;
  return v === "color" || v === "letter" ? v : herdrLook() ? "color" : "tui";
}
// The strong colors of the official spaces list, which keep a white letter readable.
const STRONG = { ansi6: "#1b8a7e", ansi3: "#c8653a", ansi4: "#3f74d9", ansi5: "#7461e0", ansi2: "#2f8f55", ansi1: "#c24f84" };
const fillOf = (t, color, letter) => (letter && STRONG[color ?? "ansi6"]) || (/^#[0-9a-f]{6}$/i.test(color ?? "") ? color : t[color ?? "ansi6"] ?? t.ansi6);
// The leading emoji of a name, or its first letter.
const EMOJI = /^(?:\p{Regional_Indicator}{2}|\p{Extended_Pictographic}\uFE0F?(?:\u200D\p{Extended_Pictographic}\uFE0F?)*)/u;
function mark(t, w, color, kind) {
  if (kind === "letter") return h_flex().size(scaled(18)).flex_none().rounded(5).bg(fillOf(t, color, true))
    .items_center().justify_center().text_size(scaled(10.5)).font_bold().text_color("#ffffff")
    .child(EMOJI.exec(w.name)?.[0] ?? ([...w.name][0]?.toUpperCase() ?? "?"));
  return h_flex().w(scaled(12)).flex_none().items_center().justify_center()
    .child(div().size(scaled(7)).rounded_full().bg(fillOf(t, color, false)));
}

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

// Where a space is now: its first terminal's agent working folder or live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
function agentCwd(p, cwds) {
  return p?.terminal && cwds && typeof cwds === "object" ? cwds[p.terminal] || null : null;
}
function place(s, ps, cwds = shared("tui-agents.cwds")) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  for (const p of ps) {
    if (!tabs.has(p.tab)) continue;
    const cwd = agentCwd(p, cwds) || p.cwd;
    if (cwd) return cwd;
  }
  return s.folder;
}
const rowHeight = ({ tree }) => spaced(tree ? 28 : 30);
const where = (s, ps, cwds = shared("tui-agents.cwds")) => JSON.stringify([s.machine ?? null, place(s, ps, cwds)]);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;

// A space speaks up only when something in it needs you.
export function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

export function tone(t, status) {
  return t[status] ?? t.unknown;
}

export default class Spaces extends View {
  init(_props, cx) {
    this.git = {}; // where() -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // where() -> when it was last looked at
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    this.pending = new Set(); // where()s to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its where() at the last look
    this.watching = new Map(); // local repos' git folders -> their pending watch
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.machines = [];
    this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
    for (const state of Object.values(this.reconnecting)) state.busy = false;
    this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]"));
    // The machines in the order they were dragged into, "" for this computer.
    this.order = JSON.parse(localStorage.getItem("machines.order") ?? "[]");
    this.headPressed = null; // the "" or name of the header held down
    this.headOver = null; // the header it is over
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => this.refreshMachines(cx));
    // `git status` walks the whole tree, on another machine a process there:
    // only when its answer could have changed (see `due`).
    cx.timer.every(250, (cx) => this.checkNew(cx));
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id))) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    const cwds = shared("tui-agents.cwds");
    for (const s of sp) at[s.id] = where(s, ps, cwds);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try {
        const r = await hc(["machine", "ls", "--json"]);
        if (r.code === 0) {
          const all = JSON.parse(r.stdout).machines ?? [];
          this.machines = all.filter((m) => !m.temporary);
          // The picker and the sidebar read the list from here, so their menus need not wait for hc.
          if (JSON.stringify(all) !== JSON.stringify(shared("tui-spaces.machines") ?? null)) setShared("tui-spaces.machines", all);
        }
      } catch {}
      cx.notify();
    });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        for (const key of keys) await this.check(key, cx);
      }
      const used = new Set(Object.values(this.git).filter(Boolean).map((g) => JSON.parse(g.repo)).filter(([on]) => !on).map(([, repo]) => repo));
      for (const [repo, pending] of this.watching) if (!used.has(repo)) { this.watching.delete(repo); pending.cancel(); }
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // No optional locks: a status that touched the index would wake the watch again.
      // Writes nothing under .git (index lock, fsmonitor cookie): watch() would wake on it.
      const r = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch"], { cwd, on });
      if (r.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.stderr)) this.unsure.add(key);
        this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const [top, common] = await Promise.all([
        exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }),
        exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
      ]);
      const repo = common.stdout.trim();
      const name = repo.endsWith("/.git") ? base(repo.slice(0, -5)) : base(repo).replace(/\.git$/, "");
      const info = { name, branch: null, ahead: 0, behind: 0, repo: JSON.stringify([on, repo]), linked: repo !== `${top.stdout.trim()}/.git` };
      for (const line of r.stdout.split("\n")) {
        if (line.startsWith("# branch.head ")) info.branch = line.slice(14);
        else if (line.startsWith("# branch.ab ")) {
          const [a, b] = line.slice(12).split(" ");
          info.ahead = Math.abs(parseInt(a, 10)) || 0;
          info.behind = Math.abs(parseInt(b, 10)) || 0;
        }
      }
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    let current;
    try { current = watchFolder(repo); } catch { return; }
    this.watching.set(repo, current);
    cx.spawn(async (cx) => {
      try {
        for (;;) {
          await current;
          if (this.watching.get(repo) !== current) return;
          const mine = JSON.stringify([null, repo]);
          this.refreshGit(Object.keys(this.git).filter((k) => this.git[k]?.repo === mine), cx);
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {}
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
  }

  menu(w) {
    // The menu takes the checkout this list already knows, so its items are all there at once:
    // "main" (a repo's own), "linked" (a worktree), or null (no repo, or not known yet).
    const g = this.git[where(w, panes())];
    const git = g ? (g.linked ? "linked" : "main") : null;
    // A popup is as tall as its items; height is only the most.
    openOverlay({ mod: "tui-menu", kind: "popup", width: scaled(200), height: scaled(260), props: { tab: "space", target: { id: w.id, git } } });
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered() {
    const sp = spaces(), ps = panes(), cwds = shared("tui-agents.cwds");
    const ready = (w) => this.shown.has(w.id) || where(w, ps, cwds) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) { this.shown.add(w.id); delete this.born[w.id]; }
    const list = sp.map((w, i) => ({ w, i, g: this.git[where(w, ps, cwds)] ?? null })).filter((r) => this.shown.has(r.w.id));
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: null });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      const kids = list.filter((k) => nested(k) && k.g.repo === r.g.repo);
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─" }));
    }
    return out;
  }

  // The rows, under a header per machine once one isn't this computer.
  grouped(t, collapsed) {
    const rows = this.ordered();
    const draw = (r) => (collapsed ? this.compact(r, t) : this.row(r, t));
    const remote = [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])].sort();
    const loading = m => {
      const layout = machines().find(k => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || spaces().some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = m => div().id(`machine-loading-${m ?? "local"}`).h(spaced(28)).flex_none().px(8).text_size(scaled(12)).text_color(t.dim).child(collapsed ? "…" : "Loading…");
    if (!remote.length) return loading(null) && !rows.length ? [loadingRow(null)] : rows.map(draw);
    // Dragged machines first, in their order, then the rest: this computer, then by name.
    const rank = m => { const n = this.order.indexOf(m ?? ""); return n < 0 ? Infinity : n; };
    const machineNames = [null, ...remote].map((m, n) => ({ m, n })).sort((a, b) => rank(a.m) - rank(b.m) || a.n - b.n).map(({ m }) => m);
    const keys = machineNames.map(m => m ?? "");
    return machineNames.flatMap((m, at) => {
      const key = m ?? "";
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      const repair = this.reconnecting[m];
      const machine = this.machines.find(k => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === "connected";
      const rebuilt = this.rebuilt(machine) || !!repair;
      const folded = this.folded.has(m);
      const from = keys.indexOf(this.headPressed);
      const stop = (_e, cx) => cx.stop_propagation();
      const head = h_flex().relative().id(`machine-${m ?? "local"}`).h(spaced(26)).flex_none().px(collapsed ? 2 : 8).gap(7).items_center().text_size(scaled(11)).text_color(t.dim)
        .rounded(corner()).cursor_pointer().hover(s => s.bg(t.hover))
        // As a dragged space: the held header is painted while it moves, and a line marks where it lands.
        .when(this.headPressed === key && this.headOver !== null && this.headOver !== key, el => el.bg("#6272a4"))
        .when(from >= 0 && this.headOver === key && from !== at, el => el.child(
          div().absolute().left(0).right(0).h(2).bg(t.accent)
            .when(from < at, line => line.bottom(0))
            .when(from > at, line => line.top(0)),
        ))
        .on_mouse_down("left", () => { this.headPressed = key; this.headOver = key; })
        .on_mouse_move((_e, cx) => {
          if (this.headPressed !== null && this.headOver !== key) { this.headOver = key; cx.notify(); }
        })
        .on_mouse_up("left", (_e, cx) => {
          const pressed = this.headPressed, over = this.headOver;
          this.headPressed = null;
          this.headOver = null;
          if (pressed === null) return;
          if (pressed !== key || over !== key) {
            if (over === key && pressed !== key) {
              const order = keys.filter(k => k !== pressed);
              order.splice(at, 0, pressed);
              this.order = order;
              localStorage.setItem("machines.order", JSON.stringify(order));
            }
          } else {
            folded ? this.folded.delete(m) : this.folded.add(m);
            localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
          }
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(scaled(13)).flex_none())
        .when(!collapsed, el => el.child(div().flex_1().truncate().child(m ?? "This computer"))
          .when(!connected && !rebuilt, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
          .when(rebuilt, el => el.child(h_flex().flex_none().gap(3).items_center()
            .child(div().max_w(scaled(140)).truncate().child(repair?.error || "rebuilt ·"))
            .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted)
              .hover(s => s.text_color(t.foreground))
              .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
              .on_mouse_down("left", stop)
              .on_click((_e, cx) => { cx.stop_propagation(); this.reconnect(machine, cx); })
              .child(repair?.busy ? "Connecting…" : "Connect"))))
          .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_mouse_down("left", stop)
            .on_click((_e, cx) => { cx.stop_propagation(); run("space.new", { machine: m ?? "" }); }).child("+")))
          .child(div().size(scaled(6)).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim))
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(scaled(11)).flex_none()));
      const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(spaced(28)).flex_none().px(8).gap(7).items_center().rounded(0)
        .text_size(scaled(12)).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new", { machine: m ?? "" }))
        .child(svg("mods/workspace-chrome/plus.svg").size(scaled(12))).when(!collapsed, el => el.child("New space there"));
      if (!collapsed && rebuilt) return [head];
      return [head, ...(folded ? [] : mine.length ? mine.map(draw) : [loading(m) ? loadingRow(m) : empty])];
    });
  }

  // Only what's unusual, after the name: "herdr \u00b7 spike \u21912 \u21931". The repo or
  // branch goes when the name already says it (a worktree is named after its branch),
  // and master/main go: nearly every space is on one.
  gitTail(g, tree, name, t) {
    const raw = g.branch ?? "detached";
    const same = (a) => a.toLowerCase() === name.toLowerCase();
    const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw;
    const repo = tree || same(g.name) ? "" : g.name;
    const where = [repo, branch].filter(Boolean).join(" \u00b7 ");
    return h_flex()
      .flex_1()
      .min_w(0)
      .gap(5)
      .justify_end()
      .items_center()
      .text_size(scaled(11.5))
      .text_color(t.dim)
      .when(Boolean(where), (el) => el.child(div().min_w(0).truncate().child(where)))
      .when(g.ahead > 0, (el) => el.child(div().flex_none().text_color(t.ansi2).child(`\u2191${g.ahead}`)))
      .when(g.behind > 0, (el) => el.child(div().flex_none().text_color(t.ansi1).child(`\u2193${g.behind}`)));
  }

  row({ w, i, g, tree }, t) {
    const on = w.active;
    return v_flex()
      .relative()
      .id(`space-${w.id}`)
      .px(8)
      .h(rowHeight({ tree }))
      .flex_none()
      .justify_center()
      .rounded(corner())
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      // As in the TUI, the held space is painted surface1 while it is dragged.
      .when(this.pressed === i && this.over !== null && this.over !== i, (el) => el.bg("#6272a4"))
      .when(this.pressed !== null && this.over === i && this.pressed !== i, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(this.pressed < i, line => line.bottom(0))
          .when(this.pressed > i, line => line.top(0)),
      ))
      .on_mouse_down("left", () => {
        this.pressed = i;
        this.over = i;
      })
      .on_mouse_move((_e, cx) => {
        const source = spaces()[this.pressed];
        const over = source && (source.machine ?? null) === (w.machine ?? null) ? i : null;
        if (this.pressed !== null && this.over !== over) {
          this.over = over;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_e, cx) => {
        const from = this.pressed;
        const over = this.over;
        this.pressed = null;
        this.over = null;
        if (from !== null && over === i && from !== i) run("space.move", { id: spaces()[from].id, index: i + 1 });
        else if (from === i) run("space.select", { id: w.id });
        cx.notify();
      })
      .on_mouse_down("right", () => this.menu(w))
      .child(
        h_flex()
          .gap(9)
          .items_center()
          .when(Boolean(tree), el => el.pl(22).child(svg("mods/workspace-chrome/branch.svg").size(scaled(13)).text_color(t.dim)))
          .when(!tree && marks() === "tui", el => el.child(div().w(scaled(12)).flex_none().text_color(w.active ? t.accent : t.muted).child(w.active ? "▸" : "·")))
          .when(!tree && marks() !== "tui", el => el.child(mark(t, w, this.colors?.[w.id], marks())))
          .child(div().flex_shrink(0).max_w(scaled(150)).truncate().text_color(t.foreground).child(w.name))
          .child(g ? this.gitTail(g, tree, w.name, t) : div().flex_1()),
      );
  }

  compact({ w, i }, t) {
    return h_flex()
      .id(`space-${w.id}`)
      .h(spaced(26))
      .flex_none()
      .justify_center()
      .gap(4)
      .rounded(corner())
      .when(w.active, (el) => el.bg(herdrLook() ? t.selected : t.raised))
      .hover((s) => s.bg(t.hover))
      .on_click(() => run("space.select", { id: w.id }))
      .when(marks() === "tui", el => el.child(div().text_color(w.active ? t.foreground : t.muted).child(String(i + 1))))
      .when(marks() !== "tui", el => el.child(mark(t, w, this.colors?.[w.id], marks())))
      .child(div().text_color(tone(t, w.status)).child(glyph(w.status)));
  }

  render() {
    const t = theme();
    const collapsed = narrow();
    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const sp = spaces();
    const ids = new Set(sp.map(p => p.id));
    const stored = shared("space.colors") ?? {};
    const kept = Object.fromEntries(Object.entries(stored).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(stored).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = c => Object.values(kept).filter(v => v === c).length;
      kept[p.id] = palette.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }
    if (changed) setShared("space.colors", kept);
    this.colors = kept;
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(scaled(13)).line_height(lineHeight())
      .child(h_flex().h(spaced(31)).pl(16).pr(10).items_center().justify_between().text_size(scaled(11.5)).text_color(t.dim)
        .when(!collapsed, el => el.child(herdrLook() ? div().font_medium().child("Spaces") : "machines"))
        .child(div().id("space-new").size(scaled(26)).flex_none().flex().items_center().justify_center().rounded(0).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => run("space.new")).child(svg("mods/workspace-chrome/plus.svg").size(scaled(14)))))
      .child(v_flex().flex_1().min_h(0).px(8).pb(padded(14)).overflow_y_scrollbar().mode("always")
        .on_mouse_up("left", (_e, cx) => { this.pressed = null; this.headPressed = null; this.headOver = null; cx.notify(); })
        .children(this.grouped(t, collapsed)));
  }
}
