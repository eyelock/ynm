# Memory types reference

The six values of `type`, the rules each one carries, and the ranker constants that depend on
it. The half-life and weight tables are generated from the ranker. For what
each type is for and when to use it, read [The six memory types](../explanation/memory-types.md).

## Types

| Type | Holds | Expires | Produced automatically by | Consolidation passes that touch it |
|---|---|---|---|---|
| `working` | scratch state for one session | yes, by `ttl` | agents mid-task | expire, promote, normalise |
| `episodic` | what happened, when | no | the promote pass (default target) | dedupe, contradict, normalise; read by reflect; read by brief |
| `semantic` | facts, decisions, preferences | no | the promote pass | dedupe, contradict, normalise; read by brief |
| `procedural` | how to do something | no | the promote pass | dedupe, contradict, normalise; read by brief |
| `reflective` | what a series of episodes adds up to, or a namespace's brief | no | the reflect and brief passes | a reflection: superseded by a newer one; dedupe, contradict, normalise; read by brief. A brief: rewritten by brief, left alone by the other passes |
| `reference` | where to find something | no | agents | dedupe, contradict, normalise; read by brief |

Contradict and reflect consider only memories with a `subject`. Dedupe compares a memory with
its nearest neighbours of the same type in the same mount. A memory of any type tagged
`occurrence` is left out of dedupe and contradict entirely, and still read by reflect.

## Rules per type

| Type | Rule | Enforced by |
|---|---|---|
| `working` | `namespace` must be `session/<id>` | the record schema; a write elsewhere is refused |
| `working` | expires `ttl` (an ISO 8601 duration) after its `updatedAt`. A write without a `ttl` gets `PT8H`, the same default `ynm session start` reports (override it with `--ttl`) | the expire pass, run by `ynm dream` and `ynm session end` |
| `working` | tagged `promote`: the promote pass turns it into an `episodic` memory without a judge and tombstones the original | the promote pass |
| `working` | untagged: promoted only when a calibrated judge scores it useful beyond the session at or above `dream.thresholds.promote.act`; the judge also picks `semantic`, `procedural` or `reference` as the target | the promote pass |
| `episodic` | three or more with the same `subject` (`dream.thresholds.reflect.minEpisodes`) are summarised into one `reflective` memory | the reflect pass, which needs a Writer |
| any | tagged `occurrence`: never deduped, merged or superseded by a dream, still counted by reflect, and left out of the context block | the dedupe, contradict and reflect passes; the context block |
| `reflective` | a reflection links `derives-from` each episode it summarises; written only when no verification question reaches `dream.thresholds.reflect.flagAt` | the reflect pass |
| `reflective` | a brief has the subject `brief:<namespace>` and no links: each item of its `data` names its `sources` ([brief data](record-format.md#brief-data)) | the brief pass, which needs a Writer |

Every other field (`subject`, `tags`, `importance`, `validFrom`, `validTo`, `data`) is available
on every type. A memory of any type whose `validTo` has passed is left out of the context block,
pinned or not, and is still recalled. See the [record format](record-format.md).

## Ranker constants

Recency decays exponentially with a half-life per type: a memory `d` days old scores
`0.5^(d / half-life)` for recency; types without a half-life always score 1.

<!-- gen:half-lives -->
| Type | Recency half-life (days) |
|---|---|
| `working` | 1 |
| `episodic` | 14 |
| `semantic` | 180 |
| `procedural` | none (no decay) |
| `reflective` | 90 |
| `reference` | none (no decay) |
<!-- /gen:half-lives -->

The score is a weighted sum of relevance, recency, importance and pinned (1 or 0). The weights
depend on whether the query has `text`:

<!-- gen:weights -->
| Query | relevance | recency | importance | pinned |
|---|---|---|---|---|
| with `text` | 0.6 | 0.2 | 0.15 | 0.05 |
| filter only | 0 | 0.55 | 0.35 | 0.1 |
<!-- /gen:weights -->

Age is measured from the memory's `updatedAt`, so a supersede or annotate resets it. The weights
and half-lives are constants, not configuration. How they combine, and the reranker that can
follow, is explained in [How recall ranks](../explanation/how-recall-ranks.md).

## Levels and namespaces

| Level | Default namespace | Lives in | Synced by `ynm sync` |
|---|---|---|---|
| `personal` (default) | `user/<userId>` | the personal store, `~/.ynm/store.git` | only with `--mount personal` and an explicit `--remote` |
| `distributed` | `common` | the project repository's `distributed` refs, or a configured mount | yes |

A load with no namespace named reads only `user/<userId>` from the personal store
([session settings](configuration.md#session-settings)).

`personal` is the default only where a personal store is open. A hosted server
(`ynm serve --no-personal`) has none, so a write that names no level is `distributed` there.
