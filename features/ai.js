const config = require("../config");
const { generateAssistantResponse } = require("../ai_engine/assistantManager");
const { getCurrentMode } = require("../ai_engine/modeManager");
const { AI_PREFIXES } = require("../utils/aiPrefix");
const { isAssistantAllowed } = require("../utils/access");

module.exports = {
    name: "ai",
    aliases: ["ask"],
    description: "Ask the AI directly (usage: ai <prompt>)",

    ownerOnly: false,
    isWA: true,
    isCLI: true,

    async execute(rawArgs, context) {
        const { isCLI, safeLog, reply, from } = context;
        const prompt = String(rawArgs || "").trim();

        if (!prompt) {
            const usage = `🤖 Usage: ${config.prefix}ai <prompt>   (quick way: ${AI_PREFIXES.join(" or ")} <prompt>)`;
            isCLI ? safeLog(`\x1b[33m${usage}\x1b[0m`) : await reply(usage);
            return;
        }

        const memoryKey = isCLI ? "cli-user" : from || "wa-user";

        if (!isAssistantAllowed(context)) {
            const text = "❌ AI access is restricted to the owner.";
            isCLI ? safeLog(`\x1b[31m${text}\x1b[0m`) : await reply(text);
            return;
        }

        if (isCLI) {
            safeLog(`\x1b[36m🤖 Asking AI (${getCurrentMode()})...\x1b[0m`);
        }

        try {
            const assistantResult = await generateAssistantResponse({
                from: memoryKey,
                prompt,
                context,
                allowTools: false,
            });
            const text = `💬 *${config.botName}* _${getCurrentMode()}_\n\n${assistantResult.responseText}`;

            if (isCLI) {
                safeLog(`\x1b[33m${text}\x1b[0m`);
            } else {
                await reply(text);
            }
        } catch (error) {
            console.error("❌ [AI] command failed:", error.message);
            const text = "❌ AI request failed. Please try again.";
            if (isCLI) {
                safeLog(`\x1b[31m${text}\x1b[0m`);
            } else {
                await reply(text);
            }
        }
    },
};
