import {
  type Allowances,
  allowances,
  buildContext,
  type ContextBlock,
  estimateTokens,
  type Hit,
  type Included,
  type IndexedMemory,
  type MemoryIndex,
  type Packable,
  type Ranked,
  rank,
} from "@ynm/index";
import type {
  AnnotateInput,
  ContextQuery,
  DreamConfig,
  ForgetInput,
  Level,
  Login,
  MemoryRecord,
  MemoryType,
  NamespaceShare,
  PeopleDoc,
  PurgeInput,
  RecallQuery,
  RecordFilter,
  RememberInput,
  ScoreExplain,
  SupersedeInput,
} from "@ynm/model";
import {
  AnnotateInputSchema,
  COMMON_NAMESPACE,
  CONTEXT_SIZES,
  ContextQuerySchema,
  ForgetInputSchema,
  isBrief,
  isShareCandidate,
  loginKey,
  ME,
  MemoryRecordSchema,
  MOVES_DOCUMENT,
  mergeMovesText,
  mergePeopleText,
  NicknameSchema,
  OCCURRENCE_TAG,
  PEOPLE_DOCUMENT,
  PersonIdSchema,
  PurgeInputSchema,
  parseNamespaceShares,
  parsePeople,
  personOfActor,
  RecallQuerySchema,
  RememberInputSchema,
  resolvePerson,
  SHARE_CANDIDATE_TAG,
  type ShareAnswers,
  SupersedeInputSchema,
  summarize,
  ulid,
  userNamespace,
  withoutShareSources,
} from "@ynm/model";
import type { Models } from "@ynm/models";
import {
  fold,
  type Memory,
  type ParseProblem,
  parseJsonl,
  type RecordLog,
  type ShardFilter,
  type SyncOptions,
  type SyncResult,
  serializeJsonl,
} from "@ynm/store";
import { briefSections } from "./brief-section.js";
import type { ContextTag } from "./config.js";
import { consentState } from "./consent.js";
import { RERANK_QUESTION, WRITE_QUESTIONS } from "./dream/questions.js";
import { type FreshnessReport, type IndexManager, isIndexError } from "./indexing.js";
import { judgeFor } from "./judge-gate.js";
import type { LastStarts } from "./last-start.js";
import type { Mount } from "./mounts.js";
import {
  applyMove,
  type MoveInput,
  MoveInputSchema,
  type MoveReport,
  movedConsent,
  planMove,
  reapplyMoves,
} from "./move.js";
import { findRedactions, RedactionError } from "./redaction.js";
import { type RemoteStore, RemoteToolError } from "./remote/store.js";
import {
  expandMe,
  parseContextSetting,
  parseSaveSetting,
  type SessionSettings,
} from "./session-settings.js";

export interface YnmOptions {
  /** Tags whose newest memories a sized context block shows first (config `context.tags`). */
  contextTags?: ContextTag[];
  /** What each namespace's last session start on this machine saw, for `context` to compare with. */
  lastStarts?: (namespaces: string[]) => LastStarts;
  /** The session settings, from the environment. */
  settings?: SessionSettings;
  mounts: Mount[];
  actor: string;
  userId: string;
  redaction: readonly string[];
  /** Optional (tests); recall and context require it. */
  index?: IndexManager;
  /** Judge and Writer (ADR-012); optional, resolved by openYnm. */
  models?: Models;
  dream?: DreamConfig;
  now?: () => Date;
  /** Hosted stores mounted over MCP (ADR-004, ADR-017): always the distributed level. */
  remotes?: RemoteStore[];
}

/** A read named a mount this store does not have; the CLI exits 2 on it, as for any refused input. */
export class UnknownMountError extends Error {
  override name = "UnknownMountError";
}

/** How long session context waits for a remote before going on without it. */
export const REMOTE_CONTEXT_TIMEOUT_MS = 3000;
/** The share of the context budget a remote's section may take. */
const REMOTE_CONTEXT_SHARE = 0.4;
/** The token budget of a context block that names neither a size nor a budget. */
const DEFAULT_BUDGET_TOKENS = 1500;
/** Candidates a sized block reads of each kind: more than the largest size can hold. */
const SIZED_CANDIDATES = 1000;
/** How many of its newest notes each of the reader's own namespaces always has a place for. */
const NEWEST_PER_NAMESPACE = 2;
/** What "remember this" saves; close notes, kudos and handoffs are episodic or reflective. */
const NEWEST_TYPES: MemoryType[] = ["semantic", "procedural"];

/** The last line of a sized block that could not hold everything. */
function leftOutLine(
  count: number,
  shared: boolean,
  tags: Array<{ tag: string; count: number }> = []
): string {
  const how = '`ynm recall --text "<words>"`';
  if (!count) return `Some shared memories were left out; ${how} finds them.\n`;
  const what = count === 1 ? "memory" : "memories";
  const since = tags.length
    ? ` (${tags.map((t) => `${t.count} tagged ${t.tag}`).join(", ")} since the last start)`
    : "";
  return `${count} ${what}${since}${shared ? " and some shared ones" : ""} left out; ${how} finds them.\n`;
}

/** Reciprocal-rank fusion: merges ranked lists whose scores come from different rankers. */
function fuse(lists: RecallHit[][]): RecallHit[] {
  const fused = new Map<string, { hit: RecallHit; score: number }>();
  for (const list of lists)
    list.forEach((hit, i) => {
      const key = `${hit.mount}:${hit.memoryId}`;
      const prior = fused.get(key);
      const score = (prior?.score ?? 0) + 1 / (60 + i + 1);
      fused.set(key, { hit: prior?.hit ?? hit, score });
    });
  return [...fused.values()]
    .sort((a, b) => b.score - a.score || (a.hit.updatedAt < b.hit.updatedAt ? 1 : -1))
    .map(({ hit, score }) => ({ ...hit, score }));
}

export interface RecallHit {
  memoryId: string;
  mount: string;
  score: number;
  explain?: ScoreExplain;
  type: IndexedMemory["type"];
  level: Level;
  namespace: string;
  subject?: string;
  tags: string[];
  summary: string;
  content: string;
  pinned: boolean;
  importance: number;
  updatedAt: string;
  /** Who last wrote it, when that was a signed-in person: their nickname, else their person id. */
  author?: string;
  /** The structured payload of the current version, when it has one. */
  data?: Record<string, unknown>;
  /** The name of data's shape, when the writer gave one. */
  dataSchema?: string;
  /** The source reference the current version was written with, when it has one. */
  source?: string;
}

/** A hit's structured fields from the folded state; a key is left out when the memory lacks it. */
function structuredFields(m: IndexedMemory): Pick<RecallHit, "data" | "dataSchema" | "source"> {
  const cur = m.state?.current;
  return {
    ...(cur?.data ? { data: cur.data } : {}),
    ...(cur?.dataSchema ? { dataSchema: cur.dataSchema } : {}),
    ...(cur?.provenance.source ? { source: cur.provenance.source } : {}),
  };
}

export interface MemoryWithMount extends Memory {
  mount: string;
}

export interface WriteResult {
  memoryId: string;
  recordId: string;
  mount: string;
  /** The memory's namespace and level; a remote running an older ynm leaves them out. */
  namespace?: string;
  level?: Level;
  revision: string;
}

export interface ListOptions extends RecordFilter {
  mount?: string;
}

/**
 * The actor a write made with a hosted server's static token records (ADR-017). The token is a
 * shared secret: everyone holding it is this one actor, never the server's own user.
 */
export const STATIC_TOKEN_ACTOR = "token:static";

/**
 * The actor a write records when an identity provider's token names no subject but does name the
 * client it was issued to (ADR-017): `client:<id>`. Every holder of such a token is that client,
 * never a person and never the server's own user.
 */
export function clientActor(clientId: string): string {
  return `client:${clientId}`;
}

/** A signed-in person making a request to a hosted store (ADR-017). */
export interface Caller {
  /** The ynm person id their login resolves to. */
  person: string;
  /** The OAuth client they came through. */
  client?: string;
  /** The login itself, so a person can be told what to link. */
  login?: Login;
}

/**
 * A new memory named no level on a store with no personal level, where it could only be shared
 * (ADR-007). Sharing is chosen, never defaulted, so nothing was stored.
 */
export class ShareRequiredError extends Error {
  constructor() {
    super(
      "nothing stored: this store has no personal level, so a memory stored here is shared with everyone who uses it. To share it, ask the user first, then set level to distributed. To keep it private, store it in a local ynm instead."
    );
    this.name = "ShareRequiredError";
  }
}

/** A sync that names a personal mount without the caller allowing it (ADR-007). */
export class PersonalSyncError extends Error {
  constructor(mount: string) {
    super(
      `refused: mount ${mount} is personal, and personal memory is never synced through this interface. Run \`ynm sync --mount ${mount} --remote <name>\` from the CLI.`
    );
    this.name = "PersonalSyncError";
  }
}

/**
 * A change to a `user/<id>` memory by anyone but person `<id>`, on a store that knows who is asking
 * (ADR-019). A hosted server answers it with a 403 whose error code is `code`.
 */
export class ForbiddenNamespaceError extends Error {
  readonly code = "forbidden_namespace";
  constructor(readonly namespace: string) {
    super(
      `forbidden_namespace: ${namespace} belongs to its owner, and only its owner may change it`
    );
    this.name = "ForbiddenNamespaceError";
  }
}

/** How long a process trusts its copy of the people document before reading it again. */
const PEOPLE_TTL_MS = 30_000;

/**
 * The one business layer (ADR-008). Routes writes by level, folds reads across mounts, and
 * applies the redaction gate before anything reaches a distributed log (ADR-007).
 */
export class Ynm {
  readonly mounts: Mount[];
  private readonly actor: string;
  private readonly userId: string;
  private readonly redaction: readonly string[];
  private readonly now: () => Date;
  readonly index?: IndexManager;
  readonly models?: Models;
  readonly dreamConfig?: DreamConfig;
  /** Tags whose newest memories a sized context block shows after the pinned ones. */
  private readonly contextTags: ContextTag[];
  private readonly lastStarts?: (namespaces: string[]) => LastStarts;
  readonly remotes: RemoteStore[];
  /** Where this session saves and what it loads when none is named. */
  private readonly settings: SessionSettings;
  /** Remotes the latest read had to go without, and why; tools pass it on as guidance. */
  readonly remoteIssues = new Map<string, string>();
  /** Set only on a view made by `as`. */
  readonly caller?: Caller;
  /**
   * Set only on a view made by `asShared`: the one actor every write records for a caller who is
   * no person, such as the static token (`token:static`) or a token's client (`client:<id>`).
   */
  readonly sharedActor?: string;
  private readonly peopleCache: { doc?: PeopleDoc; at: number } = { at: 0 };

  constructor(opts: YnmOptions) {
    this.mounts = opts.mounts;
    this.actor = opts.actor;
    this.userId = opts.userId;
    this.redaction = opts.redaction;
    this.index = opts.index;
    this.models = opts.models;
    this.dreamConfig = opts.dream;
    this.contextTags = opts.contextTags ?? [];
    this.lastStarts = opts.lastStarts;
    this.remotes = opts.remotes ?? [];
    this.settings = opts.settings ?? {};
    const source = opts.now ?? (() => new Date());
    let last = 0;
    // Strictly increasing timestamps within a process keep record order deterministic (ADR-002).
    this.now = () => {
      const t = Math.max(source().getTime(), last + 1);
      last = t;
      return new Date(t);
    };
  }

  /**
   * This store as one signed-in person sees it: what they write is theirs (`user:<person id>`)
   * and lands in `user/<person id>` unless they name a namespace. Shares everything else.
   */
  as(caller: Caller): Ynm {
    const view = Object.create(this) as Ynm;
    Object.defineProperty(view, "caller", { value: caller, enumerable: true });
    return view;
  }

  /**
   * This store as a caller who is no person sees it, such as everyone holding the server's static
   * token (`token:static`) or a token that names only its client (`client:<id>`): what they write
   * is recorded as that one shared actor and lands in `common` unless they name a namespace.
   */
  asShared(actor: string): Ynm {
    const view = Object.create(this) as Ynm;
    Object.defineProperty(view, "sharedActor", { value: actor, enumerable: true });
    return view;
  }

  /**
   * Whether this view may change memory in `namespace` (ADR-019). Only a view that knows who is
   * asking, a signed-in person or a shared actor, is ever refused, and only in someone's
   * `user/<id>`, which only that person may change. A view with no caller is the operator.
   */
  canAlter(namespace: string): boolean {
    if (!this.caller && !this.sharedActor) return true;
    const owner = /^user\/(.+)$/.exec(namespace)?.[1];
    if (owner === undefined) return true;
    return this.caller?.person === owner;
  }

  private assertCanAlter(namespace: string): void {
    if (!this.canAlter(namespace)) throw new ForbiddenNamespaceError(namespace);
  }

  /** The time writes are stamped with. */
  clock(): Date {
    return this.now();
  }

  /** Who a write is recorded as: the signed-in person, the shared actor, else this process. */
  private writer(): string {
    if (this.caller) return `user:${this.caller.person}`;
    return this.sharedActor ?? this.actor;
  }

  mount(id: string): Mount {
    const m = this.mounts.find((x) => x.id === id);
    if (!m)
      throw new Error(
        `no mount "${id}" (have: ${this.mounts.map((x) => x.id).join(", ") || "none"})`
      );
    return m;
  }

  /**
   * Throws when a read names a mount that is neither local nor remote. Otherwise the filter
   * matches nothing, and a typo or the wrong directory reads as an empty store.
   */
  requireMount(id: string | undefined): void {
    if (!id || this.mounts.some((m) => m.id === id) || this.remotes.some((r) => r.id === id))
      return;
    const have = [...this.mounts.map((m) => m.id), ...this.remotes.map((r) => r.id)];
    throw new UnknownMountError(`no mount "${id}" (have: ${have.join(", ") || "none"})`);
  }

  /**
   * The level a read or a session works at when the caller names none: personal when a personal
   * mount is open, else distributed (a hosted server mounts no personal store). A new memory never
   * defaults to distributed: see `remember`.
   */
  defaultLevel(): Level {
    return this.mounts.some((m) => m.level === "personal") ? "personal" : "distributed";
  }

  /** Personal → the personal mount; distributed → "project" unless a mount is named. */
  routeFor(level: Level, mountId?: string): Mount {
    if (mountId) {
      const m = this.mount(mountId);
      if (m.level !== level)
        throw new Error(`mount "${mountId}" is ${m.level}; cannot take a ${level} record`);
      return m;
    }
    const m =
      this.mounts.find((x) => x.level === level && (level === "personal" || x.id === "project")) ??
      this.mounts.find((x) => x.level === level);
    if (!m) {
      throw new Error(
        level === "distributed"
          ? "no distributed mount: run `ynm init` in the project (or configure a mount)"
          : "no personal mount available: this store is shared only; set level to distributed to share, or keep it private in a local ynm"
      );
    }
    return m;
  }

  private stamp(
    partial: Omit<MemoryRecord, "v" | "id" | "recordedAt" | "provenance"> & {
      provenance?: Partial<MemoryRecord["provenance"]>;
    }
  ): MemoryRecord {
    const at = this.now();
    const id = ulid(at.getTime());
    const record = {
      ...partial,
      v: 1 as const,
      id,
      memoryId: partial.op === "create" ? id : partial.memoryId,
      recordedAt: at.toISOString(),
      provenance: {
        actor: this.writer(),
        ...(this.caller?.client ? { client: this.caller.client } : {}),
        ...partial.provenance,
      },
    };
    return MemoryRecordSchema.parse(record);
  }

  private guard(level: Level, texts: Array<string | undefined>): void {
    if (level !== "distributed") return;
    const hits = findRedactions(texts.filter((t): t is string => !!t).join("\n"), this.redaction);
    if (hits.length) throw new RedactionError(hits);
  }

  /** Every free-text field of a record, for the redaction gate (ADR-007). */
  private static recordTexts(r: {
    content?: string;
    summary?: string;
    subject?: string;
    reason?: string;
    tags?: string[];
    data?: unknown;
    dataSchema?: string;
    /** Input shape: the free strings `--source` and `--session` carry before they are stamped. */
    source?: string;
    session?: string;
    /** Record shape: every provenance string, which an import takes from the file. */
    provenance?: {
      actor?: string;
      client?: string;
      tool?: string;
      source?: string;
      session?: string;
    };
  }): string[] {
    const p = r.provenance;
    return [
      r.content,
      r.summary,
      r.subject,
      r.reason,
      ...(r.tags ?? []),
      r.data === undefined ? undefined : JSON.stringify(r.data),
      r.dataSchema,
      r.source,
      r.session,
      p?.actor,
      p?.client,
      p?.tool,
      p?.source,
      p?.session,
    ].filter((t): t is string => !!t);
  }

  private async write(mount: Mount, record: MemoryRecord): Promise<WriteResult> {
    this.guard(record.level, Ynm.recordTexts(record));
    const res = await mount.log.append([record]);
    await this.index?.afterWrite(mount, record, res);
    return {
      memoryId: record.memoryId,
      recordId: record.id,
      mount: mount.id,
      namespace: record.namespace,
      level: record.level,
      revision: res.shards[0]?.revision ?? "",
    };
  }

  /** The `dream` settings this store was opened with. */
  get dreamSettings(): DreamConfig | undefined {
    return this.dreamConfig;
  }

  /** The patterns the redaction gate refuses in shared memory. */
  get redactionRules(): readonly string[] {
    return this.redaction;
  }

  private requireIndex(): IndexManager {
    if (!this.index) throw new Error("no index configured; recall and context need one");
    return this.index;
  }

  private mountsFor(q: { mount?: string; level?: Level[] }): Mount[] {
    this.requireMount(q.mount);
    return this.mounts.filter(
      (m) => (!q.mount || m.id === q.mount) && (!q.level?.length || q.level.includes(m.level))
    );
  }

  /** Indexed, ranked recall across mounts (ADR-005). */
  async recall(
    raw: RecallQuery | Record<string, unknown>,
    /** `everywhere`: a consolidation pass searching the store, which nothing narrows. */
    { everywhere: wholeStore = false }: { everywhere?: boolean } = {}
  ): Promise<RecallHit[]> {
    const parsed = RecallQuerySchema.parse(raw);
    const everywhere = wholeStore || !!parsed.everywhere;
    const asked = everywhere ? parsed.namespace : this.requestedList(parsed.namespace);
    // A list is searched as one query, so its hits are ranked against each other. The local
    // mounts take `@me` expanded; a remote takes it as asked and resolves it for the caller.
    const namespaces = Array.isArray(asked)
      ? parseNamespaceShares(asked.map((n) => this.local(n))).map((n) => n.namespace)
      : undefined;
    const q: RecallQuery = {
      ...parsed,
      namespace: Array.isArray(asked) || asked === undefined ? undefined : this.local(asked),
    };
    const remoteNamespaces = Array.isArray(asked)
      ? parseNamespaceShares(asked).map((n) => n.namespace)
      : [asked];
    const index = this.requireIndex();
    const out: RecallHit[] = [];
    const candidates = Math.max(q.limit * 4, 40);
    for (const mount of this.mountsFor(q)) {
      const ix = await index.forRead(mount);
      const hits = await ix.search({
        text: q.text,
        type: q.type,
        level: q.level,
        namespace: asked === undefined && !everywhere ? this.defaultScope(mount) : q.namespace,
        namespaces,
        ownUsers: asked === undefined && !everywhere ? this.ownUsers() : undefined,
        subject: q.subject,
        tags: q.tags,
        dataKey: q.dataKey,
        since: q.since,
        until: q.until,
        pinnedOnly: q.pinnedOnly,
        includeTombstoned: q.includeTombstoned,
        // Not memory yet: a share candidate is read in the review queue.
        excludeTags: [SHARE_CANDIDATE_TAG],
        limit: candidates,
      });
      const byId = await ix.get(hits.map((h) => h.memoryId));
      const ranked = rank([hits], byId, { hasText: !!q.text, now: this.now(), explain: q.explain });
      for (const r of ranked) {
        const m = byId.get(r.memoryId);
        if (!m) continue;
        out.push({
          memoryId: m.memoryId,
          mount: mount.id,
          score: r.score,
          explain: r.explain,
          type: m.type,
          level: m.level,
          namespace: m.namespace,
          subject: m.subject,
          tags: m.tags,
          summary: m.summary,
          content: m.content,
          pinned: m.pinned,
          importance: m.importance,
          updatedAt: m.updatedAt,
          ...(await this.authorField(m.state?.current.provenance.actor)),
          ...structuredFields(m),
        });
      }
    }
    out.sort((a, b) => b.score - a.score || (a.updatedAt < b.updatedAt ? 1 : -1));
    // A remote takes one namespace a call.
    const remote = (
      await Promise.all(
        remoteNamespaces.map((namespace) =>
          this.remoteRecall({ ...q, namespace }, everywhere && namespace === undefined)
        )
      )
    ).flat();
    return this.rerank(q, remote.length ? fuse([out, ...remote]) : out);
  }

  /** The remotes a read reaches: distributed ones, unless the query names another mount or level. */
  private remotesFor(q: { mount?: string; level?: Level[] }): RemoteStore[] {
    this.requireMount(q.mount);
    return this.remotes.filter(
      (r) => (!q.mount || r.id === q.mount) && (!q.level?.length || q.level.includes("distributed"))
    );
  }

  /** Each reachable remote's hits for the query; a remote that fails is noted and skipped. */
  private async remoteRecall(q: RecallQuery, everywhere: boolean): Promise<RecallHit[][]> {
    const { mount: _m, level: _l, everywhere: _e, ...query } = q;
    const lists = await Promise.all(
      this.remotesFor(q).map(async (r) => {
        try {
          const hits = await this.askRemote(query, everywhere, (a) =>
            r.call<RecallHit[]>("memory_recall", a)
          );
          this.remoteIssues.delete(r.id);
          // A hosted store holds only distributed memory; an older one leaves the level out.
          return (hits ?? []).map((h) => ({ ...h, mount: r.id, level: "distributed" as const }));
        } catch (err) {
          this.remoteIssues.set(r.id, (err as Error).message);
          return [];
        }
      })
    );
    return lists.filter((l) => l.length);
  }

  /**
   * A load from a remote. `everywhere` goes with it, so the remote lifts its own default
   * (ADR-024). One older than ADR-022 refuses the key; it loads whole anyway, so it is asked
   * again without.
   */
  private async askRemote<T>(
    args: Record<string, unknown>,
    everywhere: boolean,
    send: (args: Record<string, unknown>) => Promise<T>
  ): Promise<T> {
    if (everywhere)
      try {
        return await send({ ...args, everywhere });
      } catch (err) {
        if (!(err instanceof RemoteToolError && err.message.includes("everywhere"))) throw err;
      }
    return send(args);
  }

  /**
   * Judge-backed final stage (ADR-005): one noul per top candidate asking whether the memory
   * answers the query; skipped without a calibrated judge or when disabled.
   */
  private async rerank(q: RecallQuery, ranked: RecallHit[]): Promise<RecallHit[]> {
    const cfg = this.dreamConfig;
    const judge =
      this.models &&
      judgeFor(
        this.models,
        cfg,
        ranked.map((h) => h.level)
      );
    if (!q.text || !judge?.calibrated || !cfg?.rerank || q.rerank === false)
      return ranked.slice(0, q.limit);
    const top = ranked.slice(0, Math.max(q.limit, cfg.rerankTopK));
    const scored = await Promise.all(
      top.map(async (h) => {
        try {
          const j = await judge.judge(
            {
              query: q.text ?? "",
              memory: { summary: h.summary, content: h.content.slice(0, 2000) },
            },
            RERANK_QUESTION
          );
          const p = (j.answers.answers as { noul: number }).noul;
          const explain = h.explain
            ? { ...h.explain, relevance: p, total: 0.7 * p + 0.3 * h.score }
            : undefined;
          return { ...h, score: 0.7 * p + 0.3 * h.score, explain };
        } catch {
          return h;
        }
      })
    );
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, q.limit);
  }

  /**
   * The one place that chooses what a load reads: the namespaces the caller named, else the
   * session's load setting (`YNM_CONTEXT_NAMESPACES`), else, as `undefined`, the default
   * (`defaultScope`). `@me` is left as written, for a remote to resolve. A list comes back as a
   * list, one named namespace as a string. The setting is this process's own, so it never applies
   * to a hosted store's callers.
   */
  requestedList(named?: string | string[]): string | string[] | undefined {
    if (named?.length) return named;
    if (this.caller || this.sharedActor || !this.settings.contextNamespaces) return undefined;
    return parseContextSetting(this.settings.contextNamespaces);
  }

  /** `requestedList` as the local mounts read it, with `@me` expanded. */
  loadList(named?: string | string[]): string | string[] | undefined {
    const asked = this.requestedList(named);
    return Array.isArray(asked) ? asked.map((n) => this.local(n)) : asked && this.local(asked);
  }

  /** A name as this store files it: `@me` is the namespace of whoever is asking (ADR-021). */
  private local(name: string): string {
    const mine = this.caller
      ? userNamespace(this.caller.person)
      : this.sharedActor
        ? COMMON_NAMESPACE
        : userNamespace(this.userId);
    return expandMe(name, mine);
  }

  /**
   * What a load with nothing named reads from a mount (ADR-022). The personal store opens in every
   * project, so only the user's own namespace comes from it. Any other store loads all but other
   * people's `user/` namespaces (`ownUsers`).
   */
  private defaultScope(mount: Mount): string | undefined {
    if (mount.level !== "personal") return undefined;
    return userNamespace(this.caller?.person ?? this.userId);
  }

  /**
   * The `user/` namespaces a load with nothing named may read, in any store (ADR-024): the
   * caller's own. A shared caller is no person, so has none.
   */
  private ownUsers(): string[] {
    return this.sharedActor ? [] : [userNamespace(this.caller?.person ?? this.userId)];
  }

  /** A context query with its namespaces chosen by `requestedList`, unless it asks for everything. */
  private withLoadList(raw: ContextQuery | Record<string, unknown>): ContextQuery {
    const q = ContextQuerySchema.parse(raw);
    return q.everywhere ? q : { ...q, namespace: this.requestedList(q.namespace) };
  }

  /**
   * Pinned plus top memories packed to a token budget, as markdown (ADR-005). With named
   * namespaces it is compared with what their last start saw, as the session-start hook's block
   * is, and records nothing.
   */
  async context(raw: ContextQuery | Record<string, unknown>): Promise<ContextBlock> {
    const query = this.withLoadList(raw);
    const { namespace } = query;
    const named = Array.isArray(namespace) || namespace?.includes("=");
    const last = named
      ? this.lastStarts?.(
          parseNamespaceShares(([namespace].flat() as string[]).map((n) => this.local(n))).map(
            (n) => n.namespace
          )
        )
      : undefined;
    return (await this.startContext(query, last)).block;
  }

  /**
   * The context block, told what each namespace's last start saw: it then says what changed in
   * each brief. `seen` is what this start saw, for the caller to keep. Only named namespaces have
   * briefs printed, and nothing here calls a model.
   */
  async startContext(
    raw: ContextQuery | Record<string, unknown>,
    last: LastStarts = {}
  ): Promise<{ block: ContextBlock; seen: LastStarts }> {
    const q = this.withLoadList(raw);
    const asked =
      Array.isArray(q.namespace) || q.namespace?.includes("=")
        ? [q.namespace as string | string[]].flat()
        : undefined;
    const named = asked && parseNamespaceShares(asked.map((n) => this.local(n)));
    const single = q.namespace as string | undefined;
    const prefixes = named?.map((n) => n.namespace) ?? [single && this.local(single)];
    // A sized block (named namespaces or a size) has the fixed order and says what it left out;
    // without either, the block is as it always was.
    const size = q.size ?? (named && !q.budgetTokens ? "large" : undefined);
    const sized = !!(named || size);
    const budget = size ? CONTEXT_SIZES[size] : (q.budgetTokens ?? DEFAULT_BUDGET_TOKENS);
    const cost = size ? (text: string) => text.length : undefined;
    const listed = sized ? this.contextTags : [];
    const held = named && allowances(named, budget, "Memory", cost);
    const validAt = this.now().toISOString();
    const index = this.requireIndex();
    const pinned: IndexedMemory[] = [];
    const lists: Hit[][] = [];
    const byId = new Map<string, IndexedMemory>();
    const tagged: IndexedMemory[][] = listed.map(() => []);
    const briefMemories = new Map<string, IndexedMemory>();
    // The reader's own namespaces, the first named and `@me`: what was last saved in each has a
    // place. Only the types a "remember this" saves, so a run of close notes cannot fill it.
    const me = this.local(ME);
    const readers = (named ?? []).filter((n, i) => i === 0 || n.namespace === me);
    const latest = new Map<string, IndexedMemory[]>(readers.map((n) => [n.namespace, []]));
    const latestTypes = NEWEST_TYPES.filter((t) => !q.type?.length || q.type.includes(t));
    const eligible = new Set<string>();
    const deep = sized ? SIZED_CANDIDATES : undefined;
    for (const mount of this.mountsFor(q)) {
      const ix = await index.forRead(mount);
      // Occurrences never reach the block (buildContext drops them too); leaving them out of the
      // search keeps a long run of repeats from crowding out the candidates that can.
      // Each named namespace is searched on its own, so none crowds out another's candidates.
      for (const namespace of prefixes) {
        const unnamed = q.namespace === undefined && !q.everywhere;
        const base = {
          namespace: unnamed ? this.defaultScope(mount) : namespace,
          ownUsers: unnamed ? this.ownUsers() : undefined,
          level: q.level,
          type: q.type,
          excludeTags: [OCCURRENCE_TAG, SHARE_CANDIDATE_TAG],
          validAt,
        };
        if (named) {
          const found = await ix.search({
            ...base,
            type: q.type ?? ["reflective"],
            limit: Number.MAX_SAFE_INTEGER,
          });
          for (const m of (await ix.get(found.map((h) => h.memoryId))).values())
            if (isBrief(m)) briefMemories.set(m.memoryId, m);
        }
        const p = await ix.search({ ...base, pinnedOnly: true, limit: deep ?? 200 });
        for (const m of (await ix.get(p.map((h) => h.memoryId))).values()) pinned.push(m);
        const hits = await ix.search({ ...base, text: q.text, limit: deep ?? 100 });
        lists.push(hits);
        for (const [id, m] of await ix.get(hits.map((h) => h.memoryId))) byId.set(id, m);
        for (const [i, { tag }] of listed.entries()) {
          const t = await ix.search({
            ...base,
            tags: [tag],
            limit: listed[i]?.limit === "since-start" ? Number.MAX_SAFE_INTEGER : SIZED_CANDIDATES,
          });
          tagged[i]?.push(...(await ix.get(t.map((h) => h.memoryId))).values());
        }
        const newest = namespace === undefined ? undefined : latest.get(namespace);
        if (newest && latestTypes.length) {
          const found = await ix.search({ ...base, type: latestTypes, limit: SIZED_CANDIDATES });
          newest.push(...(await ix.get(found.map((h) => h.memoryId))).values());
        }
        if (sized) {
          const all = await ix.search({ ...base, limit: Number.MAX_SAFE_INTEGER });
          for (const h of all) eligible.add(h.memoryId);
        }
      }
    }
    // A brief is printed item by item, never as a memory of its own. One of a sub-namespace is
    // left out: only the named namespaces' briefs are printed.
    for (const id of briefMemories.keys()) {
      byId.delete(id);
      eligible.delete(id);
    }
    const plain = (m: IndexedMemory) => !briefMemories.has(m.memoryId);
    const briefs = briefSections(
      named?.map((n) => n.namespace) ?? [],
      [...briefMemories.values()],
      last,
      validAt
    );
    // Briefed means an item stands: a brief that is gone or all ended speaks for nothing.
    const briefed = new Set([...briefs.hashes].filter(([, h]) => h.length).map(([n]) => n));
    const ranked: Ranked[] = rank([lists.flat().filter((h) => byId.has(h.memoryId))], byId, {
      hasText: !!q.text,
      now: this.now(),
    });
    const pins = pinned.filter(plain);
    pins.sort((a, b) => b.importance - a.importance || (a.updatedAt < b.updatedAt ? 1 : -1));
    const newestFirst = (a: IndexedMemory, b: IndexedMemory) =>
      a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0;
    // The namespace of the named ones that holds a memory.
    const owner = (m: IndexedMemory) =>
      named?.find((n) => `${m.namespace}/`.startsWith(`${n.namespace}/`))?.namespace;
    // Pinned, the reader's newest, the shared namespaces' briefs (all but the first named), each
    // listed tag's newest, the reader's own brief, then what was written with an end date since a brief.
    const first: Packable[] = [...pins];
    const taken = new Set(first.map((m) => m.memoryId));
    // Why each memory is in the block; one that is not here ranked its way in.
    const why = new Map<string, Omit<Included, "id">>(
      pins.map((m) => [m.memoryId, { reason: "pinned" }])
    );
    const add = (m: Packable, reason: Omit<Included, "id">) => {
      if (taken.has(m.memoryId)) return;
      taken.add(m.memoryId);
      why.set(m.memoryId, reason);
      first.push(m);
    };
    for (const found of latest.values()) {
      found
        // A brief speaks for what was there when it was written, not for what came after.
        .filter(
          (m) =>
            !taken.has(m.memoryId) &&
            (!briefed.has(m.namespace) || m.updatedAt > (briefs.writtenAt.get(m.namespace) ?? ""))
        )
        .sort(newestFirst)
        .slice(0, NEWEST_PER_NAMESPACE)
        .forEach((m) => {
          add(m, { reason: "newest" });
        });
    }
    const addBrief = (m: Packable) => add(m, { reason: "brief" });
    const own = named?.[0]?.namespace;
    for (const b of briefs.sections) if (b.namespace !== own) b.entries.forEach(addBrief);
    const sinceStart: Array<{ tag: string; ids: string[] }> = [];
    listed.forEach(({ tag, limit }, i) => {
      const fresh = (tagged[i] ?? []).filter(plain).sort(newestFirst);
      if (limit === "since-start") {
        const since = fresh.filter((m) => {
          const at = last[owner(m) ?? m.namespace]?.at;
          return !at || m.updatedAt > at;
        });
        sinceStart.push({ tag, ids: since.map((m) => m.memoryId) });
        since.forEach((m) => {
          add(m, { reason: "tag", tag });
        });
      } else
        fresh
          .filter((m) => !taken.has(m.memoryId))
          .slice(0, limit)
          .forEach((m) => {
            add(m, { reason: "tag", tag });
          });
    });
    for (const b of briefs.sections) if (b.namespace === own) b.entries.forEach(addBrief);
    [...byId.values()]
      .filter((m) => {
        const written = briefs.writtenAt.get(m.namespace);
        return !!written && m.updatedAt > written && !!m.state?.current.validTo;
      })
      .sort(newestFirst)
      .forEach((m) => {
        add(m, { reason: "newest" });
      });
    // A briefed namespace's other memories are the brief's to speak for.
    const rest = ranked.filter((r) => !briefed.has(byId.get(r.memoryId)?.namespace ?? ""));
    const seen: LastStarts = {};
    for (const { namespace } of named ?? [])
      seen[namespace] = { at: validAt, items: briefs.hashes.get(namespace) ?? [] };

    // A remote is asked by the names as given, each held to its local name's allowance.
    const remoteNames = asked && parseNamespaceShares(asked).map((n) => n.namespace);
    const remote = await this.remoteContext(
      { ...q, budget, chars: !!size },
      named?.map((n, i) => ({ ...n, ask: remoteNames?.[i] as string })),
      held
    );
    const used = remote.reduce((n, b) => n + (size ? b.markdown.length + 1 : b.tokens), 0);
    const spare = held?.left.slice();
    const pack = (reserve: number) =>
      buildContext(
        first,
        rest,
        byId,
        budget - used - reserve,
        "Memory",
        held && spare ? { bucket: held.bucket, left: spare.slice() } : undefined,
        { cost, full: sized }
      );
    const join = (local: ContextBlock): ContextBlock =>
      remote.length
        ? {
            // An empty personal section has empty markdown, so it drops out here.
            markdown: [local.markdown, ...remote.map((b) => b.markdown)].filter(Boolean).join("\n"),
            included: [local.included, ...remote.map((b) => b.included)].flat(),
            tokens: local.tokens + remote.reduce((n, b) => n + b.tokens, 0),
            truncated: local.truncated || remote.some((b) => b.truncated),
          }
        : local;
    // Brief lines are not memories: they are kept out of `included`, and counted on their own.
    const lines = first.filter((m) => m.line !== undefined).map((m) => m.memoryId);
    const isLine = new Set(lines);
    // A remote says why for its own memories; one too old to say leaves them out of `reasons`.
    const told = new Map(remote.flatMap((b) => b.reasons ?? []).map((r) => [r.id, r]));
    const away = new Set(remote.flatMap((b) => b.included));
    const reasons = (included: string[]) => {
      const out = new Map<string, Included>();
      for (const id of included) {
        const theirs = told.get(id);
        if (isLine.has(id)) {
          const brief = briefs.sources.get(id)?.memoryId;
          if (brief) out.set(brief, { id: brief, reason: "brief" });
        } else if (theirs) out.set(id, theirs);
        else if (!away.has(id)) out.set(id, { id, ...(why.get(id) ?? { reason: "rank" }) });
      }
      return [...out.values()];
    };
    const done = (block: ContextBlock) => ({
      block: {
        ...block,
        included: block.included.filter((id) => !isLine.has(id)),
        reasons: reasons(block.included),
      },
      seen,
    });
    let local = pack(0);
    if (!sized) return done(join(local));

    const missed = (block: ContextBlock) => {
      const got = new Set(block.included);
      return (
        eligible.size -
        block.included.filter((id) => eligible.has(id)).length +
        lines.filter((id) => !got.has(id)).length
      );
    };
    const shared = remote.some((b) => b.truncated);
    if (!missed(local) && !shared) return done({ ...join(local), leftOut: 0 });
    const untold = (block: ContextBlock) =>
      sinceStart
        .map(({ tag, ids }) => ({
          tag,
          count: ids.filter((id) => !block.included.includes(id)).length,
        }))
        .filter((t) => t.count);
    // Make room for the last line, sized for the largest counts it could show.
    const note = leftOutLine(
      eligible.size + lines.length,
      shared,
      sinceStart.map(({ tag, ids }) => ({ tag, count: ids.length }))
    );
    local = pack(cost ? cost(note) : estimateTokens(note));
    const block = join(local);
    const leftOut = missed(local);
    const lastLine = leftOutLine(leftOut, shared, untold(local));
    const markdown = [block.markdown || "## Memory\n", lastLine].join("");
    const length = cost ? markdown.length : estimateTokens(markdown);
    // A budget too small for even the last line keeps it out rather than cutting it.
    if (length > budget) return done({ ...block, leftOut, truncated: true });
    return done({
      ...block,
      markdown,
      tokens: estimateTokens(markdown),
      leftOut,
      truncated: true,
    });
  }

  /**
   * Each remote's own context section, within its share of the budget and a short timeout, so a
   * slow or unreachable hosted store never holds up a session; it is noted and left out. A remote
   * takes one namespace a call, so named namespaces are asked for one by one, each out of its own
   * allowance, and their lines join under one heading.
   */
  private async remoteContext(
    q: {
      mount?: string;
      level?: Level[];
      namespace?: string | string[];
      text?: string;
      everywhere?: boolean;
      /** The whole block's budget: characters when `chars`, else tokens. */
      budget: number;
      chars: boolean;
    },
    named?: Array<NamespaceShare & { ask: string }>,
    held?: Allowances
  ): Promise<ContextBlock[]> {
    const remotes = this.remotesFor(q);
    if (!remotes.length) return [];
    const portion = REMOTE_CONTEXT_SHARE / remotes.length;
    // A remote is asked in tokens, about four characters each.
    const tokensOf = (room: number) => Math.floor(q.chars ? room / 4 : room);
    const unshared = named?.filter((n) => n.share === undefined).length ?? 0;
    const asks =
      named && held
        ? named.map(({ namespace, ask, share }) => {
            const bucket = held.bucket(namespace);
            const room = (held.left[bucket] ?? 0) / (share === undefined ? unshared : 1);
            return { namespace: ask, bucket, budgetTokens: tokensOf(room * portion) };
          })
        : [
            {
              namespace: q.namespace as string | undefined,
              bucket: 0,
              budgetTokens: tokensOf(q.budget * portion),
            },
          ];
    const blocks = await Promise.all(
      remotes.map(async (r) => {
        let failed: Error | undefined;
        const parts = await Promise.all(
          asks
            .filter((a) => !named || a.budgetTokens > 0)
            .map(async ({ namespace, bucket, budgetTokens }) => {
              try {
                const block = await this.askRemote(
                  { namespace, text: q.text, budgetTokens },
                  !!q.everywhere,
                  (a) => r.context(a, REMOTE_CONTEXT_TIMEOUT_MS)
                );
                if (held) {
                  const took = q.chars ? block.markdown.length : block.tokens;
                  held.left[bucket] = (held.left[bucket] ?? 0) - took;
                }
                return block;
              } catch (err) {
                failed = err as Error;
                return undefined;
              }
            })
        );
        if (failed) this.remoteIssues.set(r.id, failed.message);
        else this.remoteIssues.delete(r.id);
        const found = parts.filter((b): b is ContextBlock => !!b?.included.length);
        if (!found.length) return undefined;
        const lines = found.map((b) => b.markdown.replace(/^## Memory\n/, "")).join("");
        return {
          markdown: `## Shared memory (${r.id})\n${lines}`,
          included: found.flatMap((b) => b.included),
          reasons: found.flatMap((b) => b.reasons ?? []),
          tokens: found.reduce((n, b) => n + b.tokens, 0),
          truncated: found.some((b) => b.truncated),
        };
      })
    );
    return blocks.filter((b): b is NonNullable<typeof b> => !!b);
  }

  async reindex(mountId?: string): Promise<Record<string, number>> {
    this.requireMount(mountId);
    const index = this.requireIndex();
    const out: Record<string, number> = {};
    for (const mount of this.mounts) {
      if (mountId && mount.id !== mountId) continue;
      out[mount.id] = await index.rebuild(mount);
    }
    return out;
  }

  async pin(memoryId: string, pinned = true, mount?: string): Promise<WriteResult> {
    return this.annotate({ memoryId, mount, pinned, reason: pinned ? "pinned" : "unpinned" });
  }

  /** Physical removal with an audit marker (ADR-002). History stays unless forgetHistory. */
  async purge(
    raw: PurgeInput | Record<string, unknown>
  ): Promise<{ memoryId: string; removed: number; mount: string }> {
    const input = PurgeInputSchema.parse(raw);
    const prior = await this.existing(input.memoryId);
    const mount = this.mount(prior.mount);
    const res = await mount.log.purge(input.memoryId, { forgetHistory: input.forgetHistory });
    const marker = this.stamp({
      memoryId: input.memoryId,
      op: "purge-marker",
      type: prior.type,
      level: prior.level,
      namespace: prior.namespace,
      tags: [],
      links: [],
      reason: `${input.reason}${input.forgetHistory ? " (history dropped)" : ""}`,
      provenance: {},
    });
    await mount.log.append([marker]);
    if (this.index) {
      const ix = await this.index.indexFor(mount);
      await ix.remove([input.memoryId]);
      await this.index.rebuild(mount);
    }
    return { memoryId: input.memoryId, removed: res.removed, mount: mount.id };
  }

  /**
   * Moves a namespace, and everything under it, to a new name in every local store, keeping ids,
   * history, pins and links (ADR-020). A dry run unless `apply` is set. Each memory stays in the
   * store and level it was in. For the CLI: no tool or hosted caller reaches it.
   */
  async moveNamespace(raw: MoveInput | Record<string, unknown>): Promise<MoveReport> {
    const input = MoveInputSchema.parse(raw);
    const { from, to } = input;
    if (this.caller || this.sharedActor) throw new ForbiddenNamespaceError(from);
    const mounts = await planMove(this.mounts, input);
    const report = {
      from,
      to,
      applied: input.apply,
      mounts,
      remotes: this.remotes.map((r) => r.id),
    };
    if (!input.apply) return report;
    await applyMove(this.mounts, mounts, { from, to, at: this.now().toISOString() });
    for (const mount of this.mounts) {
      const records: MemoryRecord[] = [];
      for await (const r of mount.log.scan()) records.push(r);
      const again = movedConsent(records, from, to).map(({ like, memoryId, ...consent }) =>
        this.stamp({
          memoryId,
          op: "annotate",
          type: like.type,
          level: like.level,
          namespace: like.namespace,
          tags: [],
          links: [],
          data: { consent },
          reason: `namespace moved from ${from}`,
          provenance: {},
        })
      );
      if (again.length) await mount.log.append(again);
      await this.index?.rebuild(mount);
    }
    return report;
  }

  /** Memories waiting for a human or agent decision after a low-confidence model call. */
  async reviewQueue(
    mountId?: string
  ): Promise<Array<MemoryWithMount & { answers?: ShareAnswers }>> {
    this.requireMount(mountId);
    // Every mount is read: a candidate's sources need not sit in the mount that holds it.
    const all = await this.list({ includeTombstoned: true });
    const share = this.dreamConfig?.share;
    const byId = new Map(all.map((m) => [m.memoryId, m]));
    return all
      .filter((m) => !m.tombstoned && m.needsReview && (!mountId || m.mount === mountId))
      .map((m) => {
        const shown = withoutShareSources(m);
        if (!share?.consent || !isShareCandidate(m)) return shown;
        const { answers } = consentState(m, byId, share, this.clock());
        return { ...shown, answers };
      });
  }

  async indexStatus(): Promise<FreshnessReport[]> {
    if (!this.index) return [];
    const out: FreshnessReport[] = [];
    for (const mount of this.mounts) out.push(await this.index.freshness(mount));
    return out;
  }

  /** The well-known namespace of a level (ADR-001), where an unnamed write goes with no save setting. */
  defaultNamespace(level: Level): string {
    return level === "personal" ? `user/${this.userId}` : "common";
  }

  /**
   * Write-path judge (ADR-012, decided): when a calibrated judge is available, score importance
   * (only if the caller left the default) and refuse content it flags as sensitive.
   */
  private async judgeOnWrite(
    input: RememberInput,
    level: Level,
    personalStaysLocal = false
  ): Promise<{ importance?: number; judgment?: Record<string, unknown> }> {
    const gate = personalStaysLocal ? undefined : this.dreamConfig;
    const judge = this.models && judgeFor(this.models, gate, [level]);
    if (!judge?.calibrated || this.dreamConfig?.judgeOnWrite === false) return {};
    try {
      const j = await judge.judge(
        {
          memory: {
            type: input.type,
            content: input.content.slice(0, 4000),
            summary: input.summary ?? "",
          },
        },
        WRITE_QUESTIONS
      );
      const sensitive = (j.answers.sensitive as { noul: number }).noul;
      if (sensitive >= 0.9)
        throw new RedactionError([
          { pattern: "judge:sensitive", sample: `p=${sensitive.toFixed(2)}` },
        ]);
      const score = j.answers.importance as { score: number; confidence: number };
      const importance =
        input.importance === 0.5 && score.confidence >= 0.5 ? score.score / 4 : undefined;
      return {
        importance,
        judgment: {
          judgments: [
            {
              pass: "write",
              model: j.model,
              calibrated: j.calibrated,
              at: this.now().toISOString(),
              questions: WRITE_QUESTIONS,
              answers: j.answers,
              usage: j.usage,
            },
          ],
        },
      };
    } catch (e) {
      if (e instanceof RedactionError) throw e;
      return {};
    }
  }

  async remember(
    raw: RememberInput | Record<string, unknown>,
    mountId?: string,
    /** `personalStaysLocal`: no hosted judge sees a personal write, whatever the config allows. */
    { personalStaysLocal = false }: { personalStaysLocal?: boolean } = {}
  ): Promise<WriteResult> {
    const input = RememberInputSchema.parse(raw);
    // Personal by default; sharing is chosen. Where only sharing is possible, it must be asked for.
    if (input.level === undefined && !this.mounts.some((m) => m.level === "personal"))
      throw new ShareRequiredError();
    const level = input.level ?? "personal";
    const remote = this.remoteTarget(level, mountId);
    const chosen = this.saveNamespace(input.namespace);
    if (remote) {
      this.guard(level, Ynm.recordTexts(input));
      const { level: _l, namespace: _n, ...rest } = input;
      return this.onRemote(remote, "memory_remember", {
        ...rest,
        level: "distributed",
        // `@me` is left out: a hosted store files that under the signed-in person's own id.
        ...(chosen === undefined || chosen === ME ? {} : { namespace: chosen }),
      });
    }
    const namespace = this.namespaceFor(level, chosen && this.local(chosen));
    this.assertCanAlter(namespace);
    const mount = this.routeFor(level, mountId);
    this.guard(level, Ynm.recordTexts(input));
    const judged = await this.judgeOnWrite(input, level, personalStaysLocal);
    const record = this.stamp({
      memoryId: "",
      op: "create",
      type: input.type,
      level,
      namespace,
      subject: input.subject,
      tags: input.tags,
      content: input.content,
      summary: input.summary ?? summarize(input.content),
      dataSchema: input.dataSchema,
      importance: judged.importance ?? input.importance,
      confidence: input.confidence,
      validFrom: input.validFrom,
      validTo: input.validTo,
      ttl: input.ttl,
      links: input.links,
      data: judged.judgment ? { ...(input.data ?? {}), ...judged.judgment } : input.data,
      provenance: { session: input.session, source: input.source },
    });
    return this.write(mount, record);
  }

  /**
   * The namespace a save asks for: the one named, else the session's save setting
   * (`YNM_NAMESPACE`), else none. The setting is this process's own, as the load setting is.
   */
  private saveNamespace(named: string | undefined): string | undefined {
    if (named !== undefined) return named;
    if (this.caller || this.sharedActor || !this.settings.saveNamespace) return undefined;
    return parseSaveSetting(this.settings.saveNamespace);
  }

  /**
   * Where a write goes, given the name `saveNamespace` chose: with none, the writer's own. On a personal mount that is
   * `user/<user id>` (as is `common`, which never leaves the machine); for a signed-in person on
   * a hosted store it is `user/<person id>`; otherwise `common`.
   */
  private namespaceFor(level: Level, named: string | undefined): string {
    if (level === "personal" && (named === undefined || named === COMMON_NAMESPACE))
      return `user/${this.userId}`;
    if (named !== undefined) return named;
    return this.caller ? `user/${this.caller.person}` : COMMON_NAMESPACE;
  }

  /**
   * The remote a write goes to: the one named, or, for a distributed write with no local
   * distributed mount to take it, the first remote.
   */
  private remoteTarget(level: Level, mountId?: string): RemoteStore | undefined {
    if (mountId) return this.remotes.find((r) => r.id === mountId);
    if (level !== "distributed" || this.mounts.some((m) => m.level === "distributed")) return;
    return this.remotes[0];
  }

  /** A write on a remote, answered in the local shape with the remote as its mount. */
  private async onRemote(
    remote: RemoteStore,
    tool: string,
    args: Record<string, unknown>
  ): Promise<WriteResult> {
    const r = await remote.call<WriteResult>(tool, args);
    return { ...r, mount: remote.id };
  }

  /**
   * The hosted store an edit (supersede, annotate, forget) goes to, or undefined for a memory a
   * local mount holds. Only the store the caller named is sent anything: an id this machine does
   * not hold may be a personal memory from elsewhere or a typing slip, so it is never tried on
   * the hosted stores in turn.
   */
  private async editTarget(memoryId: string, mount?: string): Promise<RemoteStore | undefined> {
    this.requireMount(mount);
    const local = await this.find(memoryId);
    if (local) {
      if (mount && mount !== local.mount)
        throw new Error(`memory ${memoryId} is in mount ${local.mount}, not ${mount}`);
      return;
    }
    const remote = this.remotes.find((r) => r.id === mount);
    if (remote) return remote;
    const hosted = this.remotes.map((r) => r.id).join(", ");
    throw new Error(
      mount || !hosted
        ? `unknown memory ${memoryId}`
        : `unknown memory ${memoryId} in the local mounts; to edit one in a hosted store, name its mount (${hosted})`
    );
  }

  /** An edit on a hosted store. `mount` is this machine's name for it, so it is not sent. */
  private async editRemote(
    remote: RemoteStore,
    tool: string,
    input: Record<string, unknown> & { mount?: string }
  ): Promise<WriteResult> {
    const { mount: _, ...args } = input;
    this.guard("distributed", [JSON.stringify(args)]);
    return this.onRemote(remote, tool, args);
  }

  /** The distributed mount that keeps the people document, when its provider can. */
  private peopleMount(): Mount | undefined {
    const m =
      this.mounts.find((x) => x.level === "distributed" && x.id === "project") ??
      this.mounts.find((x) => x.level === "distributed");
    return m?.log.readDocument && m.log.writeDocument ? m : undefined;
  }

  /** Nicknames and linked logins; cached briefly, since every signed-in request resolves one. */
  async people(fresh = false): Promise<PeopleDoc> {
    const cache = this.peopleCache;
    if (!fresh && cache.doc && this.now().getTime() - cache.at < PEOPLE_TTL_MS) return cache.doc;
    const mount = this.peopleMount();
    const doc = parsePeople((await mount?.log.readDocument?.(PEOPLE_DOCUMENT))?.text);
    cache.doc = doc;
    cache.at = this.now().getTime();
    return doc;
  }

  /**
   * Who wrote something, for display, when a signed-in person did: their nickname, else their
   * person id. Undefined for every other actor, which listings already identify by level.
   */
  async authorOf(actor: string | undefined): Promise<string | undefined> {
    const person = personOfActor(actor);
    if (!person) return undefined;
    return (await this.people()).people[person]?.nickname ?? person;
  }

  private async authorField(actor: string | undefined): Promise<{ author?: string }> {
    const author = await this.authorOf(actor);
    return author ? { author } : {};
  }

  /** The person a login belongs to. */
  async personFor(login: Login): Promise<string> {
    return resolvePerson(await this.people(), login);
  }

  /** Read, change and write the people document, retrying when someone else wrote first. */
  private async updatePeople(change: (doc: PeopleDoc) => void): Promise<PeopleDoc> {
    const mount = this.peopleMount();
    if (!mount?.log.readDocument || !mount.log.writeDocument)
      throw new Error("this store keeps no people (it has no distributed mount that can)");
    for (let attempt = 0; attempt < 5; attempt++) {
      const current = await mount.log.readDocument(PEOPLE_DOCUMENT);
      const doc = parsePeople(current?.text);
      change(doc);
      const text = `${JSON.stringify(doc, null, 2)}\n`;
      if (await mount.log.writeDocument(PEOPLE_DOCUMENT, text, current?.version ?? null)) {
        this.peopleCache.doc = doc;
        this.peopleCache.at = this.now().getTime();
        return doc;
      }
    }
    throw new Error("the people document kept changing underneath this write; try again");
  }

  /** Sets (or, with no nickname, clears) how a person appears to everyone who reads the store. */
  async setNickname(person: string, nickname: string | undefined): Promise<PeopleDoc> {
    const id = PersonIdSchema.parse(person);
    const name = nickname === undefined ? undefined : NicknameSchema.parse(nickname);
    return this.updatePeople((doc) => {
      const prior = doc.people[id];
      doc.people[id] = {
        logins: prior?.logins ?? [],
        ...(name ? { nickname: name } : {}),
        updatedAt: this.now().toISOString(),
      };
    });
  }

  /**
   * Links a login to an existing person, so signing in with it (say, through a new identity
   * provider) writes as that person. A login belongs to one person; linking moves it.
   */
  async linkLogin(login: Login, person: string): Promise<PeopleDoc> {
    const id = PersonIdSchema.parse(person);
    const key = loginKey(login);
    return this.updatePeople((doc) => {
      const at = this.now().toISOString();
      for (const [other, p] of Object.entries(doc.people))
        if (other !== id && p.logins.includes(key))
          doc.people[other] = { ...p, logins: p.logins.filter((l) => l !== key), updatedAt: at };
      const prior = doc.people[id];
      doc.people[id] = {
        ...prior,
        logins: [...new Set([...(prior?.logins ?? []), key])],
        updatedAt: at,
      };
    });
  }

  /**
   * Finds one memory by id. A fresh index (ADR-005) holds each memory's folded state, so a hit
   * reads no records at all and a pass of N edits stays N index lookups, not N scans of the
   * namespace. An index entry without state falls back to reading only the shards of its namespace
   * and type; with no index, or one that does not know the id, every record of every mount is
   * scanned.
   */
  async find(memoryId: string): Promise<MemoryWithMount | null> {
    const known = await this.indexed(memoryId);
    if (known) {
      if (known.state) return { ...known.state, mount: known.mount };
      const mount = this.mounts.find((x) => x.id === known.mount);
      if (mount) {
        const found = await Ynm.foldOne(mount, memoryId, {
          level: mount.level,
          namespace: known.namespace,
          type: known.type,
        });
        if (found) return found;
      }
    }
    for (const mount of this.mounts) {
      const found = await Ynm.foldOne(mount, memoryId);
      if (found) return found;
    }
    return null;
  }

  /** Where the index says a memory lives: its mount, namespace and type; null when unknown. */
  private async indexed(
    memoryId: string
  ): Promise<{ mount: string; namespace: string; type: MemoryType; state?: Memory } | null> {
    if (!this.index) return null;
    for (const mount of this.mounts) {
      let ix: MemoryIndex;
      try {
        ix = await this.index.ensureFresh(mount);
      } catch (err) {
        if (!isIndexError(err)) throw err;
        // A write decides on what it finds here, so it scans the store, not an older index.
        return null;
      }
      const hit = (await ix.get([memoryId])).get(memoryId);
      if (hit)
        return { mount: mount.id, namespace: hit.namespace, type: hit.type, state: hit.state };
    }
    return null;
  }

  private static async foldOne(
    mount: Mount,
    memoryId: string,
    filter?: ShardFilter
  ): Promise<MemoryWithMount | null> {
    const records: MemoryRecord[] = [];
    for await (const r of mount.log.scan(filter)) if (r.memoryId === memoryId) records.push(r);
    if (!records.length) return null;
    const m = fold(records).memories.get(memoryId);
    return m ? { ...m, mount: mount.id } : null;
  }

  private async existing(memoryId: string): Promise<MemoryWithMount> {
    const m = await this.find(memoryId);
    if (!m) throw new Error(`unknown memory ${memoryId}`);
    return m;
  }

  async supersede(raw: SupersedeInput | Record<string, unknown>): Promise<WriteResult> {
    const input = SupersedeInputSchema.parse(raw);
    const remote = await this.editTarget(input.memoryId, input.mount);
    if (remote) return this.editRemote(remote, "memory_supersede", input);
    const prior = await this.existing(input.memoryId);
    this.assertCanAlter(prior.namespace);
    const mount = this.mount(prior.mount);
    this.guard(prior.level, Ynm.recordTexts({ ...input, subject: input.subject ?? undefined }));
    const record = this.stamp({
      memoryId: prior.memoryId,
      op: "supersede",
      type: prior.type,
      level: prior.level,
      namespace: prior.namespace,
      subject: input.subject ?? prior.subject,
      tags: input.tags,
      content: input.content,
      summary: input.summary ?? summarize(input.content),
      data: input.data,
      dataSchema: input.dataSchema,
      importance: input.importance,
      confidence: input.confidence,
      validFrom: input.validFrom,
      validTo: input.validTo,
      links: [{ rel: "supersedes", to: prior.memoryId }, ...input.links],
      provenance: { session: input.session, source: input.source },
    });
    return this.write(mount, record);
  }

  async annotate(raw: AnnotateInput | Record<string, unknown>): Promise<WriteResult> {
    const input = AnnotateInputSchema.parse(raw);
    const remote = await this.editTarget(input.memoryId, input.mount);
    if (remote) return this.editRemote(remote, "memory_annotate", input);
    const prior = await this.existing(input.memoryId);
    this.assertCanAlter(prior.namespace);
    const record = this.stamp({
      memoryId: prior.memoryId,
      op: "annotate",
      type: prior.type,
      level: prior.level,
      namespace: prior.namespace,
      tags: input.tags ?? [],
      links: input.links ?? [],
      importance: input.importance,
      confidence: input.confidence,
      pinned: input.pinned,
      needsReview: input.needsReview,
      reason: input.reason,
      data: input.data,
      provenance: { session: input.session },
    });
    return this.write(this.mount(prior.mount), record);
  }

  async forget(raw: ForgetInput | Record<string, unknown>): Promise<WriteResult> {
    const input = ForgetInputSchema.parse(raw);
    const remote = await this.editTarget(input.memoryId, input.mount);
    if (remote) return this.editRemote(remote, "memory_forget", input);
    const prior = await this.existing(input.memoryId);
    this.assertCanAlter(prior.namespace);
    const record = this.stamp({
      memoryId: prior.memoryId,
      op: "tombstone",
      type: prior.type,
      level: prior.level,
      namespace: prior.namespace,
      tags: [],
      links: [],
      reason: input.reason,
      provenance: { session: input.session },
    });
    return this.write(this.mount(prior.mount), record);
  }

  /** Copies a personal memory into a distributed mount as a new memory linked derives-from (ADR-007). */
  async promote(memoryId: string, mountId?: string): Promise<WriteResult> {
    const prior = await this.existing(memoryId);
    if (prior.level !== "personal") throw new Error(`memory ${memoryId} is already distributed`);
    const cur = prior.current;
    this.guard("distributed", [cur.content, cur.summary, JSON.stringify(cur.data ?? null)]);
    const remote = this.remoteTarget("distributed", mountId);
    if (remote)
      // A copy, shared through the hosted store as the signed-in person; the personal original
      // stays here, and its id means nothing there, so no link back.
      return this.onRemote(remote, "memory_remember", {
        type: prior.type,
        level: "distributed",
        ...(prior.namespace.startsWith("user/") ? {} : { namespace: prior.namespace }),
        subject: prior.subject,
        tags: prior.tags,
        content: cur.content,
        summary: cur.summary,
        data: cur.data,
        dataSchema: cur.dataSchema,
        importance: prior.importance,
        confidence: prior.confidence,
        source: `promoted:${prior.mount}`,
      });
    const target = this.routeFor("distributed", mountId);
    const record = this.stamp({
      memoryId: "",
      op: "create",
      type: prior.type,
      level: "distributed",
      namespace: prior.namespace.startsWith("user/") ? "common" : prior.namespace,
      subject: prior.subject,
      tags: prior.tags,
      content: cur.content,
      summary: cur.summary,
      data: cur.data,
      dataSchema: cur.dataSchema,
      importance: prior.importance,
      confidence: prior.confidence,
      links: [{ rel: "derives-from", to: prior.memoryId }],
      provenance: { source: `promoted:${prior.mount}` },
    });
    return this.write(target, record);
  }

  private static shardFilter(f: ListOptions): ShardFilter {
    return {
      level: f.level,
      type: f.type,
      namespace: f.namespace,
      fromBucket: f.since?.slice(0, 7),
      toBucket: f.until?.slice(0, 7),
    };
  }

  /** Raw records across mounts, for export and diagnostics. */
  async records(
    f: ListOptions = { includeTombstoned: false },
    onProblem?: (m: string, p: ParseProblem) => void
  ): Promise<Array<MemoryRecord & { mount: string }>> {
    this.requireMount(f.mount);
    const out: Array<MemoryRecord & { mount: string }> = [];
    for (const mount of this.mounts) {
      if (f.mount && mount.id !== f.mount) continue;
      if (f.level && mount.level !== f.level) continue;
      const rows: Array<MemoryRecord & { mount: string }> = [];
      for await (const r of mount.log.scan(Ynm.shardFilter(f), (p) => onProblem?.(mount.id, p)))
        rows.push({ ...r, mount: mount.id });
      // A purge marker is authoritative: lines a sync brought back for a purged memory are not
      // exported. The marker itself stays, as the audit trail.
      const purged = new Set(rows.filter((r) => r.op === "purge-marker").map((r) => r.memoryId));
      for (const r of rows) if (r.op === "purge-marker" || !purged.has(r.memoryId)) out.push(r);
    }
    return out;
  }

  /** Folded memories across mounts, newest first (ADR-004). */
  async list(f: ListOptions = { includeTombstoned: false }): Promise<MemoryWithMount[]> {
    this.requireMount(f.mount);
    const out: MemoryWithMount[] = [];
    for (const mount of this.mounts) {
      if (f.mount && mount.id !== f.mount) continue;
      if (f.level && mount.level !== f.level) continue;
      const records: MemoryRecord[] = [];
      for await (const r of mount.log.scan(Ynm.shardFilter(f))) records.push(r);
      for (const m of fold(records).memories.values()) {
        if (m.tombstoned && !f.includeTombstoned) continue;
        if (f.since && m.updatedAt < f.since) continue;
        if (f.until && m.updatedAt > f.until) continue;
        if (f.needsReview !== undefined && m.needsReview !== f.needsReview) continue;
        out.push({ ...m, mount: mount.id });
      }
    }
    out.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
    return f.limit ? out.slice(0, f.limit) : out;
  }

  async exportJsonl(f: ListOptions = { includeTombstoned: true }): Promise<string> {
    const records = await this.records(f);
    return serializeJsonl(records.map(({ mount: _m, ...r }) => r));
  }

  /** Imports JSONL, routing each record by its level; bad lines are reported, not fatal. */
  async importJsonl(
    text: string,
    mountId?: string
  ): Promise<{ imported: number; problems: string[] }> {
    const { records, problems } = parseJsonl(text);
    const byMount = new Map<Mount, MemoryRecord[]>();
    for (const r of records) {
      const mount = this.routeFor(r.level, mountId);
      this.guard(r.level, Ynm.recordTexts(r));
      const list = byMount.get(mount) ?? [];
      list.push(r);
      byMount.set(mount, list);
    }
    let imported = 0;
    for (const [mount, list] of byMount) imported += (await mount.log.append(list)).appended;
    return { imported, problems: problems.map((p) => `line ${p.line}: ${p.message}`) };
  }

  /**
   * Syncs every replicating distributed mount. A personal mount syncs only when it is named and
   * the caller sets `allowPersonal`, which the CLI does for an explicit `--remote`; the MCP tool
   * and any other caller never do.
   */
  async sync(
    opts: SyncOptions & { mount?: string; allowPersonal?: boolean } = {}
  ): Promise<Record<string, SyncResult>> {
    const { allowPersonal, ...syncOpts } = opts;
    this.requireMount(opts.mount);
    const named = this.mounts.find((m) => m.id === opts.mount);
    if (named?.level === "personal" && !allowPersonal) throw new PersonalSyncError(named.id);
    const results: Record<string, SyncResult> = {};
    for (const mount of this.mounts) {
      if (opts.mount ? mount.id !== opts.mount : mount.level !== "distributed") continue;
      if (!mount.log.sync) continue;
      const mountOpts = {
        ...syncOpts,
        mergeDocuments: {
          [PEOPLE_DOCUMENT]: mergePeopleText,
          [MOVES_DOCUMENT]: mergeMovesText,
          ...opts.mergeDocuments,
        },
      };
      results[mount.id] = await mount.log.sync(mountOpts);
      // A sync unions shard lines, which can bring back lines of a memory purged elsewhere. The
      // fold already hides them; this removes them and syncs again so the removal propagates.
      if (!opts.dryRun && (opts.pull ?? true)) {
        const moved = await reapplyMoves(mount.log);
        if ((await this.scrubPurged(mount)) || moved)
          results[mount.id] = await mount.log.sync(mountOpts);
      }
    }
    return results;
  }

  /** Re-purges lines of memories a purge marker names, keeping the marker. True if any removed. */
  private async scrubPurged(mount: Mount): Promise<boolean> {
    const markers = new Map<string, MemoryRecord[]>();
    const lines = new Set<string>();
    const all: MemoryRecord[] = [];
    for await (const r of mount.log.scan()) all.push(r);
    for (const r of all)
      if (r.op === "purge-marker") markers.set(r.memoryId, [...(markers.get(r.memoryId) ?? []), r]);
    for (const r of all)
      if (r.op !== "purge-marker" && markers.has(r.memoryId)) lines.add(r.memoryId);
    for (const id of lines) {
      await mount.log.purge(id);
      await mount.log.append(markers.get(id) ?? []);
    }
    return lines.size > 0;
  }

  /** True when a replicating distributed mount holds writes the remote has not seen; local only. */
  async hasUnpushed(): Promise<boolean> {
    for (const mount of this.mounts)
      if (mount.level === "distributed" && mount.log.unpushed && (await mount.log.unpushed()))
        return true;
    return false;
  }

  async status(): Promise<{
    mounts: Array<{
      id: string;
      level: Level;
      provider: string;
      location: string;
      shards: number;
      error?: string;
    }>;
  }> {
    const mounts = [];
    for (const m of this.mounts)
      mounts.push({
        id: m.id,
        level: m.level,
        provider: m.log.provider,
        location: m.location,
        shards: (await m.log.shards()).length,
      });
    // A remote's shards are the hosted store's own; -1 when it could not be asked.
    for (const r of this.remotes) {
      try {
        const s = await r.call<{ mounts: Array<{ shards: number }> }>("memory_status", {}, 5000);
        const shards = (s?.mounts ?? []).reduce((n, m) => n + m.shards, 0);
        mounts.push({ id: r.id, level: r.level, provider: r.provider, location: r.url, shards });
      } catch (err) {
        mounts.push({
          id: r.id,
          level: r.level,
          provider: r.provider,
          location: r.url,
          shards: -1,
          error: (err as Error).message,
        });
      }
    }
    return { mounts };
  }

  static logOf(mount: Mount): RecordLog {
    return mount.log;
  }
}
