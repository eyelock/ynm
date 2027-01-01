import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Level, MemoryRecord } from "@ynm/model";
import { LEVELS, MEMORY_TYPES } from "@ynm/model";
import { withLock } from "../lock.js";
import {
  type AppendResult,
  assertLevel,
  BUCKET_PATTERN,
  groupByShard,
  type HealthReport,
  type ParseProblem,
  type PurgeResult,
  type RecordLog,
  type ShardFilter,
  type ShardInfo,
  type ShardKey,
  type StoreDocument,
  shardMatches,
} from "../log.js";
import { parseJsonl, serializeJsonl } from "../parse.js";
import {
  type RelocateResult,
  type Relocation,
  relocateByCopy,
  withoutRecords,
} from "../relocate.js";

const DOCUMENT_NAME = /^[a-z0-9-]+$/;

function assertDocumentName(name: string): void {
  if (!DOCUMENT_NAME.test(name)) throw new Error(`invalid document name: ${JSON.stringify(name)}`);
}

function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/**
 * JSONL files on disk: <dir>/<level>/<namespace...>/<type>/<yyyy-mm>.jsonl, atomic
 * temp-file-then-rename writes, one lock per shard. Offline use, non-git hosting, tests.
 */
export class FsLog implements RecordLog {
  readonly provider = "fs";

  constructor(
    readonly id: string,
    readonly level: Level,
    readonly dir: string
  ) {}

  private shardPath(key: ShardKey): string {
    return join(this.dir, key.level, ...key.namespace.split("/"), key.type, `${key.bucket}.jsonl`);
  }

  /** <dir>/documents/<name>.json: outside every level directory, so `walk()` never sees it. */
  private documentPath(name: string): string {
    assertDocumentName(name);
    return join(this.dir, "documents", `${name}.json`);
  }

  async append(records: readonly MemoryRecord[]): Promise<AppendResult> {
    assertLevel(this, records);
    const touched: AppendResult["shards"] = [];
    for (const group of groupByShard(records).values()) {
      const file = this.shardPath(group.key);
      mkdirSync(join(file, ".."), { recursive: true });
      const previous = existsSync(file) ? String(statSync(file).mtimeMs) : null;
      await withLock(`${file}.lock`, async () => {
        const existing = existsSync(file) ? readFileSync(file, "utf8") : "";
        const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
        writeFileSync(tmp, existing + serializeJsonl(group.records));
        renameSync(tmp, file);
      });
      touched.push({ key: group.key, revision: String(statSync(file).mtimeMs), previous });
    }
    return { appended: records.length, shards: touched };
  }

  private *walk(): Iterable<{ key: ShardKey; file: string }> {
    for (const level of LEVELS) {
      const levelDir = join(this.dir, level);
      if (!existsSync(levelDir)) continue;
      const stack: Array<{ dir: string; segments: string[] }> = [{ dir: levelDir, segments: [] }];
      while (stack.length) {
        const { dir, segments } = stack.pop() as { dir: string; segments: string[] };
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const name = entry.name;
          if ((MEMORY_TYPES as readonly string[]).includes(name) && segments.length > 0) {
            const typeDir = join(dir, name);
            for (const f of readdirSync(typeDir)) {
              const bucket = f.replace(/\.jsonl$/, "");
              if (!f.endsWith(".jsonl") || !BUCKET_PATTERN.test(bucket)) continue;
              yield {
                key: {
                  level,
                  namespace: segments.join("/"),
                  type: name as ShardKey["type"],
                  bucket,
                },
                file: join(typeDir, f),
              };
            }
          } else {
            stack.push({ dir: join(dir, name), segments: [...segments, name] });
          }
        }
      }
    }
  }

  async *scan(
    filter?: ShardFilter,
    onProblem?: (p: ParseProblem) => void
  ): AsyncIterable<MemoryRecord> {
    for (const { key, file } of this.walk()) {
      if (!shardMatches(key, filter)) continue;
      const { records, problems } = parseJsonl(readFileSync(file, "utf8"));
      for (const p of problems) onProblem?.({ shard: key, ...p });
      for (const r of records) yield r;
    }
  }

  async shards(filter?: ShardFilter): Promise<ShardInfo[]> {
    const out: ShardInfo[] = [];
    for (const { key, file } of this.walk()) {
      if (shardMatches(key, filter)) out.push({ ...key, revision: String(statSync(file).mtimeMs) });
    }
    return out;
  }

  async health(): Promise<HealthReport> {
    const problems: string[] = [];
    let shards = 0;
    for (const { key, file } of this.walk()) {
      shards += 1;
      const { problems: p } = parseJsonl(readFileSync(file, "utf8"));
      for (const x of p)
        problems.push(
          `${key.level}/${key.namespace}/${key.type}/${key.bucket}:${x.line} ${x.message}`
        );
    }
    return { ok: problems.length === 0, problems, details: { dir: this.dir, shards } };
  }

  async readDocument(name: string): Promise<StoreDocument | null> {
    const file = this.documentPath(name);
    if (!existsSync(file)) return null;
    const text = readFileSync(file, "utf8");
    return { text, version: hashText(text) };
  }

  /** Compare-and-swap under the file's lock; the version is the content hash. */
  async writeDocument(name: string, text: string, expected: string | null): Promise<string | null> {
    const file = this.documentPath(name);
    mkdirSync(join(file, ".."), { recursive: true });
    return withLock(`${file}.lock`, async () => {
      const current = existsSync(file) ? hashText(readFileSync(file, "utf8")) : null;
      if (current !== expected) return null;
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      writeFileSync(tmp, text);
      renameSync(tmp, file);
      return hashText(text);
    });
  }

  relocate(move: Relocation): Promise<RelocateResult> {
    return relocateByCopy(this, move, async (namespace, ids) => {
      const keys: ShardKey[] = [];
      for (const { key, file } of this.walk()) {
        if (!shardMatches(key, { namespace })) continue;
        await withLock(`${file}.lock`, async () => {
          const text = readFileSync(file, "utf8");
          const kept = withoutRecords(text, ids);
          if (kept === text) return;
          const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
          writeFileSync(tmp, kept);
          renameSync(tmp, file);
          keys.push(key);
        });
      }
      return keys;
    });
  }

  async purge(memoryId: string): Promise<PurgeResult> {
    let removed = 0;
    const shards: ShardKey[] = [];
    for (const { key, file } of this.walk()) {
      const { records } = parseJsonl(readFileSync(file, "utf8"));
      const kept = records.filter((r) => r.memoryId !== memoryId);
      if (kept.length === records.length) continue;
      await withLock(`${file}.lock`, async () => {
        const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
        writeFileSync(tmp, serializeJsonl(kept));
        renameSync(tmp, file);
      });
      removed += records.length - kept.length;
      shards.push(key);
    }
    return { removed, shards };
  }
}
