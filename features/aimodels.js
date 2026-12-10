const aiClient = require("../ai_engine/aiClient");

module.exports = {
    name: "proxy",
    aliases: ["aimodels", "gateway"],
    description: "FreeLLMAPI gateway status + available models list (usage: proxy)",

    ownerOnly: true,
    isWA: true,
    isCLI: true,

    async execute(rawArgs, context) {
        const { isCLI, safeLog, reply } = context;

        const out = async (text) => {
            if (isCLI) safeLog(text);
            else await reply(text);
        };

        const info = aiClient.getProxyInfo();
        const up = await aiClient.isGatewayUp(4000);

        const lines = [
            "🌐 *FreeLLMAPI Gateway Status*",
            `URL: ${info.baseUrl}`,
            `Health: ${up ? "✅ UP" : "❌ DOWN"}`,
            `AutoStart: ${info.autoStart ? "on" : "off"}${info.spawnAttempted ? " (spawn attempted)" : ""}`,
            `Command: ${info.command || "(none)"}`,
            info.cwd ? `Spawn cwd: ${info.cwd}` : null,
        ].filter(Boolean);

        lines.push(
            info.authSource === "none"
                ? "Auth: ❌ no Unified API Key is being sent (401 likely)"
                : `Auth: ✅ Unified key (${info.authSource}: ${info.authKeyPreview})`
        );

        if (info.pid) lines.push(`Child PID: ${info.pid}`);
        if (info.lastError) {
            lines.push(`Last error: ${info.lastError}`);
        }
        if (info.stdTail.length) {
            lines.push("Recent gateway output:");
            lines.push(...info.stdTail.map((l) => `  ${l}`.slice(0, 100)));
        }

        if (up) {
            try {
                const models = await aiClient.listModels();
                lines.push("");
                if (models.length === 0) {
                    lines.push("Models: (gateway returned none)");
                } else {
                    lines.push(`Models: ${models.length} available`);
                    lines.push(
                        models
                            .slice(0, 8)
                            .map((m) => `  • ${m}`)
                            .join("\n") +
                            (models.length > 8 ? `\n  ...+${models.length - 8} more` : "")
                    );
                }
            } catch (e) {
                lines.push(`Models list failed: ${e.message}`);
            }
        } else {
            lines.push("");
            lines.push(
                "👉 To start the gateway: github.com/tashfeenahmed/freellmapi (docs/en/install)"
            );
            lines.push("   Run this command again once it is up to see the model list.");
        }

        if (info.authSource === "none") {
            lines.push("");
            lines.push(
                '👉 401 fix: copy the *Unified API Key* (freellmapi-…) from the Dashboard "Keys" header'
            );
            lines.push(
                "   into .env as AI_API_KEY=…, or export FREELLMAPI_API_KEY=… as a fallback."
            );
            lines.push(
                "   (Provider keys for Google/OpenRouter are not used for bot authentication.)"
            );
        }

        await out(lines.join("\n"));
    },
};
