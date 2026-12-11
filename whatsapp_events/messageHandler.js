const { getCurrentMode } = require("../ai_engine/modeManager");
const { handleVisionMessage } = require("../ai_engine/visionManager");
const { generateAssistantResponse, handleApproval } = require("../ai_engine/assistantManager");
const { recordChatMessage } = require("../ai_engine/chatTranscript");
const config = require("../config");
const { matchAIPrefix } = require("../utils/aiPrefix");
const { isBotSentMessage, trackSentMessage } = require("../utils/sentMessages");
const {
    resolvePeerNumber,
    resolveLidToPhoneNumber,
    normalizeJid,
    isPnJid,
    extractPhoneNumber,
} = require("../utils/phoneUtils");
const { isOwnerContext, isAssistantAllowed } = require("../utils/access");
const { stripAnsi } = require("../utils/text");

function unwrapMessage(message) {
    let content = message;
    if (!content) return content;

    for (let i = 0; i < 5; i++) {
        if (content.ephemeralMessage?.message) {
            content = content.ephemeralMessage.message;
        } else if (content.viewOnceMessage?.message) {
            content = content.viewOnceMessage.message;
        } else if (content.viewOnceMessageV2?.message) {
            content = content.viewOnceMessageV2.message;
        } else {
            break;
        }
    }
    return content;
}

function extractMessageContent(msg) {
    const messageContent = unwrapMessage(msg?.message);
    if (!messageContent) return { messageContent: null, messageType: null, rawText: "" };

    const keys = Object.keys(messageContent).filter(
        (key) => key !== "messageContextInfo" && key !== "senderKeyDistributionMessage"
    );
    const messageType = keys[0] || Object.keys(messageContent)[0];

    const rawText =
        messageContent.conversation ||
        messageContent.extendedTextMessage?.text ||
        (messageType ? messageContent[messageType]?.caption : "") ||
        "";

    return { messageContent, messageType, rawText };
}

function uniquePush(list, item) {
    if (item && !list.includes(item)) list.push(item);
}

async function buildReplyTargets(sock, msg) {
    const key = msg?.key || {};
    const remote = String(key.remoteJid || "");
    const isGroup = remote.endsWith("@g.us") || remote.endsWith("@broadcast");
    const raw = [remote, key.remoteJidAlt];
    if (!isGroup && !key.fromMe) raw.push(key.senderPn, key.participantPn);
    const targets = [];

    for (const jid of raw) {
        const normalized = normalizeJid(jid);
        const [user, domain] = normalized.split("@");

        if (String(domain || "").startsWith("lid")) {
            const phoneNumber = await resolveLidToPhoneNumber(user, {
                sock,
                sessionPath: config.sessionPath,
            });
            if (phoneNumber) uniquePush(targets, `${phoneNumber}@s.whatsapp.net`);
        }
        uniquePush(targets, normalized);
    }

    return targets.sort((a, b) => (isPnJid(a) ? 0 : 1) - (isPnJid(b) ? 0 : 1));
}

let waSock = null;

function setWaSock(sock) {
    waSock = sock;
}

function getWaSock() {
    return waSock;
}

async function waitForWaSock(timeoutMs = 30000) {
    const deadline = Date.now() + timeoutMs;
    while (!waSock && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return waSock;
}

async function assistantSendMessage(to, text) {
    const sock = waSock || (await waitForWaSock());
    if (!sock) throw new Error("WhatsApp socket is not initialized");
    const sent = await withTimeout(sock.sendMessage(to, { text }), 30000);
    trackSentMessage(sent);
    return { sent: true, to };
}

function withTimeout(promise, ms) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timeout after ${ms}ms`)), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const SEND_TIMEOUT_MS = 20000;

async function sendReply(sock, msg, textMsg) {
    const activeSock = getWaSock() || sock;
    const targets = await buildReplyTargets(activeSock, msg);
    if (targets.length === 0) throw new Error("Message has no remoteJid");

    const failures = [];

    for (const target of targets) {
        try {
            const sent = await withTimeout(
                activeSock.sendMessage(target, { text: textMsg }, { quoted: msg }),
                SEND_TIMEOUT_MS
            );
            trackSentMessage(sent);
            return true;
        } catch (err) {
            failures.push(`${target} quoted: ${err?.message || err}`);
        }

        try {
            const sent = await withTimeout(
                activeSock.sendMessage(target, { text: textMsg }),
                SEND_TIMEOUT_MS
            );
            trackSentMessage(sent);
            return true;
        } catch (err) {
            failures.push(`${target} plain: ${err?.message || err}`);
        }
    }

    console.error(`❌ [WA REPLY] all attempts failed -> ${failures.join(" | ")}`);
    throw new Error(`Reply send failed on all ${targets.length * 2} attempts`);
}

async function handleIncomingMessage(sock, msg) {
    const { messageContent, messageType, rawText } = extractMessageContent(msg);
    if (!messageContent) return;

    const remoteJid = msg.key.remoteJid;
    const isFromMe = Boolean(msg.key.fromMe);

    if (!waSock) setWaSock(sock);

    if (global.botEvents) {
        global.botEvents.emit("message:upsert", { sock, msg, messageType, rawText });
    }

    if (!rawText) return;
    if (isFromMe && (rawText.startsWith(`💬 *${config.botName}*`) || isBotSentMessage(msg))) return;
    if (remoteJid === "status@broadcast") return;

    let senderPhone = null;
    if (!isFromMe) {
        for (const candidate of [msg.key.participantPn, msg.key.senderPn]) {
            const digits = extractPhoneNumber(candidate);
            if (digits !== "N/A") {
                senderPhone = digits;
                break;
            }
        }

        if (!senderPhone) {
            try {
                senderPhone = await resolvePeerNumber(msg, {
                    sock,
                    sessionPath: config.sessionPath,
                });
            } catch (e) {}
        }

        const participantJid = String(msg.key.participant || "");
        if (!senderPhone && participantJid.endsWith("@lid")) {
            const digitFromLid = await resolveLidToPhoneNumber(participantJid.split("@")[0], {
                sock,
                sessionPath: config.sessionPath,
            });
            if (digitFromLid) senderPhone = digitFromLid;
        } else if (!senderPhone && participantJid.endsWith("@s.whatsapp.net")) {
            const digits = participantJid.split("@")[0].split(":")[0];
            if (digits) senderPhone = digits;
        }
    }

    if (!senderPhone) {
        const fallbackJid =
            msg.key.participant || (String(remoteJid || "").endsWith("@g.us") ? "" : remoteJid);
        const digits = extractPhoneNumber(fallbackJid);
        if (digits && digits !== "N/A") senderPhone = digits;
    }

    const isOwner = isOwnerContext({
        msg,
        isCLI: false,
        isFromMe,
        senderPhone,
        from: remoteJid,
    });

    const reply = (textMsg) => sendReply(sock, msg, stripAnsi(textMsg));
    const context = {
        sock,
        msg,
        isFromMe,
        isCLI: false,
        isOwner,
        senderPhone,
        safeLog: console.log,
        reply,
        from: remoteJid,
    };

    const cleanText = rawText.replace(/^[\s\u200b-\u200f\u202a-\u202e\ufeff]+/, "");

    const approvalResult = await handleApproval(cleanText, remoteJid, context);
    if (approvalResult) {
        if (approvalResult.action === "approved") {
            await reply(
                `✅ Tool executed: *${approvalResult.tool}*\nResult: ${JSON.stringify(approvalResult.result)}`
            );
        } else if (approvalResult.action === "denied") {
            await reply(`❌ Tool execution cancelled: *${approvalResult.tool}*`);
        } else {
            await reply(
                `❌ Tool execution failed: *${approvalResult.tool}*\n${approvalResult.error}`
            );
        }
        return;
    }

    const cmdPrefix = config.prefix || ".";
    const aiPrefix = matchAIPrefix(cleanText);
    const prompt = aiPrefix ? cleanText.slice(aiPrefix.length).trim() : "";
    const isAITrigger = Boolean(prompt);
    const isCommand = !isAITrigger && cleanText.startsWith(cmdPrefix);
    const chatJid = String(remoteJid || "");
    const isBroadcastChat = chatJid.endsWith("@broadcast") || chatJid.endsWith("@newsletter");

    if (!isAITrigger && !isCommand && !isBroadcastChat) {
        recordChatMessage({ from: remoteJid, context, text: cleanText });
    }

    const aiAllowed = isAssistantAllowed(context);

    if (
        aiAllowed &&
        (await handleVisionMessage({
            sock,
            msg,
            messageContent,
            messageType,
            captionText: cleanText,
            reply,
        }))
    ) {
        return;
    }

    if (prompt) {
        if (!aiAllowed) {
            await reply(`❌ AI access is restricted to the owner.`);
            return;
        }

        try {
            const assistantResult = await generateAssistantResponse({
                from: remoteJid,
                prompt,
                context,
                allowTools: isOwner,
            });

            let finalText = assistantResult.responseText;

            if (!assistantResult.needsApproval) {
                const failures = assistantResult.results
                    .filter((r) => !r.success)
                    .map((r) => `❌ ${r.tool}: ${r.error}`)
                    .join("\n");
                if (failures) finalText += `\n\n🛠️ Tool errors:\n${failures}`;
            }

            await reply(`💬 *${config.botName}* _${getCurrentMode()}_\n\n${finalText}`);
        } catch (error) {
            console.error("❌ [AI] request failed:", error.message);
            try {
                await reply("❌ AI request failed. Please try again.");
            } catch (sendErr) {
                console.error("❌ [AI] error reply also failed:", sendErr.message);
            }
        }
        return;
    }

    if (isCommand) {
        const commandBody = cleanText.slice(cmdPrefix.length).trim();
        const commandParts = commandBody.split(/\s+/);
        const commandName = commandParts[0].toLowerCase();
        const rawArgs = commandBody.slice(commandParts[0].length).trim();

        if (commandName && global.botEvents) {
            global.botEvents.emit("command:execute", {
                commandName,
                rawArgs,
                context,
                isFromMe,
                remoteJid,
            });
        }
    }
}

module.exports = {
    handleIncomingMessage,
    extractMessageContent,
    getWaSock,
    waitForWaSock,
    setWaSock,
    assistantSendMessage,
};
