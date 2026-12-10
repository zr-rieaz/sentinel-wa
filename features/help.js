const { getAllCommands } = require("../utils/featureManager");
const config = require("../config");

module.exports = {
    name: "help",
    aliases: ["h", "commands"],
    description: "List available commands",

    ownerOnly: true,
    isWA: true,
    isCLI: true,

    async execute(rawArgs, context) {
        const { isCLI, safeLog, reply } = context;
        const commandList = getAllCommands();

        let text = "📌 Available Commands:\n\n";

        commandList.forEach((cmd) => {
            const aliasText = cmd.aliases.length ? ` (aliases: ${cmd.aliases.join(", ")})` : "";
            text += `  • ${cmd.name.padEnd(10)} - ${cmd.description}${aliasText}\n`;
        });

        const aiTriggers = (config.aiPrefixes || [config.aiPrefix || ",,,"]).join(" or ");
        text += `\n🤖 AI: ${aiTriggers} <prompt>   |   ${config.prefix}ai <prompt>\n`;

        if (isCLI) safeLog(`\x1b[36m${text}\x1b[0m`);
        else await reply(text);
    },
};
