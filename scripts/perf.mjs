#!/usr/bin/env node
// Times ynm commands, hooks and the stdio MCP server against throwaway stores
// (docs/reference/performance.md). Everything is written under one temporary folder: HOME,
// YNM_HOME, XDG_STATE_HOME and TMPDIR all point into it, as does YNR_SPOOL in the telemetry runs
// that set it, and the only remote is a bare repository in it, so nothing reaches the network or
// your own memory.
//
//   make build
//   node scripts/perf.mjs --bin release=/path/to/ynm --bin develop=/path/to/other/ynm
//
// Options: --bin name=path (repeatable; a .js file is run with node), --runs N (warm runs, 7),
// --distributed N (4300 records), --personal N (1600), --only <substring of a case name>,
// --json <file>, --keep (leave the temporary folder).
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { cpus, loadavg, release, tmpdir, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { generateCorpus } from "../packages/evals/dist/generator.js";

const { values: opts } = parseArgs({
  options: {
    bin: { type: "string", multiple: true },
    runs: { type: "string", default: "7" },
    distributed: { type: "string", default: "4300" },
    personal: { type: "string", default: "1600" },
    only: { type: "string" },
    json: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
if (!opts.bin?.length) throw new Error("give at least one --bin name=path");
const bins = opts.bin.map((b) => {
  const [name, ...path] = b.split("=");
  return { name, path: resolve(path.join("=")) };
});
const RUNS = Number(opts.runs);
const root = realpathSync(mkdtempSync(join(tmpdir(), "ynm-perf-")));
const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();

// A `git` in front of the real one that records each call, used only by the counting runs.
const shim = join(root, "shim");
mkdirSync(shim);
writeFileSync(join(shim, "git"), `#!/bin/sh\necho "$*" >> "$GIT_CALLS"\nexec '${realGit}' "$@"\n`);
chmodSync(join(shim, "git"), 0o755);

function envFor(dir, extra = {}) {
  const env = {
    PATH: process.env.PATH,
    HOME: join(dir, "home"),
    YNM_HOME: join(dir, "home", ".ynm"),
    XDG_STATE_HOME: join(dir, "home", "state"),
    TMPDIR: join(dir, "tmp"),
    YNM_NO_CLAUDE_CLI: "1",
    OTEL_SDK_DISABLED: "true",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "perf",
    GIT_AUTHOR_EMAIL: "perf@example.invalid",
    GIT_COMMITTER_NAME: "perf",
    GIT_COMMITTER_EMAIL: "perf@example.invalid",
    ...extra,
  };
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  return env;
}

const argv = (path, args) =>
  path.endsWith(".js") ? [process.execPath, [path, ...args]] : [path, args];

function run(path, args, { cwd, env, input = "" }) {
  const [cmd, a] = argv(path, args);
  const t = process.hrtime.bigint();
  const r = spawnSync(cmd, a, { cwd, env, input, encoding: "utf8", maxBuffer: 64 << 20 });
  const ms = Number(process.hrtime.bigint() - t) / 1e6;
  if (r.status !== 0)
    throw new Error(`${path} ${args.join(" ")} exited ${r.status}: ${r.stderr || r.stdout}`);
  return { ms, out: r.stdout };
}

const git = (cwd, env, ...args) => execFileSync("git", args, { cwd, env, stdio: "pipe" });

/** Time from starting `ynm serve` to the answer of each request in turn, over stdio. */
function serve(path, { cwd, env }) {
  const [cmd, a] = argv(path, ["serve"]);
  const t = process.hrtime.bigint();
  const child = spawn(cmd, a, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
  const at = () => Number(process.hrtime.bigint() - t) / 1e6;
  const send = (m) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
  return new Promise((done, fail) => {
    const marks = {};
    let buf = "";
    let err = "";
    const timer = setTimeout(() => fail(new Error(`serve timed out: ${err}`)), 120_000);
    child.stderr.on("data", (d) => {
      err += d;
    });
    child.stdout.on("data", (d) => {
      buf += d;
      for (let nl = buf.indexOf("\n"); nl >= 0; nl = buf.indexOf("\n")) {
        const msg = JSON.parse(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
        if (msg.error || msg.result?.isError) fail(new Error(JSON.stringify(msg)));
        if (msg.id === 1) {
          marks.initialize = at();
          send({ method: "notifications/initialized" });
          send({ id: 2, method: "tools/list" });
        } else if (msg.id === 2) {
          marks.tools = at();
          send({
            id: 3,
            method: "tools/call",
            params: { name: "memory_recall", arguments: { text: QUERY } },
          });
        } else if (msg.id === 3) {
          marks.recall = at();
          child.stdin.end();
        }
      }
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (marks.recall === undefined) fail(new Error(`serve exited ${code}: ${err}`));
      else done({ ...marks, exit: at() });
    });
    send({
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "perf", version: "1" },
      },
    });
  });
}

// ---- the stores, built once with the first binary and copied for each ----
const QUERY = "which database does the billing service use";
const months = ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"];
const jsonl = (o) => generateCorpus({ months, ...o }).records.map((r) => JSON.stringify(r)).join("\n");

function fixture(dir) {
  for (const d of ["home", "tmp", "project"]) mkdirSync(join(dir, d), { recursive: true });
  const env = envFor(dir);
  const project = join(dir, "project");
  const bare = join(dir, "remote.git");
  git(dir, env, "init", "--bare", "-q", bare);
  git(project, env, "init", "-q", "-b", "main");
  writeFileSync(join(project, "README.md"), "perf\n");
  git(project, env, "add", "README.md");
  git(project, env, "commit", "-q", "-m", "first");
  git(project, env, "remote", "add", "origin", bare);
  git(project, env, "push", "-q", "origin", "main");
  const bin = bins[0].path;
  run(bin, ["init", "--no-clients", "--no-hooks"], { cwd: project, env });
  run(bin, ["init", "--personal"], { cwd: project, env });
  const sets = [
    ["distributed", Number(opts.distributed), ["common", "org/acme/project/web", "seat/a", "seat/b"], 7],
    ["personal", Number(opts.personal), ["user/test", "user/test/notes"], 11],
  ];
  for (const [level, count, namespaces, seed] of sets) {
    const file = join(dir, `${level}.jsonl`);
    writeFileSync(file, jsonl({ level, count, namespaces, seed }));
    run(bin, ["import", file], { cwd: project, env });
    rmSync(file);
  }
  run(bin, ["sync"], { cwd: project, env });
  run(bin, ["recall", "--text", QUERY], { cwd: project, env });
}

const template = join(root, "template");
fixture(template);
const where = new Map();
for (const b of bins) {
  const dir = join(root, b.name);
  cpSync(template, dir, { recursive: true });
  git(join(dir, "project"), envFor(dir), "remote", "set-url", "origin", join(dir, "remote.git"));
  where.set(b.name, dir);
}

const size = (p) =>
  statSync(p).isDirectory()
    ? readdirSync(p).reduce((n, f) => n + size(join(p, f)), 0)
    : statSync(p).size;

// ---- the cases ----
const hook = (event, more = {}) =>
  JSON.stringify({ session_id: "perf", cwd: ".", hook_event_name: event, ...more });
let serial = 0;
const remember = () => [
  "remember",
  "--type",
  "semantic",
  "--level",
  "distributed",
  "--content",
  `perf note ${serial}: job ${serial++} runs nightly`,
];
const dropIndex = (dir) => {
  for (const p of [join(dir, "home", ".ynm", "index"), join(dir, "project", ".ynm", "index")])
    rmSync(p, { recursive: true, force: true });
};
const cases = [
  { name: "version", args: () => ["--version"] },
  { name: "help", args: () => ["--help"] },
  { name: "status", args: () => ["status"] },
  { name: "recall", args: () => ["recall", "--text", QUERY] },
  { name: "recall, no index", args: () => ["recall", "--text", QUERY], before: dropIndex, few: true },
  { name: "context", args: () => ["context"] },
  { name: "session start", args: () => ["session", "start"] },
  { name: "remember", args: remember },
  { name: "sync, nothing to send", args: () => ["sync"], prepare: "sync" },
  { name: "sync, one new memory", args: () => ["sync"], beforeRun: remember },
  { name: "hook session-start", args: () => ["hook", "session-start"], input: hook("SessionStart") },
  {
    name: "hook prompt",
    args: () => ["hook", "prompt"],
    input: hook("UserPromptSubmit", { prompt: QUERY }),
  },
  { name: "hook stop", args: () => ["hook", "stop"], input: hook("Stop") },
];
const telemetryCases = [
  "version",
  "status",
  "recall",
  "remember",
  "sync, nothing to send",
  "sync, one new memory",
  "hook session-start",
  "serve",
];
const wanted = (name) => !opts.only || name.includes(opts.only);

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const summary = (xs) => ({
  cold: Math.round(xs[0]),
  median: Math.round(median(xs.slice(1))),
  min: Math.round(Math.min(...xs.slice(1))),
  max: Math.round(Math.max(...xs.slice(1))),
});

function once(b, c, extra) {
  const dir = where.get(b.name);
  const cwd = join(dir, "project");
  const env = envFor(dir, extra);
  c.before?.(dir);
  if (c.beforeRun) run(b.path, c.beforeRun(), { cwd, env: envFor(dir) });
  return run(b.path, c.args(), { cwd, env, input: c.input });
}

const results = { commands: {}, serve: {}, telemetry: {}, git: {} };
const note = (m) => process.stderr.write(`${m}\n`);

// The first run of a binary the machine has not run before.
if (wanted("first run of a new binary")) {
  note("first run of a new binary");
  results.firstRun = {};
  for (const b of bins.filter((b) => !b.path.endsWith(".js"))) {
    const times = [];
    for (let i = 0; i < 3; i++) {
      const copy = join(root, `new-${b.name}-${i}`);
      cpSync(b.path, copy);
      times.push(Math.round(run(copy, ["--version"], { cwd: root, env: envFor(where.get(b.name)) }).ms));
      rmSync(copy);
    }
    results.firstRun[b.name] = times;
  }
}

for (const c of cases.filter((c) => wanted(c.name))) {
  note(c.name);
  const times = new Map(bins.map((b) => [b.name, []]));
  if (c.prepare)
    for (const b of bins) once(b, { args: () => [c.prepare] });
  for (let i = 0; i <= (c.few ? 3 : RUNS); i++)
    for (const b of bins) times.get(b.name).push(once(b, c).ms);
  results.commands[c.name] = Object.fromEntries(bins.map((b) => [b.name, summary(times.get(b.name))]));
}

if (wanted("serve")) {
  note("serve");
  const marks = new Map(bins.map((b) => [b.name, []]));
  for (let i = 0; i <= RUNS; i++)
    for (const b of bins) {
      const dir = where.get(b.name);
      marks.get(b.name).push(await serve(b.path, { cwd: join(dir, "project"), env: envFor(dir) }));
    }
  for (const step of ["initialize", "tools", "recall", "exit"])
    results.serve[step] = Object.fromEntries(
      bins.map((b) => [b.name, summary(marks.get(b.name).map((m) => m[step]))])
    );
}

// Telemetry off and into a scratch spool, run in turn.
for (const name of telemetryCases.filter(wanted)) {
  note(`telemetry: ${name}`);
  const c = cases.find((c) => c.name === name);
  results.telemetry[name] = {};
  for (const b of bins) {
    const dir = where.get(b.name);
    const spool = join(dir, "spool");
    const settings = { off: {}, spool: { OTEL_SDK_DISABLED: undefined, YNR_SPOOL: spool } };
    const times = { off: [], spool: [] };
    if (c?.prepare) once(b, { args: () => [c.prepare] });
    for (let i = 0; i <= RUNS; i++)
      for (const [k, extra] of Object.entries(settings))
        times[k].push(
          c
            ? once(b, c, extra).ms
            : (await serve(b.path, { cwd: join(dir, "project"), env: envFor(dir, extra) })).exit
        );
    let spooled = 0;
    try {
      spooled = size(spool);
    } catch {}
    results.telemetry[name][b.name] = {
      off: summary(times.off).median,
      spool: summary(times.spool).median,
      spoolBytesPerRun: Math.round(spooled / (RUNS + 1)),
    };
    rmSync(spool, { recursive: true, force: true });
  }
}

// git calls of one run of each case, not timed.
for (const c of cases.filter((c) => wanted(c.name))) {
  results.git[c.name] = {};
  for (const b of bins) {
    const calls = join(root, "git-calls");
    writeFileSync(calls, "");
    const dir = where.get(b.name);
    const env = envFor(dir, { PATH: `${shim}:${process.env.PATH}`, GIT_CALLS: calls });
    const cwd = join(dir, "project");
    if (c.prepare) run(b.path, [c.prepare], { cwd, env: envFor(dir) });
    c.before?.(dir);
    if (c.beforeRun) run(b.path, c.beforeRun(), { cwd, env: envFor(dir) });
    writeFileSync(calls, "");
    run(b.path, c.args(), { cwd, env, input: c.input });
    const lines = readFileSync(calls, "utf8").split("\n").filter(Boolean);
    results.git[c.name][b.name] = { total: lines.length, distinct: new Set(lines).size };
  }
}

const first = where.get(bins[0].name);
const refs = (gitDir) =>
  execFileSync("git", ["--git-dir", gitDir, "for-each-ref", "refs/notes"], { encoding: "utf8" })
    .split("\n")
    .filter(Boolean).length;
results.setup = {
  date: new Date().toISOString(),
  machine: `${cpus()[0].model}, ${cpus().length} CPUs, ${Math.round(totalmem() / 2 ** 30)} GB`,
  os: `darwin ${release()}`,
  load: loadavg().map((n) => Number(n.toFixed(1))),
  runs: RUNS,
  records: { distributed: Number(opts.distributed), personal: Number(opts.personal) },
  versions: Object.fromEntries(
    bins.map((b) => [b.name, once(b, { args: () => ["--version"] }).out.trim()])
  ),
  refs: {
    project: refs(join(first, "project", ".git")),
    personal: refs(join(first, "home", ".ynm", "store.git")),
  },
  bytes: {
    projectGit: size(join(first, "project", ".git")),
    personalStore: size(join(first, "home", ".ynm", "store.git")),
  },
};
const text = JSON.stringify(results, null, 2);
if (opts.json) writeFileSync(resolve(opts.json), `${text}\n`);
console.log(text);
if (opts.keep) note(`kept ${root}`); // for looking into a slow case
else rmSync(root, { recursive: true, force: true });
