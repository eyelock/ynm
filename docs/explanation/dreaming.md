# Dreaming

Writing a memory is fast and dumb on purpose: ynm stores what the agent gives it. Tidying up
happens later, in a separate step called dreaming, which merges duplicates, notices
contradictions, turns episodes into lessons, keeps a short brief of each namespace and throws
away scratch state. This page explains the
passes, how a model's confidence decides what happens, and why the models that judge are kept
apart from the models that write.

## Why not tidy on write

Some memory systems run a model on every write to extract, merge and classify. That puts a model
call, its cost and its latency, in the path of every tool call an agent makes, and it second-
guesses an agent that usually knows what it meant to remember. ynm's write path never generates
text. It does two cheap things: it tells the agent when similar memories already exist, so the
agent can supersede instead of duplicating, and, when a calibrated Judge is available, it scores
the importance of a distributed memory and refuses one that looks sensitive. A hosted judge does
this for a personal memory only if `dream.hostedJudgePersonal` is on. Everything else waits for a
dream.

Dreaming only ever appends records: a `supersede`, an `annotate`, a `tombstone`. It never edits
or deletes a line, so it is safe to run on any clone, its results merge with everyone else's,
and every change it makes can be traced and undone.

## The eight passes

A dream runs these in order over one namespace, or over everything:

1. **Expire.** Working memory whose TTL has passed is tombstoned. Then occurrences (below)
   older than the retention window are tombstoned, except those the latest reflection on their
   subject was written from. No model.
2. **Promote.** Working memory that should outlive its session becomes a lasting memory, linked
   back to the original, which is then tombstoned. A memory tagged `promote` goes straight to
   `episodic` without a model; otherwise the Judge decides whether it is worth keeping and what
   type it should become.
3. **Dedupe.** Each memory is compared with its nearest neighbours of the same type from the
   index, and the Judge scores whether each pair states the same fact. For a duplicate, the newer
   memory survives; with a Writer, its text is rewritten to merge both; the older one is linked
   and tombstoned. Occurrences (below) are never compared.
4. **Contradict.** Memories that share a subject are compared for incompatible claims. Both get a
   `contradicts` link. The older is tombstoned only if the Judge is also confident the newer one
   replaces it; otherwise both are flagged for a person to decide. Occurrences are left out.
5. **Reflect.** For a subject with three or more episodes, the Writer drafts a summary of what
   they add up to, reporting only what the episodes say. The Judge then checks the draft for
   unsupported claims, lost facts and wrong dates. Any doubt withholds it. A written reflection
   links to the episodes it was written from (the newest twelve) and replaces the previous
   reflection on that subject. Occurrences count as episodes like any other.
6. **Normalise.** Relative dates ("yesterday", "3 days ago") are rewritten as absolute ones,
   counted from when the memory was recorded. No model.
7. **Brief.** The Writer keeps one short, ranked list of rules and current facts for each
   namespace, from the memories it has not read yet. See [The brief](#the-brief).
8. **Share.** Off by default. An idea held in several namespaces is proposed once, as a candidate
   for shared memory. See [From many namespaces to shared](#from-many-namespaces-to-shared).

A dream keeps a memory's start and end dates (`validFrom`, `validTo`): a promoted copy and a
normalised version carry them over. A merge of two duplicates keeps the widest span either one
states, from the earlier start to the later end. If either has no start, the merged memory has
none, and the same for the end, so a merge never ends a fact that one of the two still holds open.

Candidate pairs come from the index and are capped per run, so a dream over a large store costs
a bounded number of judgments.

## The brief

A brief is what a new session needs from a namespace, condensed ahead of time: a ranked list of
rules and current facts. It is a `reflective` memory with the subject `brief:<namespace>`. A
namespace usually has one; a shared namespace has one in each shared store that holds it, and a
personal one beside them for its personal memories (see [below](#the-brief)). A dream that changes it supersedes it. Its `data` holds the
items (`dataSchema` `ynm.brief/v1`, [the brief's shape](../reference/record-format.md#brief-data)),
and its content is the same list as text. Session namespaces get none.

```bash
ynm dream --passes brief
ynm list --type reflective --json
```

The pass gives the Writer the brief as it stands and the memories it has not read, of every
type, and the Writer answers with the new list, best first. It keeps its own mark of what it has
read, so the first brief of a namespace is drawn from everything in it, including memories that
other passes finished with long ago.

A mark says a memory was read, not that a brief still holds what came of it. When a namespace has
no live brief, because it was forgotten, say, the pass reads all its memories again and writes a
new one, with no items if nothing qualifies. Forgetting a brief therefore rebuilds it; it does not
turn briefs off. Two clones can each make a first brief before they sync: the next dream carries
the items of both into one, keeping the same text once, and tombstones the other. A shared brief
takes no items from a personal one.

- **Two sources make a rule.** A rule needs two memories that show the same thing. One is enough
  when it is pinned, its `importance` is at least `dream.brief.qualifyImportance` (0.9), or it
  has a tag listed in `dream.brief.qualifyTags`. A current fact needs one. The two are found
  among the memories the Writer is shown together with the sources of the items it rewrites; a
  memory that made no item is not read again.
- **Every draft is checked.** Each new or changed item is checked against its sources for claims
  they do not support and wrong dates. An item that fails is left out, its sources are flagged
  for review, and any item it would have replaced stays.
- **Personal stays personal.** A brief with any personal source is personal, and is never synced.
  A namespace other than someone's own `user/<id>` that holds shared memory is a shared one: each
  shared brief is made from shared memory only, and its personal memories get a personal brief of
  their own, made from them alone. Each memory is read for one brief, so a rule needs its two
  sources on the same side. When a namespace with a personal brief comes to hold shared memory,
  that brief keeps only the items that rest on a personal memory. When anything personal is involved, the check never goes to a hosted
  judge, even with `dream.hostedJudgePersonal` on: the Writer's model does it. Nor is the write of
  a personal brief judged by a hosted judge.
- **One store's text stays in that store.** A shared brief is made from one shared store and
  written to it, so a namespace held by two stores (`common`, say) has a brief in each. Only a
  personal brief takes from more than one. Session start and `ynm context` print the items of all
  of a namespace's briefs together, the same words once.
- **It has a size.** The text stays within `dream.brief.maxChars` (4000 characters). A new item
  in a full brief merges with a lower-ranked one, or takes its place.
- **It follows its sources.** An item whose sources all state an end (`validTo`) ends with the
  last of them, and is dropped after it. A source merged or promoted into another memory is
  followed there; a shared brief follows it only within its own store.
- **What is forgotten leaves it.** An item that lost any source is dropped whole at the next
  dream, since its text may hold what that memory said. Its other sources are read again, so a
  new item can be drawn from them, under the same two-source rule and check. This happens even
  without a Writer, or when the Writer fails.
- **A failure changes nothing else.** If the Writer, the check or the write fails, the last brief
  stands, less any item that lost a source, and the memories stay unread and undreamed for the
  next run.

The pass forgets no memory. The only thing it tombstones is a brief that another replaces, for
example when a personal source makes a shared brief personal, or when two clones have synced. Without a Writer it writes no
items. The other passes leave briefs alone, and occurrences a brief cites are kept past their
retention window, like a reflection's evidence.

### Correcting a brief

The brief is drafted by a model, so you have the last word on it. List a namespace's brief with
the memories each item was drawn from, then remove or rewrite an item, with a reason:

```bash
ynm brief list common
ynm brief remove common <item> --reason "no longer true"
ynm brief rewrite common <item> --text "Tag releases from main only." --reason "too broad"
```

An agent does the same with the [`memory_brief`](../reference/mcp.md#memory_brief) tool. The
`<item>` is the id `list` prints beside each item. It follows the item's text, not its rank, so a
dream that reorders the brief does not move your correction onto another item, and a rewritten
item gets a new id. A namespace can have several briefs (one in each shared store, and a personal
one); `list` shows each, and an item is corrected in every one that holds it. The command reads the stores mounted on this machine; for a brief in
a hosted store, use that server's `memory_brief` tool.

The correction takes effect at once and is kept in the brief against the item's sources, so it
also survives the brief being forgotten and rebuilt:

- **It stays out.** A later dream does not write a removed item, or the old words of a rewritten
  one, back from the same memories.
- **New support can change that.** An item that draws on a corrected item's sources needs a
  memory written since the correction, and is checked against what is new (and your rewording),
  not against the old sources. It still needs what any item needs, so a removed rule returns only
  with two sources shown to the Writer, or one that stands alone. A copy of an old memory shared
  by promotion is not new.
- **Restatements are caught by the check.** A draft from other old memories that says what was
  removed, in other words, is left out. This rests on the model that checks; without one it
  catches close wording only.
- **What is forgotten leaves it too.** Once a source of a corrected item is forgotten, the
  correction keeps the other source ids and its date, and drops the old text, the new text and
  the reason.

You can correct a brief while a dream is running on the same machine. That dream sees the
correction before it writes and drops what it drafted for that brief: your correction stands, and
the next dream reads the same memories again, under the rules above.

Correct a brief on an up-to-date clone. A dream on another clone that rewrites the same brief
before the two sync writes its own version, and if that one is the later, the correction is lost
with it.

A rebuilt brief does not restore your rewording by itself: the old words stay out, and the
item returns only when a dream draws it from new memory.

When a dream writes a brief it records in its `data` how many items it added and dropped, and how
many corrections were made since a dream last wrote it (`counts`: numbers only). The dream's
report says the same. A dream that changes nothing writes nothing, and neither does this record;
nor does a failed run that only takes forgotten text out.

## From many namespaces to shared

A lesson learned separately in several namespaces (for one person, several projects) is worth
saying once. With `dream.share.enabled`, the share pass looks for it:

```json
{ "dream": { "share": { "enabled": true, "minNamespaces": 3 } } }
```

The setting is ignored in a repository's
[committed files](../reference/configuration.md#committed-files): only you turn it on.

- **What it compares.** The memories of one store, never across stores. Working memory,
  occurrences, briefs, session namespaces and `common`, which is already shared ground, are left
  out. The local index groups memories that use similar words, one from each of several
  namespaces, at no model cost. So an idea worded quite differently in each place can be missed.
- **Who reads them.** To find ideas, only the [Writer](#judges-and-writers-are-different-things), never a judge (with consent on, a judge may later check a candidate: see [Asking each namespace](#asking-each-namespace)).
  It is given each group's text (up to 400 characters a memory), with the namespaces replaced by
  numbers. An `openai-compatible` writer on another machine is not given personal memories.
- **What it writes.** A personal memory in your own namespace, flagged for review: the idea in
  neutral words and the number of namespaces it was found in. A draft that names a namespace,
  repeats five or more words in a row from any memory the Writer was given in that call, holds a quotation or matches a secret
  pattern is left out. These checks are on the wording: read a candidate before you share it,
  since it may still hint at where it came from.
- **What you see.** `ynm review list` shows the idea and the count. The ids of the memories it
  was drawn from, and of the version of each that was read, are kept in the record, so that
  approval can mark them, and are not printed by `review list` or `list`. `export` is a copy of the store and includes them.
- **It is not memory yet.** Recall, the context block, the other passes and the wiki leave a
  candidate out. Nothing is shared by this pass.
- **Once each.** A memory is read once per version. An idea already waiting is not proposed
  again, and one you forgot returns only with a memory it did not have. A waiting candidate is
  dropped if a memory it was drawn from is forgotten, and the rest are read again.

A dry run calls no model and counts the groups the Writer would be asked about.

### Asking each namespace

One person alone needs only their own approval. Where namespaces belong to different work or
people, `dream.share.consent` (off by default) also asks each namespace whose memories led to a
candidate:

```json
{ "dream": { "share": { "enabled": true, "consent": true, "consentDays": 30 } } }
```

`ynm consent list <namespace>`, or the [`memory_consent`](../reference/mcp.md#memory_consent) tool,
shows the candidates that namespace's memories led to, beside its own memories only:

```bash
ynm consent list project/site
ynm consent yes project/site <candidate-id>
ynm consent no project/site <candidate-id>
```

- **Counts only.** `ynm review list` shows how many said yes, said no and have not answered,
  never which.
- **A no withdraws that namespace's memories, and is final.** A yes can still be turned into a
  no. The candidate stands if the threshold of other namespaces remains and their memories
  support its words by themselves: the same check the [brief](#the-brief) makes of an item
  against its sources, by the same judge, made when the no is given. Otherwise it is dropped.
- **No answer is not a yes.** `consentDays` (30) after a namespace is first asked, one that has
  not answered counts as withdrawn and can no longer answer. The next share pass applies this.
- **When the check cannot be made** (no Writer or judge able to read the sources), the
  candidate waits, and the next share pass tries again.

This is a courtesy inside one person's store, not access control: the answers are records in the
store, `ynm export` includes them, and whoever can read the store can read them.

### Approving or rejecting

A candidate waits in the review queue until you approve or reject it, with `ynm review` or the
[`memory_review`](../reference/mcp.md#memory_review) tool. `review clear` does not apply to it.

```bash
ynm review list
ynm review approve <candidate-id>
ynm review reject <candidate-id> --reason "too general to help"
```

- **Approve** writes the candidate's words as one shared (distributed) memory in `common`, or in
  `--namespace`; `--mount` picks the shared store. The secret check runs on the words again, and
  nothing changes if it refuses them. The shared memory holds no id of the memories it came
  from, so nothing in it leads back to them.
- **Covered.** The memories it came from are marked as covered by it, unless one changed after
  the candidate was drawn from it: that one stays uncovered and can be proposed again. They stay in the store and
  can be recalled, and the next brief pass drops what a brief drew from them alone. A new version
  of one is not covered, and forgetting the shared memory uncovers them all.
- **Refused** when a memory it was drawn from is gone. With consent on, also while any answer is
  outstanding, or when fewer than `minNamespaces` namespaces are left. A namespace that withdrew
  has none of its memories covered.
- **Reject** needs a reason. The idea is proposed again only when new memories support it.

## Occurrences

Some memories record events, where repetition is the point: one memory per time a test failed,
a deploy was rolled back or a step got stuck, all sharing one subject. Two of them read alike,
so dedupe could merge them, and a later one could be judged to supersede an earlier one. Either
way the count is lost, and reflection never sees the episodes it needs.

A writer marks such a memory with the reserved tag `occurrence`:

```bash
ynm remember --type episodic --subject "sig/stuck/test:TestSince" --tags occurrence \
  --content "TestSince stuck in the sensor suite on run 412"
```

Dedupe and contradict then leave it alone: it is never paired, on either side, so it is never
merged, superseded or flagged, and it costs none of the pair cap. Reflect still counts it, so
three occurrences of one subject become one reflective memory saying "this keeps happening".
That reflection does not carry the `occurrence` tag: it is the standing lesson, and it is
deduped and checked for contradictions like any other memory. Normalising dates works on
occurrences as usual, and a full run marks them finished like everything else.

### Retention

Because occurrences are never merged, they would pile up forever. So the expire pass retires
them: an occurrence not changed for longer than `dream.occurrenceRetention` (90 days by default)
is tombstoned with the reason `occurrence retention`. This applies to any memory carrying the
tag, whatever its type; other memories are never retired by age.

The evidence for a reflection or a brief is always kept. An occurrence that a brief item rests on
stays, and one that the newest reflection on its
subject links to stays, however old, so every reflection can be traced back to the episodes it
was written from. A reflection links the newest twelve episodes it was written from, so when a
subject keeps recurring, each new reflection moves on to newer evidence and the oldest
occurrences age out.

Retention runs before reflect, in the same run. An old occurrence that no reflection rests on
is gone before reflect counts episodes, so three stale events do not add up to a new reflection.
Recent occurrences stay countable for the whole window. `ynm dream --dry-run` lists what would be
retired without changing anything.

To change the window or turn retention off, set it in the `dream` block of a
[configuration file](../reference/configuration.md#the-dream-block):

```json
{ "dream": { "occurrenceRetention": "P30D" } }
```

An ISO 8601 duration sets the window; `null` keeps occurrences forever.

An occurrence is also left out of the session-start context block, pinned or not: one event among
many is not something to start every session with, and the reflection is. Recall, list and every
other read return occurrences as usual.

## Only what changed

A dream judges only what is new. When a full run has finished with a memory, it marks the memory
with the version it judged: its current content, its subject and the judge that looked. The next
run treats a memory as fresh only if it is new, its content or subject has changed, or a
different judge is now configured. Tags, links, review flags and dream's own annotations do not
count as changes.

- **Nothing fresh, nothing judged.** If no memory is fresh, the run expires due working memory,
  retires old occurrences, and the judging passes do not run. The [brief pass](#the-brief) keeps
  its own marks: it calls the Writer and the Judge only when it has memories unread, as on the first
  dream of a store dreamed before there were briefs. A scheduled dream on a quiet store, whose
  briefs have read everything, costs nothing but the run itself. A working memory tagged `promote` is still promoted, since that needs no model.
- **Pairs are judged once.** Dedupe and contradict only judge a pair with at least one fresh
  side, so two memories already compared are not compared again. Adding one memory to a large
  store costs that memory's pairs, not the whole store's.
- **Switching judges looks again.** Each memory is judged afresh once by a new judge, for
  example when you add a key so a calibrated model replaces the heuristic.
- **A capped run catches up.** When the pair cap stops a run early, the memories it did not
  finish stay fresh and the next run carries on from them. Every pass works through fresh
  memories in the same order, newest first, so each run finishes some and the backlog shrinks.
  A pair is judged at the turn of whichever memory comes first, so the newest memories, the
  likeliest to repeat an older one, are compared with the rest before the cap runs out.

The mark is an ordinary `annotate` record, so it syncs like any other and every clone and every
instance of a hosted store agrees on what has been dreamed. It does not change `updatedAt`, so
it neither extends a working memory's TTL nor moves a memory up a newest-first list. Only a full
run marks: a run limited with `--passes` or `--namespace` judges only fresh memories but leaves
them fresh, because it has not run every pass over them. The [brief](#the-brief) keeps a mark of
its own, set by any run that writes it.

## Bands: act, review, ignore

Every judgment is a probability, and each pass has two thresholds that split it into three
bands. At or above **act**, the pass makes the change. Between **review** and act, it flags the
memories for review instead (`needsReview`), for a person to look at with `ynm review list`.
Below review, it does nothing. Merges and tombstones start with conservative thresholds; the
thresholds are configuration, so a team can tune them on its own data.

One rule overrides the thresholds: **an uncalibrated judge never acts.** The heuristic judge
and a judge emulated by asking a generative model both produce numbers that look like
probabilities but are not calibrated, so whatever they say, the most they can do is flag. That
is what makes it safe to run a dream with no model and no key at all: it will expire and
normalise, and it will point at likely duplicates, but it will not merge or delete anything on a
guess. An explicit signal from you, the `promote` tag, bypasses the judge entirely.

To see what a dream would consider without changing anything or calling a model:

```bash
ynm dream --dry-run
```

Passes that need no model report exactly what they would change; the others report their
candidate counts. Add `--judge` to have the judge give its verdicts, still with no writes (this
calls the model).

## Judges and writers are different things

ynm uses two kinds of model and keeps them behind two separate seams.

A **Judge** answers typed questions about structured input: is this the same fact, do these
contradict, is this sensitive, does this summary claim something its sources do not. It returns
probabilities, not prose. A calibrated decision model does this cheaply and fast, and its numbers
mean what they say.

A **Writer** generates: merged text for a duplicate, a reflection over a series of episodes. Its
output is structured and validated against a schema, retried once, and rejected if it still does
not fit.

The reason they are separate is that most of memory maintenance is judgment, not writing, and
the two fail differently. A generative model asked "are these the same?" answers fluently and is
confidently wrong often enough to matter; a model asked to write a summary will write one whether
or not it is faithful. So writers never decide, and nothing a writer produces is kept without a
judge checking it first. Reflection is the clearest case: the Writer drafts, the Judge verifies
against the sources, and doubt withholds the draft.

Each pass says what it does when a model is missing. Without a Writer, dedupe links instead of
merging text, reflect is skipped and the brief gets no new items. Without a calibrated Judge, nothing is acted on that needs
one, and the report says the pass fell back.

## Judgments are kept

Every judgment that led to a change is stored on the memory as annotate data: the questions
asked, the answers and probabilities, the model and when. So the trail shows why a memory was
merged, flagged or retired, and if the thresholds change later the old judgments can be weighed
again without asking the model twice.

## When dreams happen

You can run `ynm dream` yourself, or an agent can call `memory_consolidate`. Ending a session
runs TTL expiry for that session. A hosted store runs dreams on a schedule. The Stop hook can
also start a brief by itself, in the background, for a listed namespace that is due. This is off
by default: see [The automatic brief](../reference/configuration.md#the-automatic-brief).

The dream report lists, per pass, what was considered, judged, changed, flagged and skipped, the
tokens used and an estimated cost, and how many memories were fresh and how many the run marked
as finished. Occurrence retention is reported as its own entry, `retention`, beside `expire`, so
retired occurrences are never counted as expired working memory.
