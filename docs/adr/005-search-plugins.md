# ADR-005: Index and ranking plug-in seam

Status: accepted (2026-09-29)
Satisfies: FR-8, FR-9, FR-10, FR-11, NFR-2, NFR-13

## Context

The predecessor project had no index: every query scanned every note. Karpathy's wiki uses `index.md` and admits it
stops working past a few hundred pages, recommending qmd (BM25 + vector + rerank). The production
systems all do hybrid retrieval fused by rank (Zep, Hindsight, Mem0 2026, Letta). The DPC Messenger
follow-up showed that querying git objects directly is too slow per turn; a derived index is
mandatory.

## Decision

The index is a pluggable seam mirroring the store (ADR-004). No implementation reads the store
directly: all are fed from `append` results (incremental) and from a full scan (`rebuild`), and
each must pass a shared index conformance suite before it can be configured. The log stays plain
JSONL regardless of index choice.

```ts
interface MemoryIndex {
  readonly name: string;                              // "lexical", "vector:<model>", "graph"
  rebuild(memories: AsyncIterable<Memory>): Promise<void>;
  upsert(memories: Memory[]): Promise<void>;          // incremental, called after append
  remove(memoryIds: string[]): Promise<void>;         // tombstones
  search(q: Query): Promise<Hit[]>;                   // Hit = { memoryId, score, why }
  capabilities(): { lexical: boolean; semantic: boolean; graph: boolean };
}

interface Ranker {
  rank(hits: Hit[][], memories: Map<string, Memory>, q: Query): Ranked[];
  // default: reciprocal rank fusion across indexes, then a weighted sum of relevance,
  // recency (decay per type), importance and pinned; weights below
}

interface Reranker {
  rerank(q: Query, candidates: Ranked[], k: number): Promise<Ranked[]>;
  // final stage over the top K (default 15) when a calibrated Judge (ADR-012) is configured
  // via `dream.rerank`: one Noul per candidate asking whether the memory helps with the query,
  // batched in one request, blended 0.7 judge / 0.3 prior score. Per-query `rerank: false`
  // disables it; without a Judge the stage is skipped.
}
```

**Built in.** A **lexical** index (SQLite FTS5 through `node:sqlite`, so the project has no native
module; engines are pinned to Node 22.13+, where `node:sqlite` is unflagged) stored under
`.ynm/index/` (gitignored) or `~/.ynm/index/<store>`, with BM25 ranking, column weights summary
2.0, content 1.0, subject 1.5, tags 1.0, and porter stemming; and a **metadata** index (type,
level, namespace, subject, tags, time, and memoryId → namespace, type and folded state, so an edit by id needs no scan) in the same SQLite file, so metadata
filters go in the same query. FTS rows share the memories table's rowid so replace and remove are
indexed lookups (`memoryId` is UNINDEXED in FTS5, and deleting by it scanned the whole table:
7.8 s to index 10k, fifteen minutes at 100k), and a rebuild skips the lookup on emptied tables.

Plug-ins: vector (local embeddings or remote API), graph (subject and link traversal), external
(qmd, a hosted search). Discovered by config (`index.plugins: [...]`), loaded by module name.
Other implementations may be a serialised JSON in-memory index, Redis with search, Postgres, a
vector index, or an external engine such as qmd.

**Freshness.** The index records, per shard, the log revision it last saw (git ref sha, file
mtime, counter). A read compares those with the log's current shard revisions, one `for-each-ref`
plus one small query when fresh, and any difference rebuilds that mount's index from a full scan.
The index also stores each memory's folded state alongside its projection: a process that just
appended applies its own records to that state with the fold's `applyRecord` and upserts, so its
own writes are visible immediately without a rebuild. If the append result shows another writer
touched the shard in between (`previous` revision differs from the one the index saw), the shard
is marked stale and the next read rebuilds.

**A busy or unopenable index.** Several processes share the index files, so an opening or write
waits up to 5 seconds for another to release one. If `recall` or a context block still cannot bring
a mount's index up to date, or cannot open it (its folder cannot be made, say), it builds one in
memory from the store. The answer is what the store holds, the latest saves included; the old index
is not read, because it may hold what has since been purged, forgotten or changed. The read fails
only when the store cannot be read. A save whose index update fails is still saved, and a later
read rebuilds.

**Ranking.** Weights as shipped: with text, relevance 0.6, recency 0.2, importance 0.15, pinned
0.05; filter-only, recency 0.55, importance 0.35, pinned 0.1. Recency decay half-lives per type:
working 1 day, episodic 14 days, reflective 90 days, semantic 180 days, procedural and reference
none. Both are tuned against ADR-014 tier 1.

The `Query` schema is the single MCP/CLI recall input: `text`, `type[]`, `level[]`,
`namespacePrefix`, `subject`, `tags[]`, `since/until`, `limit`, `includeTombstoned`, `explain`,
`rerank`. `explain: true` returns the score components so an agent can see why something ranked.

Pinned context (`memory_context`): the fold's `pinned` memories (an `annotate` op with
`pinned: true`) plus the top ranked by importance and recency, rendered as markdown. This is the
always-in-context tier (Letta blocks, MEMORY.md). With no namespace and no size, the block is
packed to a token budget (1,500 by default), one line per memory. A block with named namespaces or
a size (`small` 3,000, `medium` 6,000 or `large` 10,000 characters; named namespaces default to
`large` unless a token budget is given) is filled in a fixed order: pinned memories, then the newest
memories with each tag `context.tags` lists, then the rest. Each item is the whole content, or the
summary its writer gave; one that does not fit is left out, and the last line says how many were and
names `ynm recall`.

With named namespaces, the first is the reader's own and the rest are shared. The first, and `@me`
when it is named too, each have a place right after the pinned memories for their two newest
`semantic` or `procedural` memories (by last change), so what was just saved is not crowded out by
rank; in a namespace with a brief, only those changed since it was written. Each one's brief
(ADR-006; a namespace with several has their items together, the same text once) is printed item by
item, in this order: pinned memories; those newest; the shared namespaces' briefs;
each listed tag's newest; the reader's own brief by rank; then end-dated memories written since that
namespace's brief (pinned ones are already at the top). The other memories of a namespace with a
brief are not listed, and count as left out; a namespace with no brief item standing (none written,
forgotten, or every item past its end date) has its memories listed by rank, after all of these. A
brief item past its end date is not printed. The brief of a sub-namespace of a named one is left
out altogether. A tag whose `limit` is
`since-start` lists all written since the namespace's last session start on this machine, and the
last line counts those that did not fit. The session-start hook keeps, under `starts/` in ynm's
home, the time of each namespace's last start and a hash of each brief item (never its text), marks
items new since then, and says how many were added and removed. `ynm context` and `memory_context`
compare with the same record and write nothing to it, and give each memory in the block with why it
is there. No model is called and nothing is ranked beyond what recall already does. A hosted store's section is asked for by token budget, one namespace a call, so
it has one line per memory, is not ordered by tag, has no place for its newest memories, and may
list a brief as one ordinary memory, ended items included.

## Alternatives considered

- Brute-force in-memory filter over the fold (the predecessor project). Rejected by FR-10.
- Making vector search the default. Rejected: needs a model, breaks NFR-13 (no LLM to read), and
  lexical + metadata already beats brute force. Vector is the first plug-in to prove the seam.
- Storing the index in git. Rejected: it is derived, large, and rebuildable.

## Consequences

- Index freshness is a doctor check; `ynm reindex` rebuilds from the log. Exactness of the
  incremental path is proven by the service recall tests and the reindex-reproduces-hits gate
  check.
- Every provider must emit appended records so the index can update incrementally.

## Open questions

- Recall breakdown per type and namespace is not yet reported by the retrieval suite; the gate
  measures overall recall@k and MRR. Add the breakdown when the corpus is large enough per type to
  be meaningful.

## History

- 2027-01-01: a block with named namespaces has a place for the two newest semantic or procedural
  memories of the reader's own namespaces, so a busy seat's new note is in its next block (ynm #354).
- 2026-12-24: `ynm context --json` and `memory_context` say why each memory is in the block, and
  with named namespaces compare with the last session start as the hook does (ynm #263).
- 2026-12-24: a block with named namespaces prints each one's brief in a fixed order, the
  session-start hook says what changed in it since the last start on this machine, and a
  `context.tags` limit may be `since-start`.
- 2026-12-23: the context block has three sizes in characters, chosen by `--memory`, else
  `AGENT_MEMORY_SIZE`, else `context.size`, else `large` when namespaces are named. A block with a
  size or named namespaces has a fixed order (pinned, each `context.tags` tag's newest, the rest),
  prints each item in full, and ends by saying how many memories were left out.
- 2026-12-23: the context block leaves out a memory whose `validTo` has passed; a line that does
  not fit no longer ends the block; and a list of namespaces, each with an optional share of the
  budget, loads those and no others. A hosted store is asked for one namespace a call, and one
  that runs an earlier ynm still returns ended memories.
- 2026-10-04: the context block leaves out memories tagged `occurrence` (pinned or not), both in
  `buildContext` and in the searches that gather its candidates, so a long run of events cannot
  crowd out standing memory. A hosted store packs its section through the same code.
- 2026-09-29 (M4): Judge-backed reranker became the final recall stage when a calibrated judge is
  configured.
- 2026-09-29 (M2): `node:sqlite` spike passed; the default index dropped the native module and
  engines were pinned to Node 22.13+.
- 2026-09-29 (M2): freshness defined as shard-revision comparison with per-mount rebuild on
  difference.
- 2026-09-29 (M2): index stores folded state and applies its own appends via `applyRecord`,
  marking shards stale on foreign writes.
- 2026-09-29 (M2): ranker and FTS5 column weights recorded as shipped.
- 2026-09-29 (M2): quadratic FTS delete path fixed by sharing the memories table's rowid.
- 2026-09-29 (M2): per-type and per-namespace recall breakdown noted as missing from the
  retrieval suite.
