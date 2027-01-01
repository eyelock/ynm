# ADR-019: Who may change which memory on a hosted store

Status: accepted (2026-12-12)
Satisfies: NFR-4, NFR-11

## Context

ADR-017 gives a hosted store identity: a signed-in person writes as `user:<person id>`, a shared
caller as `token:static` or `client:<id>`, and unnamed writes go to the writer's own
`user/<person id>`. It gates tools by scope: `memory:write` lets a caller call every tool that
appends. Nothing looks at whose memory it is. ADR-017 says `user/<person id>` is attributable and
filterable without being private, and leaves namespace-level rules to a later ADR.

So on a hosted store, any `memory:write` holder can:

- supersede, annotate (and so pin) or forget a memory in another person's `user/<id>`;
- remember into another person's `user/<id>` under their name;
- run `memory_consolidate`, whose passes forget and supersede across every namespace as the caller.

`supersede`, `annotate` and `forget` load the prior memory and append a record with the caller as
actor, and `remember` accepts any named namespace. Records are append-only, so the audit shows who
did it, but nothing stops it. ynm #169 (finding I-5 of the 2026-11-21 engineering audit) asks for a
first rule.

## Decision

1. **Where it applies.** Only where ynm knows who is asking: a request through the HTTP server
   (`ynm serve --http` and the function) whose view carries a caller, a person or a shared actor.
   It does not apply to:
   - a personal store (one owner, no other writer);
   - a git-notes or sqlite store opened locally, by the CLI or the stdio MCP server: the process is
     the operator. ynm cannot verify the identity of a git push, so a shared git-notes store, such
     as a Wheelhouse's, stays trust-based, and this ADR says so;
   - the server's own writes, such as a scheduled dream run, which have no caller.
2. **`user/<id>` is owner-only.** The namespace `user/<id>` belongs to the person `<id>`. Only that
   person may write into it or change a memory in it: remember into it, supersede, annotate (and
   pin), and forget. Anyone else is refused, and so is every shared actor (`token:static`,
   `client:<id>`).
3. **Every other namespace is open.** `common`, `project/x`, team namespaces and session namespaces
   accept every `memory:write` holder. A team fact can be corrected by any teammate.
4. **Refusal.** The refusal is HTTP 403 with the error code `forbidden_namespace`, naming the
   namespace and saying that only its owner may change it. It is audited as a refusal, as
   `insufficient_scope` is. A JSON-RPC batch is the exception: it is answered call by call, so a
   call that already wrote is not hidden behind the refusal. The refused call's own result carries
   `forbidden_namespace`, the HTTP status is not 403, and the audit event is not a refusal: its status and outcome are those of the response (200,
   `ok`), with the refused call recorded as a call with status `error`. Through the CLI's remote edit (`editRemote`), the hosted refusal reaches
   the user as that message.
5. **Reads are unchanged.** `user/<id>` stays readable by every `memory:read` holder, as ADR-017
   says. Privacy of reads is out of scope.
6. **Consolidation.** `memory_consolidate` on a caller's view acts only on memories that caller may
   change, and reports the rest as skipped rather than failing at the first one. The server's
   scheduled dream run is unaffected (point 1).
7. **No override over MCP.** There is no `memory:admin` scope. An operator fixes anything with the
   ynm CLI on the store itself, for example `ynm forget` or `ynm purge` run against the store:
   there is no caller there, so no check. There is nothing new to grant or leak.
8. **One check, in the service.** A single `canAlter(namespace)` on the `Ynm` view is called by
   `remember` (when it names a namespace), `supersede`, `annotate` and `forget`, so the MCP tools,
   the function and the CLI's remote edit all pass through it. There are no per-transport copies.
9. **By namespace, not by author.** The decision reads the namespace, not the author of the memory's
   create record, so memories written before identity existed, whose actor is the server's own, need
   no special case.

## Not decided here

- Configured per-namespace rules, such as ADR-017's "who may write `org/x/project/y`". Point 3 leaves
  every other namespace open until a later ADR sets them.
- Private reads of `user/<id>`.

## Alternatives considered

- **Author-only, except in `common`** (the literal fix in ynm #169). Rejected: it stops teammates
  correcting a shared fact outside `common`, and it strands memories written before identity existed,
  whose author is the server's own actor, so nobody on a hosted store could ever change them.
- **Per-namespace rules in `YNM_AUTH` now.** Rejected for now: a larger design with its own
  configuration surface, and nothing yet asks for it. If it is wanted, it gets its own issue and ADR.
- **A `memory:admin` scope as an override over MCP.** Rejected: it is a new grant to hand out and
  leak, when the ynm CLI on the store already serves operators.

## Consequences

- On a hosted store, a person's `user/<id>` can only be changed by that person. Other people's
  agents can still read it, and can no longer edit, retire, pin or write into it.
- A shared actor (a static token, a machine client with no person) can write to shared namespaces
  but not into any `user/<id>`.
- `memory_consolidate` by a caller leaves other people's memories alone and says which it skipped.
- An operator who must change someone's memory does so with the CLI on the store; the change is
  recorded as the operator's own actor.
- A shared git-notes store keeps the old trust model: anyone who can push can write any ref.
- `docs/how-to/operate-a-hosted-store.md` states the limit and the operator route.

## History

- 2026-12-12: accepted, with the namespace rule for other namespaces (open) and the operator route
  (the CLI, no MCP override) decided. The check was built under ynm #169: a hosted
  server refuses the change with 403 `forbidden_namespace` (a call inside a JSON-RPC batch gets the
  error in its own result instead, and the HTTP status is not 403), and a consolidate or dream run over HTTP
  leaves such memories alone and lists them as `skipped`.
