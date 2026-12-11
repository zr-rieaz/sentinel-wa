const fs = require("fs");
const path = require("path");
const { formatJid } = require("../utils/phoneUtils");
const { resolveActualFilePath, getMimeType } = require("../utils/fileUtils");
const { shouldStop, resetStopFlag } = require("../utils/canceller");
const { getWaSock, waitForWaSock } = require("../whatsapp_events/messageHandler");
const { trackSentMessage } = require("../utils/sentMessages");
const config = require("../config");

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

module.exports = {
    name: "send",
    needsSock: true,
    aliases: ["msg"],
    description: "Send a message or media file repeatedly with a delay",

    ownerOnly: true,
    isWA: true,
    isCLI: true,

    async execute(rawArgs, context) {
        const { sock, isCLI, safeLog, reply } = context;

        let targetRaw = "";
        let count = NaN;
        let msgOrPath = "";
        let msgDelay = NaN;

        if (rawArgs.includes("|")) {
            const args = rawArgs.split("|");
            if (args.length >= 4) {
                targetRaw = args[0]?.trim();
                count = parseInt(args[1]?.trim());
                msgOrPath = args[2]?.trim().replace(/^["']|["']$/g, "");
                msgDelay = parseInt(args[3]?.trim());
            }
        }

        if (!targetRaw || isNaN(count) || !msgOrPath || isNaN(msgDelay)) {
            const helpMsg = `💡 Format: ${config.prefix || "."}send 016xxxxxxxx | count | message | delay`;
            isCLI ? safeLog(`\x1b[33m${helpMsg}\x1b[0m`) : await reply(helpMsg);
            return;
        }

        const maxCount = Math.max(1, config.send.maxCount || 50);
        const minDelay = Math.max(0, config.send.minDelayMs || 100);
        const capped = count > maxCount;
        count = Math.min(count, maxCount);
        msgDelay = Math.max(msgDelay, minDelay);

        if (count < 1) {
            const helpMsg = "⚠️ Count must be at least 1.";
            isCLI ? safeLog(`\x1b[33m${helpMsg}\x1b[0m`) : await reply(helpMsg);
            return;
        }

        const jid = formatJid(targetRaw);
        const displayNum = jid.split("@")[0];

        const realFilePath = resolveActualFilePath(msgOrPath);
        const isFile = realFilePath !== null;
        let messagePayload = {};

        if (isFile) {
            const ext = path.extname(realFilePath).toLowerCase();
            const fileBuffer = fs.readFileSync(realFilePath);
            const fileName = path.basename(realFilePath);
            const mimeType = getMimeType(ext);

            if ([".jpg", ".jpeg", ".png", ".webp"].includes(ext)) {
                messagePayload = { image: fileBuffer, caption: fileName };
            } else if ([".mp4", ".mkv"].includes(ext)) {
                messagePayload = { video: fileBuffer, caption: fileName };
            } else {
                messagePayload = { document: fileBuffer, fileName, mimetype: mimeType };
            }
        } else {
            messagePayload = { text: msgOrPath };
        }

        const typeLabel = isFile ? "File" : "Message";
        const capNote = capped ? ` (capped at ${maxCount})` : "";
        isCLI
            ? safeLog(
                  `\x1b[36m[+] [MASS SENDER] Target: ${displayNum} | Count: ${count}${capNote} | Type: ${typeLabel} | Delay: ${msgDelay}ms\x1b[0m`
              )
            : await reply(
                  `🚀 *[MASS SENDER STARTED]*\n🎯 Target: ${displayNum}\n📊 Count: ${count}${capNote}\n⏱️ Delay: ${msgDelay}ms`
              );

        resetStopFlag();

        (async () => {
            let sentCount = 0;
            let lastError = "";

            for (let i = 1; i <= count; i++) {
                if (shouldStop()) {
                    if (isCLI) safeLog("\x1b[31m🛑 [ABORTED] Sending process stopped!\x1b[0m");
                    break;
                }

                let isSuccess = false;
                let attempts = 0;

                while (attempts < 3 && !isSuccess) {
                    try {
                        attempts++;
                        const activeSock = getWaSock() || (await waitForWaSock(30000)) || sock;
                        const sent = await activeSock.sendMessage(jid, messagePayload);
                        trackSentMessage(sent);
                        isSuccess = true;
                        sentCount++;
                    } catch (err) {
                        lastError = err?.message || String(err);
                        if (attempts >= 3) {
                            if (isCLI) {
                                safeLog(
                                    `\x1b[31m[✖] [FAILED ${i}/${count}] -> ${lastError}\x1b[0m`
                                );
                            }
                        } else {
                            await delay(100);
                        }
                    }
                }

                if (isSuccess && isCLI) {
                    safeLog(`\x1b[32m[+] [SENT ${i}/${count}] -> ${displayNum}\x1b[0m`);
                }

                if (i < count && msgDelay > 0) await delay(msgDelay);
            }

            if (!shouldStop()) {
                const complete = sentCount === count;
                const finishMsg = complete
                    ? `✅ *[TASK COMPLETED]* Messages sent: ${sentCount}/${count}`
                    : `❌ *[SEND FAILED]* Sent: ${sentCount}/${count}${lastError ? `\nError: ${lastError}` : ""}`;
                if (isCLI) {
                    safeLog(
                        complete
                            ? "\x1b[32m[+] [TASK COMPLETED] Sending finished!\x1b[0m"
                            : `\x1b[31m[✖] [TASK FAILED] Sent ${sentCount}/${count}${lastError ? ` | ${lastError}` : ""}\x1b[0m`
                    );
                } else {
                    await reply(finishMsg);
                }
            }
        })().catch((error) => {
            console.error("❌ [SEND] background task failed:", error.message);
        });
    },
};
