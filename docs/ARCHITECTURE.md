# Architecture

This document explains how Sentinel WA is put together, why the boundaries are
where they are, and what still needs work. It is written for maintainers, not
end users.

## Goals

1. **Single-operator security.** The owner controls commands, AI use, scheduled
   sends, and file writes.
2. **Crash-tolerant personal deployment.** Termux phones sleep, networks drop,
   and processes get killed. Nothing should require a database server.
3. **Zero mandatory cloud dependencies.** WhatsApp transport, scheduler, vault,
   and control plane are local. Only the optional AI gateway leaves the machine.
4. **Readable code.** Small CommonJS modules, no build step, no framework.

## Runtime topology

```text
                    ┌──────────────────────────────┐
                    │          index.js            │
                    │ lifecycle, wiring, shutdown  │
                    └───────┬──────────┬───────────┘
                            │          │
              ┌─────────────▼──┐   ┌───▼─────────────┐
              │ core/connection│   │ core/control    │
              │ Baileys socket │   │ Unix socket IPC │
              └───────┬────────┘   └─────────────────┘
                      │ messages.upsert / connection.update
              ┌───────▼──────────────────────────────┐
              │ whatsapp_events/messageHandler        │
              │ unwrap, resolve identity, route       │
              └───┬───────────────┬───────────────────┘
                  │               │
       ┌──────────▼──────┐   ┌────▼──────────────────┐
       │ features/        │   │ ai_engine/            │
       │ command registry │   │ chat + tools + vision │
       └──────────┬───────┘   └────┬──────────────────┘
                  │                │
       ┌──────────▼────────────────▼──────────────────┐
       │ scheduler · vault · gateway · file explorer  │
       └──────────────────────────────────────────────┘
```

There is one process. The CLI, WhatsApp handler, scheduler, and control socket
all mutate the same in-memory state. That is deliberate: it keeps the personal
deployment simple and makes cross-interface task visibility trivial.

## Module responsibilities

| Module                              | Responsibility                                               | Must not own            |
| ----------------------------------- | ------------------------------------------------------------ | ----------------------- |
| `index.js`                          | Boot order, process lock, signal handling, dependency wiring | Business logic          |
| `config.js`                         | Environment parsing, absolute path resolution, defaults      | Runtime state           |
| `core/connection.js`                | Baileys lifecycle, pairing, dedupe, reconnect backoff        | Message semantics       |
| `whatsapp_events/messageHandler.js` | Inbound normalization, identity, access checks, routing      | Command implementations |
| `whatsapp_events/vaultLogger.js`    | Persist messages and media                                   | Read/query APIs         |
| `utils/featureManager.js`           | Feature/plugin registry, authorization, hot reload           | Individual commands     |
| `features/*`                        | User-facing commands                                         | Transport details       |
| `ai_engine/aiClient.js`             | HTTP gateway, health, optional spawn                         | Prompt policy           |
| `ai_engine/aiManager.js`            | Persona prompt, memory, leak guard                           | Tool parsing            |
| `ai_engine/aiMemory.js`             | Bounded per-chat transcript                                  | Prompt formatting       |
| `ai_engine/chatTranscript.js`       | Records labelled chat messages for AI context                | Speaker identity        |
| `ai_engine/speakerIdentity.js`      | Trusted owner/contact/guest labels                           | AI access policy        |
| `ai_engine/assistantManager.js`     | Multi-step tool conversation                                 | Tool execution          |
| `ai_engine/toolExecutor.js`         | Tool registry, parser, approval gate, filesystem sandbox     | Chat routing            |
| `features/scheduler.js`             | Task persistence and timers                                  | Delivery                |
| `core/control.js`                   | Same-user status/tasks/stop IPC                              | Scheduling policy       |

The dependency direction is downward: `index` → handlers → engines → utils.
Features never import `connection.js`; they receive a live `sock` through the
command context. This keeps commands testable and prevents stale socket
references after a reconnect.

## Message flows

### Commands

1. `connection.js` receives `messages.upsert`, caches the message, deduplicates
   by key ID, and filters old `append` events.
2. `messageHandler.js` unwraps ephemeral/view-once wrappers, resolves the sender
   from PN/LID identities, and computes `isOwner`.
3. A prefixed message is emitted as `command:execute` on the shared event bus.
4. `featureManager` resolves aliases, applies `isWA` / `isCLI` / `ownerOnly` /
   `needsSock` policy, then calls `execute(args, context)`.
5. Replies go through `sendReply`, which tries the PN target first, falls back
   to the original LID target, strips ANSI, and retries without a quote.

### AI with tools

1. Trigger prefixes (`,,,` by default) or `,ai` route into
   `assistantManager.generateAssistantResponse`.
2. The manager derives an owner/guest role and a stable speaker label from
   trusted WhatsApp or CLI metadata. Guests are chat-only; the tool catalogue is
   only injected for the owner.
3. Recent text messages in each chat (owner, contact, and group guests) are
   recorded in a shared per-chat transcript. User entries carry trusted labels
   such as `[Owner]`, `[Contact]`, or `[Guest 1]`; assistant replies record their
   target. This lets a DM behave like a three-party conversation. AI-trigger
   messages are recorded once, and bot-sent replies are skipped.
4. The model answers in a custom `<TOOL_CALL>` format. Parse failures trigger
   one correction turn.
5. Read-only tools run immediately and their results are fed back for up to five
   steps. Mutating tools (send, schedule, write file) are parked in an in-memory
   approval map bound to the requesting sender.
6. The owner replies `yes`/`no`; `handleApprovalResponse` executes or drops the
   pending call. Approvals expire after five minutes.
7. `toolExecutor` validates project paths, rejects symlink escapes, writes to a
   temp file, runs `node --check` / `JSON.parse`, keeps the last three backups,
   then atomically renames.

### AI memory

The transcript is keyed by chat JID, kept in RAM, and capped by
`AI_MAX_HISTORY`. It contains recent text messages in the chat, including from
participants who cannot trigger the AI, plus assistant replies. It is not written
to the vault. On the next AI request the transcript is sent to the configured
gateway, so the gateway sees recent chat context rather than only the triggering
prompt. Because the transcript is shared per chat, the assistant can reference
earlier messages from any participant when replying to another. Speaker labels
are model context, not an authorization boundary.

### Scheduler

Tasks live in `scheduler_tasks.json`, guarded by a single writer and atomic
replacement. A 30-second interval compares `time` to `Date.now()`. Failures are
retried after 30 seconds up to five times. Repeating tasks choose a random
message from a list and reschedule between a min/max delay. Completed tasks are
pruned to `SCHEDULER_MAX_COMPLETED_TASKS`.

### Vault

Messages are appended to per-chat JSON arrays with an atomic temp+rename write.
The file is rewritten on each append, so persistence is O(n) per message and
O(n²) over a chat's lifetime. The cap (`VAULT_MAX_MESSAGES`, default 10,000)
bounds the damage. Media is downloaded once per message ID and stored by type.

## Trust boundaries

| Boundary                        | Control                                                           |
| ------------------------------- | ----------------------------------------------------------------- |
| WhatsApp sender → command layer | `OWNER_NUMBERS`, linked-device flag, `ownerOnly` per command      |
| WhatsApp sender → AI            | owner-only default, optional allowlist; non-owners are chat-only  |
| AI → tools                      | owner-only tool catalogue, approval gate, sender-bound approvals  |
| AI → filesystem                 | editable directory allowlist, extension allowlist, realpath check |
| Local OS user → control socket  | filesystem permissions `0600`, same-user only                     |
| Bot → AI gateway                | bearer token from env, configurable endpoint                      |

The highest-risk assets are the Baileys session directory and the AI gateway
key. Both are excluded from git. Treat them as credentials.

## What was hardened

The current design reflects a full review and cleanup. Notable fixes:

- All state paths are absolute or rooted at `config.js`; changing the working
  directory no longer moves the session or vault.
- The mass sender uses exact owner matching instead of substring matching, and
  enforces `SEND_MAX_COUNT` plus a minimum delay.
- ANSI colour codes are stripped from WhatsApp replies while the CLI keeps them.
- Deleted messages are stored as structured tombstones instead of appending raw
  text to a JSON array.
- The tool parser handles apostrophes inside JSON arguments and no longer
  deletes ordinary HTML tags such as `<b>`.
- Project file tools reject realpath escapes (symlinks), cap file size, validate
  syntax, and prune backups.
- LID-to-PN resolution is centralized, cached, and shared by the reply path and
  vault logger.
- AI chat memory is bounded by an LRU-style chat cap and a per-chat message cap.
  User entries carry trusted speaker labels, and recent messages from the chat are
  included so one chat can model multiple speakers. Bot replies are excluded.
- AI tool access is owner-only. Guest sessions receive no tool catalogue, and
  mutating approvals are bound to the requesting sender.
- Gateway readiness is configurable, `autoStart=false` fails fast, and duplicate
  process-exit hooks were removed.
- Reconnects use exponential backoff with a configurable maximum.
- Non-TTY deployments can pair through `PAIRING_NUMBER`; the CLI refuses to
  start readline on a non-TTY stdin.
- The scheduler stops cleanly, prunes completed tasks, and no longer keeps an
  unmanaged boot timer.
- Plugins load after features with explicit override warnings and hot reload.

## Trade-offs and roadmap

These are known, intentional compromises. None are release blockers for a
personal deployment, but they are the right next investments.

| Priority | Area             | Issue                                                                                                                    | Recommended direction                                                                                               |
| -------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| High     | Tool protocol    | Custom XML parsing (~800 lines) is brittle and duplicates OpenAI-native tool calling                                     | Adopt native `tools` / `tool_calls` when the gateway supports it; keep XML as a compatibility adapter               |
| High     | Vault storage    | JSON read-modify-write per message is O(n²) and blocks the event loop on large chats                                     | Append-only NDJSON per chat, or SQLite with WAL; keep a JSON export command                                         |
| High     | Secrets exposure | Read-only tools can read `.js`/`.json`/`.md` files; a malicious prompt could ask the model to read a config with secrets | Add a secret-scanning deny list, redact env-like values, and require approval for reads outside `docs/` and `test/` |
| Medium   | AI memory        | Conversation history is RAM-only and disappears on restart                                                               | Persist per-chat summaries or a bounded transcript in the vault                                                     |
| Medium   | Architecture     | Global event bus and mutable module state complicate tests                                                               | Inject a command bus/context object; add a fake `sock` harness                                                      |
| Medium   | Observability    | Human-readable console logs only                                                                                         | Structured `pino` logs with request IDs; optional health metrics                                                    |
| Medium   | Scheduler        | Polling plus full-file rewrite; no timezone-aware recurrence                                                             | Move to a min-heap timer and per-task records; add RRULE support                                                    |
| Medium   | Access control   | Any message from the linked device is treated as owner                                                                   | Require an explicit owner command for destructive actions even from `fromMe`                                        |
| Low      | Validation       | No TypeScript or runtime schemas                                                                                         | Add Zod/JSDoc schemas at config and tool boundaries                                                                 |
| Low      | Packaging        | CommonJS, no build step                                                                                                  | Keep CommonJS for Termux simplicity; revisit only if ESM tooling becomes necessary                                  |
| Low      | Baileys          | Pinned to the 6.x line                                                                                                   | Track 7.x, test pairing/reconnect, and migrate when stable                                                          |

## Testing strategy

- Unit tests cover environment parsing, phone/JID normalization, AI prefixes,
  tool parsing/stripping, and scheduler invariants.
- `scripts/check-syntax.js` guards every JavaScript file, including local
  plugins, before CI.
- Integration tests against a fake Baileys socket are the missing layer. The
  next step is to extract a transport interface so `messageHandler` can be
  driven by fixtures.

## Operational notes

- One process per vault. `utils/lockFile.js` prevents a second instance from
  sharing scheduler state; stale locks are reclaimed by PID liveness.
- `SIGINT`/`SIGTERM` stop the scheduler, gateway child, and control server, then
  release the lock. `uncaughtException` and `unhandledRejection` follow the same
  path with a non-zero exit code.
- The AI gateway child is detached and unref'd, so the bot can exit without
  waiting for it. On shutdown the process group is terminated.
- Logs are intentionally quiet by default (`BAILEYS_LOG_LEVEL=silent`,
  `AI_QUIET_LOGS=true`) to keep Termux scrollback usable.
