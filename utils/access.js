const config = require("../config");
const { extractPhoneNumber } = require("./phoneUtils");

function isGroupLike(jid) {
    const value = String(jid || "");
    return value.endsWith("@g.us") || value.endsWith("@broadcast") || value.endsWith("@newsletter");
}

function isOwnerContext(context = {}) {
    if (context.isCLI || context.isOwner) return true;
    if (context.msg?.key?.fromMe) return true;

    const owners = new Set((config.ownerNumbers || []).map((value) => String(value)));
    if (owners.size === 0) return false;

    const key = context.msg?.key || {};
    const candidates = [
        key.participantPn,
        key.senderPn,
        context.senderPhone,
        key.participant,
        isGroupLike(context.from) ? "" : context.from,
    ];

    for (const candidate of candidates) {
        const digits = extractPhoneNumber(candidate);
        if (digits !== "N/A" && owners.has(digits)) return true;
    }

    return false;
}

function isAssistantAllowed(context = {}) {
    if (isOwnerContext(context)) return true;
    if (config.ai.allowPublic) return true;

    const allowed = new Set((config.ai.allowedNumbers || []).map((value) => String(value)));
    if (allowed.size === 0) return false;

    const digits =
        context.senderPhone ||
        (isGroupLike(context.from) ? "N/A" : extractPhoneNumber(context.from));
    return digits !== "N/A" && allowed.has(String(digits));
}

module.exports = { isGroupLike, isOwnerContext, isAssistantAllowed };
