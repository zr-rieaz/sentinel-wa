# Local plugin guide

Sentinel WA loads two command directories:

1. `features/` — built-in commands, versioned with the repository.
2. `plugins/` — your private commands, git-ignored.

Both use the same module contract. Plugins load second, so a plugin may replace a
built-in command; the bot prints a warning when that happens.

## Create a plugin

Create `plugins/hello.js`:

```js
module.exports = {
    name: "hello",
    aliases: ["hi"],
    description: "Reply with a friendly greeting",
    ownerOnly: true,
    isWA: true,
    isCLI: true,
    needsSock: false,

    async execute(rawArgs, context) {
        const target = rawArgs.trim() || (context.isCLI ? "CLI" : "friend");
        const text = `Hello ${target}!`;

        if (context.isCLI) {
            context.safeLog(`\x1b[36m${text}\x1b[0m`);
            return;
        }

        await context.reply(text);
    },
};
```

Restart the bot, then use `,hello` or `,hi`. `,help` picks the command up from
the registry automatically.

## Command contract

| Field         | Type           | Required | Meaning                                                                    |
| ------------- | -------------- | -------- | -------------------------------------------------------------------------- |
| `name`        | string         | yes      | Primary command name, lowercase.                                           |
| `execute`     | async function | yes      | `(rawArgs, context) => Promise<void>`.                                     |
| `aliases`     | string[]       | no       | Alternative names.                                                         |
| `description` | string         | no       | Shown in `,help`.                                                          |
| `ownerOnly`   | boolean        | no       | Reject non-owner senders. Defaults to `false`.                             |
| `isWA`        | boolean        | no       | Allow the command from WhatsApp. Defaults to `true`.                       |
| `isCLI`       | boolean        | no       | Allow the command from the interactive CLI. Defaults to `true`.            |
| `needsSock`   | boolean        | no       | Require a live Baileys socket; shows a friendly offline message otherwise. |

The loader rejects a module without `name` or `execute`. Duplicate names are
removed from the registry before the new module is registered.

## Context object

`context` is created per message and passed to every command.

| Property        | Description                                                                        |
| --------------- | ---------------------------------------------------------------------------------- |
| `sock`          | Live Baileys socket, or `null` in CLI while offline.                               |
| `msg`           | Raw Baileys message for WhatsApp calls. `undefined` in CLI.                        |
| `from`          | Chat JID (`...@s.whatsapp.net`, `...@g.us`, `...@lid`) or `null` in CLI.           |
| `isCLI`         | `true` for terminal input.                                                         |
| `isWA`          | `true` for WhatsApp input.                                                         |
| `isOwner`       | Result of owner policy evaluation. Treat as authoritative.                         |
| `senderPhone`   | Best-effort phone digits for the sender.                                           |
| `commandName`   | The alias the user actually typed.                                                 |
| `reply(text)`   | Send a WhatsApp reply. `null` in CLI.                                              |
| `safeLog(text)` | Print to the terminal without breaking the CLI prompt. Avoid it on WhatsApp paths. |

Prefer `context.isCLI ? context.safeLog(text) : await context.reply(text)` so a
command works in both interfaces. WhatsApp replies have ANSI escape sequences
removed automatically.

## Authorization

`ownerOnly` is enforced before `execute` runs. Owner status is true when:

- the command comes from the CLI;
- the message was sent from the linked device itself (`fromMe`);
- the sender's resolved phone number is in `OWNER_NUMBERS`;
- the command layer was explicitly given `isOwner: true` by trusted code.

Do not implement your own number checks. Use `context.isOwner` and mark the
command `ownerOnly: true`.

## AI tools

Plugins can expose utilities to the AI, but the tool registry lives in
`ai_engine/toolExecutor.js` and is loaded separately. A safe pattern is to keep
tools in a core module and call plugin functionality through scheduler tasks or
commands; arbitrary plugin code should not be auto-exposed to the model.

If you do add a tool, register it during module load:

```js
const { registerTool } = require("../ai_engine/toolExecutor");

registerTool("pluginStatus", async () => ({ ok: true, plugin: "hello" }));
```

Mutating tools require owner approval by default. Never bypass the approval gate
for actions that send messages or modify files. Guest AI sessions never receive a
tool catalogue, but tool handlers should still call `assertOwner(context)` as
defense in depth.

## Hot reload

Two ways to reload a plugin without a restart:

- Write the file through the AI `writeProjectFile` tool while the bot is running.
  The file is syntax-checked, backed up, and reloaded from the registry.
- Edit the file manually and restart the bot. Manual filesystem edits are not
  watched.

Hot reload resolves the file, clears its `require` cache, removes the old
command and its aliases, and registers the new export. `features/scheduler.js`
is intentionally not hot-reloadable because it owns timers; the tool reports
`restartRequired: true` for it.

## Layout and imports

Plugins live at the same depth as features, so imports look identical:

```js
const config = require("../config");
const { formatJid } = require("../utils/phoneUtils");
const { shouldStop } = require("../utils/canceller");
```

Do not import `core/connection.js` from a plugin. Use `context.sock`; the
connection module swaps sockets after reconnects.

## Testing a plugin

Before committing a local plugin, at minimum run:

```bash
node --check plugins/hello.js
npm run check
```

If the plugin contains pure helpers, move them to `utils/` and add a test under
`test/`. Plugins themselves are not published, so their tests stay local too.

## Privacy

`plugins/` is ignored by git (`plugins/*` with a README exception). Keep it that
way. If you want to share a plugin, publish it from a separate repository or as
an npm package; do not relax the ignore rule for personal commands.
