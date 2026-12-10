const { setMode, getCurrentMode } = require("../ai_engine/modeManager");

module.exports = {
    name: "mode",
    aliases: ["setmode"],
    description: "View or change active AI personality mode",

    ownerOnly: true,
    isWA: true,
    isCLI: true,

    async execute(rawArgs, context) {
        const { isCLI, safeLog, reply } = context;
        const requestedMode = rawArgs.split(" ")[0]?.trim();

        if (!requestedMode) {
            const msg = `⚙️ Current Mode: ${getCurrentMode().toUpperCase()}\nUsage: mode <mode_name>`;
            isCLI ? safeLog(`\x1b[36m${msg}\x1b[0m`) : await reply(msg);
            return;
        }

        const result = setMode(requestedMode);
        if (result.success) {
            const msg = `[+] Active Personality is now: ${result.mode.toUpperCase()} 🤖`;
            isCLI ? safeLog(`\x1b[32m${msg}\x1b[0m`) : await reply(`⚙️ ${msg}`);
        } else {
            const msg = `[✖] Invalid mode! Available: ${result.availableModes.join(", ")}`;
            isCLI ? safeLog(`\x1b[31m${msg}\x1b[0m`) : await reply(msg);
        }
    },
};
