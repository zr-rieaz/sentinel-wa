# Sentinel WA

[![CI](https://github.com/zr-rieaz/sentinel-wa/actions/workflows/ci.yml/badge.svg)](https://github.com/zr-rieaz/sentinel-wa/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](package.json)

A self-hosted, owner-controlled WhatsApp assistant built on
[Baileys](https://github.com/WhiskeySockets/Baileys). It combines a local chat
vault, scheduled messages, file exploration, and an optional OpenAI-compatible
AI engine with explicit tool approvals. It runs on **Termux (Android)** and
**Linux**, stays out of your way, and never sends your data to a third party
unless you configure an AI gateway yourself.

> **Personal project, not a public bot framework.** Every command and AI action
> is owner-gated by default. Keep it that way unless you understand the risks.

> **Disclaimer:** This is an unofficial WhatsApp automation project. It is not
> affiliated with, endorsed by, or supported by WhatsApp, Meta, or Baileys. Use
> it only with an account you own and can afford to lose. Automated use may
> violate WhatsApp's Terms of Service and can lead to account restrictions.

## Highlights

- **Owner-first access control.** Commands and AI access are restricted to
  configured owner numbers. Public AI access is opt-in.
- **Two interfaces, one state.** Use the same commands from the WhatsApp chat or
  the interactive CLI. Scheduled tasks are shared between both.
- **Local vault.** Incoming messages and media are stored under `vault/` as
  plain files you own. No external database.
- **Scheduled and repeating messages.** One-off reminders or randomized
  recurring messages with count limits.
- **AI with guardrails.** Optional OpenAI-compatible gateway, per-chat memory,
  persona modes, prompt-leak protection, and approval prompts before any
  write/send action.
- **Hot-loadable local plugins.** Add private commands in `plugins/` without
  publishing them. The directory is git-ignored.
- **Safe defaults.** Mass sending is capped, delays have a floor, sessions are
  stored locally, and the control socket is user-only.
- **Termux-friendly.** Absolute paths, no native build step, and graceful
  behaviour without a TTY.

## Requirements

| Requirement         | Notes                               |
| ------------------- | ----------------------------------- |
| Node.js 20 or newer | Node 22 LTS is recommended.         |
| git                 | Required to clone the repository.   |
| A WhatsApp account  | Use a dedicated number if possible. |

On Termux:

```bash
pkg update
pkg install nodejs git
termux-setup-storage
```

`termux-setup-storage` is only needed for `/sdcard` paths and the `vmv` export;
the vault and session stay inside the project by default.

On Debian/Ubuntu and similar distributions, install Node with
[nvm](https://github.com/nvm-sh/nvm) or your distribution packages, and make
sure `git` is available.

## Quick start

```bash
git clone https://github.com/zr-rieaz/sentinel-wa.git
cd sentinel-wa
cp .env.example .env
npm ci
npm run doctor
npm start
```

`npm ci` installs the exact locked dependency tree. If you do not have a
lockfile yet, use `npm install`.

### Pair your WhatsApp account

Pick one of these options:

1. **Non-interactive (recommended for servers and Termux):** set
   `PAIRING_NUMBER=8801XXXXXXXXX` in `.env` before starting.
2. **Interactive:** run `npm start` in a real terminal and enter the number when
   prompted.

Then open **WhatsApp → Settings → Linked devices → Link a device → Link with
phone number** and enter the code printed by the bot. The session is saved under
`vault/account_auth/baileys_session/`. Keep the bot running while you enter the
code; restarting an unpaired session can invalidate it.

> The bot resolves the current WhatsApp Web version at startup. If WhatsApp
> answers with a `405`, it refreshes that version and reconnects instead of
> retrying the stale one.
>
> Reconnects reuse the same pairing code for `PAIRING_CODE_REUSE_MS` (15 minutes
> by default), so a dropped socket does not invalidate the code you are about to
> enter. If an unpaired session is rejected or the session is corrupt, the bot
> clears it and makes one fresh pairing attempt. If that also fails, it exits
> with a message; restart it to try again.

### Verify the installation

```bash
npm run doctor   # Node, git, .env, owner numbers, paths, pairing, gateway health
npm run check    # syntax check for every JavaScript file
npm test         # unit tests
```

## Configuration

All configuration lives in `.env`. Start from [`.env.example`](.env.example).
The most important variables:

| Variable                    | Default                     | Purpose                                                                      |
| --------------------------- | --------------------------- | ---------------------------------------------------------------------------- |
| `OWNER_NUMBERS`             | empty                       | Comma-separated owner numbers, digits only. Commands fail closed when empty. |
| `PAIRING_NUMBER`            | empty                       | Phone number used for non-interactive pairing.                               |
| `PAIRING_CODE_REUSE_MS`     | `900000`                    | How long a pairing code stays usable across reconnects.                      |
| `COMMAND_PREFIX`            | `,`                         | Prefix for commands.                                                         |
| `AI_PREFIX` / `AI_PREFIXES` | `,,,`                       | Prefixes that trigger the AI in chat. `AI_PREFIXES` accepts a list.          |
| `AI_BASE_URL`               | `http://127.0.0.1:3001/v1`  | OpenAI-compatible endpoint.                                                  |
| `AI_API_KEY`                | empty                       | Bearer token for the gateway.                                                |
| `AI_AUTOSTART`              | `false`                     | Spawn the gateway process automatically.                                     |
| `AI_ALLOW_PUBLIC`           | `false`                     | Open AI chat to everyone. Overrides the allowlist. Leave `false`.            |
| `AI_ALLOWED_NUMBERS`        | owner numbers               | Extra numbers allowed to chat with the AI. Tools stay owner-only.            |
| `LOCAL_VAULT_DIR`           | `./vault`                   | Vault root (relative to the project).                                        |
| `VAULT_DIR`                 | `~/Download/Sentinel_vault` | Export target for `,vmv`.                                                    |
| `SEND_MAX_COUNT`            | `50`                        | Hard cap for the mass sender.                                                |
| `SEND_MIN_DELAY_MS`         | `100`                       | Minimum delay between mass-sent messages.                                    |
| `PLUGINS_ENABLED`           | `true`                      | Load local plugins from `plugins/`.                                          |
| `PLUGINS_DIR`               | `./plugins`                 | Plugin directory.                                                            |

Paths are resolved relative to the project root. `~` is expanded. On Termux,
`/sdcard/Download` is detected automatically as the export location.

### AI gateway

The AI engine speaks the OpenAI Chat Completions API. Any compatible gateway
works; the default setup targets
[FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi). Two common modes:

**Gateway runs as a separate service (recommended):**

```dotenv
AI_BASE_URL=http://127.0.0.1:3001/v1
AI_API_KEY=your-gateway-key
AI_AUTOSTART=false
```

**Bot spawns the gateway:**

```dotenv
AI_AUTOSTART=true
AI_GATEWAY_COMMAND=["npx","freellmapi","start"]
AI_GATEWAY_READY_TIMEOUT_MS=60000
```

`AI_API_KEY` is the preferred setting. If it is empty, the bot also accepts
`FREELLMAPI_API_KEY` from the environment for compatibility with the gateway's
own tooling.

AI is optional. Without a reachable gateway, non-AI features keep working and AI
requests return a clear offline message. Check status with `,proxy`.

### AI access model

By default the assistant answers only the owner:

- CLI input is always allowed.
- Messages from a linked device (`fromMe`) are allowed.
- `OWNER_NUMBERS` are allowed.
- `AI_ALLOWED_NUMBERS` adds specific extra numbers. They can chat with the AI,
  but they cannot use tools.
- `AI_ALLOW_PUBLIC=true` opens AI chat to everyone and overrides
  `AI_ALLOWED_NUMBERS`. It is not recommended.

Non-owner access is chat-only. The assistant receives a trusted
`owner`/`guest` role block derived from WhatsApp metadata, but that block only
shapes its behaviour; tool authorization is always enforced in code. Tool calls,
approvals, and project file access remain owner-only.

Vision requests follow the same gate. Do not enable public access on a personal
number: even with tools disabled, public chat uses your AI credits.

### Chat memory and speaker labels

Each chat keeps one in-memory transcript. Recent text messages in the chat are
recorded with code-generated labels such as `[Owner]`, `[Contact]`, `[Guest 1]`,
and the assistant's replies record their target. In a DM this makes the
conversation behave like a three-person chat: owner, contact, and assistant. In a
group the same transcript is shared, with separate labels for the owner and each
other participant. Bot-sent messages are excluded from the transcript.

The assistant still replies only when triggered; it does not answer every
message. A contact must be allowed by the AI access rules to trigger a reply, but
recent messages in the chat are available as context when the owner (or an
allowed contact) triggers the AI. Labels are context for the model, not
authorization. Tool permissions remain enforced in code.

The transcript is RAM-only, disappears on restart, and is capped by
`AI_MAX_HISTORY` (default 20 entries per chat). Guest labels reset on restart.
When AI is triggered, the recent transcript for that chat - including messages
from other participants - is sent to the configured AI gateway. Do not use AI in
chats whose recent content should not leave the machine. Because the transcript
is shared, the assistant can reference earlier messages from any participant when
replying to someone else; it is not a per-sender private memory. The local vault
is separate from AI memory.

## Commands

Default prefix is `,`. Commands marked **owner** are restricted to
`OWNER_NUMBERS`, linked-device messages, or the CLI. `,help` is generated from
the live command registry, so it always matches what is loaded.

| Command                                              | Aliases                                       | Purpose                                                                       |
| ---------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------- |
| `,ai <prompt>`                                       | `,ask`                                        | Ask the AI. In chat, `,,,<prompt>` is the quick form.                         |
| `,help`                                              | `,h`, `,commands`                             | List loaded commands.                                                         |
| `,proxy`                                             | `,aimodels`, `,gateway`                       | AI gateway health, auth source, model list.                                   |
| `,mode [name]`                                       | `,setmode`                                    | Show or change the AI persona.                                                |
| `,scheduler ...`                                     | `,schedule`, `,tasks`, `,task`, `,canceltask` | Add, list, update, or cancel tasks.                                           |
| `,send <to> \| <count> \| <text-or-file> \| <delay>` | `,msg`                                        | Mass sender with hard caps. Owner only.                                       |
| `,block <number>`                                    | `,ban`                                        | Block a WhatsApp number.                                                      |
| `,unblock <number>`                                  | `,unban`                                      | Unblock a WhatsApp number.                                                    |
| `,vault`                                             | `,chats`, `,history`                          | List stored chat files.                                                       |
| `,ls`, `,cd`, `,pwd`, `,mkdir`, `,rm`, `,cat`        | `,fileexplore`                                | Explore and manage files. Owner only.                                         |
| `,vmv`                                               |                                               | Merge chats/media into an export directory and remove the copied local files. |
| `,stop`                                              | `,abort`, `,cancel`                           | Abort running loops and mass sends.                                           |

Scheduler examples:

```text
,schedule add 2026-12-24T20:00:00 sendMessage 8801XXXXXXXXX "Dinner at 8"
,schedule repeat 8801XXXXXXXXX 65 80 0 😀|😎|✨
,schedule update task_123 min=30 max=50 count=0
,schedule cancel task_123
```

## Local plugins

`plugins/` is git-ignored except for its README. Drop a CommonJS module there
and it is loaded after the built-in features:

```js
module.exports = {
    name: "hello",
    aliases: ["hi"],
    description: "Friendly greeting",
    ownerOnly: true,
    isWA: true,
    isCLI: true,

    async execute(rawArgs, context) {
        const text = `Hello ${context.isCLI ? "CLI" : "WhatsApp"}!`;
        if (context.isCLI) context.safeLog(text);
        else await context.reply(text);
    },
};
```

Plugins can override built-in commands, use `context.sock`, and request hot
reload through the AI `writeProjectFile` tool. See
[docs/PLUGINS.md](docs/PLUGINS.md) for the complete context reference.

## Data and privacy

| Path                   | Contents                                    | Versioned?         |
| ---------------------- | ------------------------------------------- | ------------------ |
| `vault/account_auth/`  | WhatsApp credentials and Signal keys        | No                 |
| `vault/chats/`         | Per-chat JSON message history               | No                 |
| `vault/media/`         | Downloaded images, videos, audio, documents | No                 |
| `.run/`                | PID lock, control socket, CLI history       | No                 |
| `scheduler_tasks.json` | Scheduled tasks                             | No                 |
| `plugins/`             | Your private commands                       | No (except README) |

Everything stays on the machine. AI prompts are only sent to the gateway you
configure. The bot does not include telemetry, analytics, or a remote backend.

Treat `vault/account_auth/` like a password: anyone with it may be able to take
over the linked WhatsApp session. Use full-disk encryption on portable devices.

## Scripts

| Script                 | Purpose                                       |
| ---------------------- | --------------------------------------------- |
| `npm start`            | Start the bot.                                |
| `npm run dev`          | Start with Node's watch mode.                 |
| `npm run check`        | Syntax-check every JavaScript file.           |
| `npm test`             | Run unit tests with the built-in test runner. |
| `npm run format`       | Format the repository with Prettier.          |
| `npm run format:check` | Verify formatting in CI.                      |
| `npm run lint`         | Syntax + formatting checks.                   |
| `npm run doctor`       | Environment and configuration diagnostics.    |
| `npm run status`       | Query the running bot over its Unix socket.   |
| `npm run tasks`        | List scheduled tasks from the running bot.    |
| `npm run stop`         | Ask the running bot to shut down cleanly.     |

`npm run status`, `npm run tasks`, and `npm run stop` use
`.run/sentinel-wa.sock`. They only work for the same OS user.

## Project structure

```text
.
├── index.js                  process lifecycle and wiring
├── config.js                 environment parsing and defaults
├── core/
│   ├── connection.js         Baileys socket, pairing, reconnect
│   └── control.js            local Unix-socket control server
├── whatsapp_events/
│   ├── messageHandler.js     inbound message pipeline and replies
│   └── vaultLogger.js        message/media persistence
├── ai_engine/
│   ├── aiClient.js           OpenAI-compatible gateway client
│   ├── aiManager.js          prompts, persona guard, memory glue
│   ├── aiMemory.js           bounded per-chat transcript
│   ├── chatTranscript.js     records labelled chat messages
│   ├── speakerIdentity.js    trusted owner/contact/guest labels
│   ├── assistantManager.js   tool-aware conversation loop
│   ├── modeManager.js        persona instruction files
│   ├── toolExecutor.js       tool registry, parser, approval gate
│   └── visionManager.js      image analysis
├── features/                 built-in commands, auto-loaded
├── plugins/                  private commands, git-ignored
├── utils/                    shared helpers
├── scripts/                  CI, doctor, control client
└── test/                     unit tests
```

For a deeper review of module boundaries, trade-offs, and the upgrade path,
read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Security and limitations

Sentinel WA is built for a single trusted operator. It is **not** a hardened
multi-tenant service.

- Baileys is an unofficial WhatsApp client. Automated use may violate
  WhatsApp's Terms of Service and can lead to account restrictions. Use a number
  you can afford to lose.
- AI tools can send messages and edit project files, but only after explicit
  owner approval. Read-only tools run automatically. Non-owner AI access is
  chat-only and never receives tools or approval prompts.
- `plugins/` and AI-written files execute with the bot's OS permissions. Only
  load code you trust.
- The vault uses JSON files with atomic replacement. It is fine for personal
  volumes, but it is not a concurrency-safe database.
- AI memory is in-process and is cleared on restart.
- WhatsApp replies strip ANSI escape sequences; CLI output keeps colours.

Report security issues privately. See [SECURITY.md](SECURITY.md).

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md)
before opening a PR. The codebase intentionally avoids inline comments: names
and structure should explain the code. `npm run lint` and `npm test` must pass.

## License

[MIT](LICENSE) © 2026 Rieaz
