# Local plugins

This directory is for **private, local-only** plugins. Everything in it is
git-ignored except this file, so personal commands never end up on GitHub.

A plugin is a CommonJS module that exports a command object. It may use the
same APIs as the built-in features.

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
        const text = `Hello ${context.isCLI ? "CLI" : "WhatsApp"}!`;
        if (context.isCLI) context.safeLog(text);
        else await context.reply(text);
    },
};
```

Save it as `plugins/hello.js`. Plugins load after built-in features and may
override a built-in command with a warning in the console. Changes made through
the AI `writeProjectFile` tool hot-reload automatically; manual edits need a
restart (or an AI-triggered reload).

See [docs/PLUGINS.md](../docs/PLUGINS.md) for the full guide and the context
object reference.
