import { personIdFor, sessionNamespace, ulid } from "@ynm/model";
import { MemoryLog } from "@ynm/store";
import { DEFAULT_REDACTION } from "./config.js";
import { IndexManager } from "./indexing.js";
import { Lifecycle } from "./lifecycle.js";
import { toolSpec } from "./tools.js";
import { clientActor, STATIC_TOKEN_ACTOR, Ynm } from "./ynm.js";

const auth0 = { issuer: "https://tenant.us.auth0.com/", subject: "auth0|6ac0" };
const okta = { issuer: "https://login.example.com/", subject: "00u1abc" };

/** A hosted store: one distributed mount, no personal one. */
function hosted(log = new MemoryLog("org", "distributed")): Ynm {
  return new Ynm({
    mounts: [{ id: "org", level: "distributed", location: "mem", log }],
    actor: "user:ynm-eyelock",
    userId: "ynm-eyelock",
    redaction: DEFAULT_REDACTION,
    index: new IndexManager("memory", { fileFor: () => ":memory:" }),
  });
}

function run(y: Ynm, name: string, input: Record<string, unknown>) {
  const s = toolSpec(name);
  if (!s) throw new Error(`missing ${name}`);
  return s.run(y, s.input.parse(input));
}

describe("people on a hosted store (ADR-017)", () => {
  it("a signed-in person's writes are theirs, in their own namespace unless they name one", async () => {
    const base = hosted();
    const person = await base.personFor(auth0);
    const me = base.as({ person, client: "claude-code", login: auth0 });
    const own = await me.remember({
      type: "semantic",
      level: "distributed",
      content: "Deploys are on Thursdays",
    });
    const shared = await me.remember({
      type: "semantic",
      level: "distributed",
      content: "Releases are cut from develop",
      namespace: "common",
    });
    const mine = await base.find(own.memoryId);
    expect(mine?.namespace).toBe(`user/${person}`);
    expect(mine?.current.provenance).toMatchObject({
      actor: `user:${person}`,
      client: "claude-code",
    });
    expect((await base.find(shared.memoryId))?.namespace).toBe("common");
    await me.supersede({ memoryId: own.memoryId, content: "Deploys are on Fridays" });
    expect((await base.find(own.memoryId))?.current.provenance.actor).toBe(`user:${person}`);
    // The view changes nothing for anyone else.
    expect(base.caller).toBeUndefined();
    const server = await base.remember({
      type: "semantic",
      level: "distributed",
      content: "Backups run nightly",
    });
    const record = await base.find(server.memoryId);
    expect(record?.namespace).toBe("common");
    expect(record?.current.provenance.actor).toBe("user:ynm-eyelock");
    expect(record?.current.provenance.client).toBeUndefined();
  });

  it("a personal store files unnamed writes under the user, as before", async () => {
    const y = new Ynm({
      mounts: [
        { id: "p", level: "personal", location: "mem", log: new MemoryLog("p", "personal") },
      ],
      actor: "user:david",
      userId: "david",
      redaction: DEFAULT_REDACTION,
    });
    const a = await y.remember({ type: "semantic", content: "Tabs over spaces" });
    const b = await y.remember({ type: "semantic", content: "Dark mode", namespace: "common" });
    expect((await y.find(a.memoryId))?.namespace).toBe("user/david");
    expect((await y.find(b.memoryId))?.namespace).toBe("user/david");
  });

  it("nicknames are set and cleared in the shared document and shown as the author", async () => {
    const log = new MemoryLog("org", "distributed");
    const base = hosted(log);
    const person = personIdFor(auth0);
    const me = base.as({ person, login: auth0 });
    const w = await me.remember({
      type: "semantic",
      level: "distributed",
      content: "Use pnpm, not npm",
    });
    expect(await base.authorOf(`user:${person}`)).toBe(person);
    await base.setNickname(person, "David");
    // Another process sees it through the store, not the cache.
    expect((await hosted(log).people()).people[person]?.nickname).toBe("David");
    expect(await base.authorOf(`user:${person}`)).toBe("David");
    expect(await base.authorOf("user:ynm-eyelock")).toBeUndefined();
    const hits = await base.recall({ text: "pnpm", everywhere: true });
    expect(hits.find((h) => h.memoryId === w.memoryId)?.author).toBe("David");
    await base.setNickname(person, undefined);
    expect((await base.people(true)).people[person]?.nickname).toBeUndefined();
    await expect(base.setNickname("david", "x")).rejects.toThrow(/person id/);
  });

  it("linking a second login keeps one person across identity providers", async () => {
    const log = new MemoryLog("org", "distributed");
    const base = hosted(log);
    const person = await base.personFor(auth0);
    expect(await base.personFor(okta)).not.toBe(person);
    await base.linkLogin(okta, person);
    expect(await base.personFor(okta)).toBe(person);
    // Linking it elsewhere moves it.
    const other = personIdFor({ issuer: "x", subject: "y" });
    await base.linkLogin(okta, other);
    const doc = await base.people(true);
    expect(doc.people[person]?.logins).toEqual([]);
    expect(await hosted(log).personFor(okta)).toBe(other);
  });

  it("a store with no document-keeping mount keeps no people", async () => {
    const log = new MemoryLog("org", "distributed");
    const bare = Object.assign(Object.create(log), {
      readDocument: undefined,
      writeDocument: undefined,
    });
    const y = hosted(bare);
    expect((await y.people()).people).toEqual({});
    await expect(y.setNickname(personIdFor(auth0), "David")).rejects.toThrow(/keeps no people/);
  });

  it("memory_people acts on the caller only", async () => {
    const base = hosted();
    const person = await base.personFor(auth0);
    const me = base.as({ person, client: "claude-code", login: auth0 });
    expect((await run(me, "memory_people", { action: "whoami" })).data).toEqual({
      person,
      nickname: null,
      client: "claude-code",
      login: auth0,
    });
    expect(
      (await run(me, "memory_people", { action: "nickname", nickname: "David" })).data
    ).toEqual({
      person,
      nickname: "David",
    });
    await expect(run(me, "memory_people", { action: "nickname" })).rejects.toThrow(
      /needs a nickname/
    );
    expect((await run(me, "memory_people", { action: "clear" })).data).toEqual({
      person,
      nickname: null,
    });
    await expect(run(base, "memory_people", { action: "whoami" })).rejects.toThrow(
      /signed-in caller/
    );
  });

  it("a static token's writes are token:static, in common, with no person to act on", async () => {
    const base = hosted();
    const shared = base.asShared(STATIC_TOKEN_ACTOR);
    const w = await shared.remember({
      type: "semantic",
      level: "distributed",
      content: "Workers share one token",
    });
    const memory = await base.find(w.memoryId);
    expect(STATIC_TOKEN_ACTOR).toBe("token:static");
    expect(memory?.current.provenance.actor).toBe("token:static");
    expect(memory?.current.provenance.client).toBeUndefined();
    expect(memory?.namespace).toBe("common");
    await shared.annotate({ memoryId: w.memoryId, tags: ["ci"] });
    expect((await base.find(w.memoryId))?.current.provenance.actor).toBe("token:static");
    // Not a person: no author to show, and memory_people says why.
    expect(await base.authorOf("token:static")).toBeUndefined();
    await expect(run(shared, "memory_people", { action: "whoami" })).rejects.toThrow(
      /static token.*token:static/
    );
    // The view changes nothing for the server's own writes.
    expect(base.sharedActor).toBeUndefined();
    const own = await base.remember({ type: "semantic", level: "distributed", content: "Nightly" });
    expect((await base.find(own.memoryId))?.current.provenance.actor).toBe("user:ynm-eyelock");
  });

  it("a token's client, when it names no subject, writes as client:<id>, in common, with no person to act on", async () => {
    const base = hosted();
    expect(clientActor("ci-runner")).toBe("client:ci-runner");
    const shared = base.asShared(clientActor("ci-runner"));
    const w = await shared.remember({
      type: "semantic",
      level: "distributed",
      content: "Built by the runner",
    });
    const memory = await base.find(w.memoryId);
    expect(memory?.current.provenance.actor).toBe("client:ci-runner");
    expect(memory?.current.provenance.client).toBeUndefined();
    expect(memory?.namespace).toBe("common");
    expect(await base.authorOf("client:ci-runner")).toBeUndefined();
    await expect(run(shared, "memory_people", { action: "whoami" })).rejects.toThrow(
      /no subject to identify a person.*client:ci-runner/
    );
  });
});

describe("who may change a user/<id> memory (ADR-019)", () => {
  it("canAlter refuses another person or a shared actor in user/<id> only; no caller is the operator", async () => {
    const base = hosted();
    const a = await base.personFor(auth0);
    const b = await base.personFor(okta);
    const alice = base.as({ person: a, login: auth0 });
    const bob = base.as({ person: b, login: okta });
    expect(alice.canAlter(`user/${a}`)).toBe(true);
    expect(bob.canAlter(`user/${a}`)).toBe(false);
    expect(base.asShared(STATIC_TOKEN_ACTOR).canAlter(`user/${a}`)).toBe(false);
    expect(base.asShared(clientActor("ci-runner")).canAlter(`user/${a}`)).toBe(false);
    for (const ns of ["common", "project/x", "team/core", "session/abc"]) {
      expect(bob.canAlter(ns)).toBe(true);
      expect(base.asShared(STATIC_TOKEN_ACTOR).canAlter(ns)).toBe(true);
    }
    // A stdio or locally opened store has no caller and is never refused.
    expect(base.canAlter(`user/${a}`)).toBe(true);
  });

  it("refuses every kind of change by another person, and the operator's CLI still works", async () => {
    const base = hosted();
    const a = await base.personFor(auth0);
    const b = await base.personFor(okta);
    const alice = base.as({ person: a, login: auth0 });
    const bob = base.as({ person: b, login: okta });
    const mine = await alice.remember({ type: "semantic", level: "distributed", content: "Mine" });
    const refused = /forbidden_namespace.*user\//;
    await expect(bob.supersede({ memoryId: mine.memoryId, content: "x" })).rejects.toThrow(refused);
    await expect(bob.annotate({ memoryId: mine.memoryId, tags: ["x"] })).rejects.toThrow(refused);
    await expect(bob.pin(mine.memoryId)).rejects.toThrow(refused);
    await expect(bob.forget({ memoryId: mine.memoryId })).rejects.toThrow(refused);
    await expect(
      bob.remember({
        type: "semantic",
        level: "distributed",
        content: "y",
        namespace: `user/${a}`,
      })
    ).rejects.toThrow(refused);
    await expect(
      base.asShared(STATIC_TOKEN_ACTOR).forget({ memoryId: mine.memoryId })
    ).rejects.toMatchObject({ code: "forbidden_namespace", namespace: `user/${a}` });
    await alice.pin(mine.memoryId);
    // No caller: the operator, as `ynm forget` run on the store itself.
    await base.forget({ memoryId: mine.memoryId });
    expect((await base.find(mine.memoryId))?.tombstoned).toBe(true);
  });

  it("consolidate by a caller skips memories they may not change and reports them", async () => {
    const log = new MemoryLog("org", "distributed");
    const base = hosted(log);
    const a = await base.personFor(auth0);
    const b = await base.personFor(okta);
    const alice = base.as({ person: a, login: auth0 });
    const bob = base.as({ person: b, login: okta });
    const mk = (who: Ynm) =>
      who.remember({
        type: "working",
        level: "distributed",
        content: "scratch",
        namespace: sessionNamespace(ulid()),
        ttl: "PT1S",
      });
    const bobs = await mk(bob);
    const shared = await mk(alice);
    // Working memory is filed under session/, so plant one in alice's namespace, as a record
    // written before the rule existed would be.
    const [seed] = (await base.records({ includeTombstoned: true })).filter(
      (r) => r.memoryId === shared.memoryId
    );
    if (!seed) throw new Error("no seed record");
    const planted = ulid();
    await log.append([{ ...seed, memoryId: planted, recordId: ulid(), namespace: `user/${a}` }]);
    const later = () => new Date(Date.now() + 3_600_000);

    const report = await new Lifecycle(bob, later).consolidate({ passes: ["expire"] });
    expect(report.skipped).toEqual([planted]);
    expect(report.passes.expire?.changed.sort()).toEqual([bobs.memoryId, shared.memoryId].sort());
    expect((await base.find(planted))?.tombstoned).toBeFalsy();

    // With no caller (the operator, a dream run) nothing is skipped or reported.
    const operator = await new Lifecycle(base, later).consolidate({
      passes: ["expire"],
      dryRun: true,
    });
    expect(operator.skipped).toBeUndefined();
    expect(operator.passes.expire?.candidates).toBe(1);
  });
});
