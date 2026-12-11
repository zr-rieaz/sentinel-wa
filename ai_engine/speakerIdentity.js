const { isGroupLike, isOwnerContext } = require("../utils/access");
const config = require("../config");

const MAX_GUESTS_PER_CHAT = 50;
const labelsByChat = new Map();

function chatKeyFor(from, context = {}) {
    return String(from || context.from || "cli-user");
}

function channelFor(chatKey) {
    if (chatKey === "cli-user") return "cli";
    if (chatKey.endsWith("@g.us")) return "whatsapp-group";
    if (chatKey.endsWith("@broadcast") || chatKey.endsWith("@newsletter")) {
        return "whatsapp-broadcast";
    }
    return "whatsapp-dm";
}

function senderKeyFor(context = {}) {
    const key = context.msg?.key || {};
    const candidates = [
        context.senderPhone,
        key.participantPn,
        key.senderPn,
        key.participant,
        key.remoteJid,
    ];

    for (const candidate of candidates) {
        const value = String(candidate || "").trim();
        if (value) return value;
    }

    return "unknown";
}

function maxChats() {
    return Math.max(1, config.ai.maxChats || 200);
}

function evictOldChats() {
    while (labelsByChat.size > maxChats()) {
        labelsByChat.delete(labelsByChat.keys().next().value);
    }
}

function getGuestLabel(chatKey, context) {
    if (!isGroupLike(chatKey)) return "Contact";

    let labels = labelsByChat.get(chatKey);
    if (!labels) {
        labels = new Map();
        labelsByChat.set(chatKey, labels);
        evictOldChats();
    } else {
        labelsByChat.delete(chatKey);
        labelsByChat.set(chatKey, labels);
    }

    const senderKey = senderKeyFor(context);
    let label = labels.get(senderKey);
    if (!label) {
        label = `Guest ${labels.size + 1}`;
        labels.set(senderKey, label);
        while (labels.size > MAX_GUESTS_PER_CHAT) {
            labels.delete(labels.keys().next().value);
        }
    }

    return label;
}

function resolveSpeaker(context = {}, from = context.from) {
    const chatKey = chatKeyFor(from, context);
    const channel = channelFor(chatKey);

    if (isOwnerContext(context)) {
        return {
            chatKey,
            channel,
            isOwner: true,
            label: "Owner",
            role: "owner",
        };
    }

    return {
        chatKey,
        channel,
        isOwner: false,
        label: getGuestLabel(chatKey, context),
        role: "guest",
    };
}

function clearSpeakerLabels(chatKey) {
    labelsByChat.delete(String(chatKey || ""));
}

function resetSpeakerLabels() {
    labelsByChat.clear();
}

module.exports = {
    clearSpeakerLabels,
    resetSpeakerLabels,
    resolveSpeaker,
};
