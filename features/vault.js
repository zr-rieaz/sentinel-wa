const fs = require("fs");
const { CHATS_DIR, CHAT_DIR } = require("../utils/vaultHelper");

module.exports = {
    name: "vault",
    aliases: ["chats", "history"],
    description: "List all stored chat files in vault",

    ownerOnly: true,
    isWA: true,
    isCLI: true,

    async execute(rawArgs, context) {
        const { isCLI, safeLog, reply } = context;
        const targetDir = CHATS_DIR || CHAT_DIR;

        if (!targetDir || !fs.existsSync(targetDir)) {
            const msg = "📂 Vault chat directory is empty.";
            isCLI ? safeLog(`\x1b[33m${msg}\x1b[0m`) : await reply(msg);
            return;
        }

        const files = fs.readdirSync(targetDir);
        if (files.length === 0) {
            const msg = "📂 Vault chat directory is empty.";
            isCLI ? safeLog(`\x1b[33m${msg}\x1b[0m`) : await reply(msg);
            return;
        }

        const msg =
            `📂 Vault Stored Chats (${files.length}):\n\n` +
            files
                .slice(0, 15)
                .map((f) => `• ${f}`)
                .join("\n");

        if (isCLI) safeLog(`\x1b[36m${msg}\x1b[0m`);
        else await reply(msg);
    },
};
