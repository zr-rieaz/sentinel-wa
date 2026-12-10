const { stopAllTasks } = require("../utils/canceller");

module.exports = {
    name: "stop",
    aliases: ["abort", "cancel"],
    description: "Stop any currently running process or loop",

    ownerOnly: true,
    isWA: true,
    isCLI: true,

    async execute(rawArgs, context) {
        const { isCLI, safeLog, reply } = context;
        stopAllTasks();
        const msg = "🛑 Emergency Stop signal sent! All running tasks aborted.";
        isCLI ? safeLog(`\x1b[31m${msg}\x1b[0m`) : await reply(msg);
    },
};
