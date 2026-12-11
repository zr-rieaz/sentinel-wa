const config = require("../config");

const chatHistories = new Map();

function maxChats() {
    return Math.max(1, config.ai.maxChats || 200);
}

function evictOldChats() {
    while (chatHistories.size > maxChats()) {
        const oldest = chatHistories.keys().next().value;
        chatHistories.delete(oldest);
    }
}

function getHistory(from) {
    const key = String(from || "cli-user");
    let history = chatHistories.get(key);
    if (!history) {
        history = [];
        evictOldChats();
    } else {
        chatHistories.delete(key);
    }
    chatHistories.set(key, history);
    evictOldChats();
    return history;
}

function historyLimit() {
    return Math.max(1, config.ai.maxHistoryPerUser || 20);
}

function trimHistory(key, history) {
    if (history.length > historyLimit()) {
        chatHistories.set(key, history.slice(-historyLimit()));
    }
}

function addUserMessage(from, text, speaker) {
    const key = String(from || "cli-user");
    const history = getHistory(from);
    const entry = { role: "user", content: text, speaker: speaker || null };
    history.push(entry);
    trimHistory(key, history);
    return entry;
}

function addModelResponse(from, text, replyTo) {
    const key = String(from || "cli-user");
    const history = getHistory(from);
    const entry = { role: "assistant", content: text, replyTo: replyTo || null };
    history.push(entry);
    trimHistory(key, history);
    return entry;
}

function clearHistory(from) {
    return chatHistories.delete(String(from || "cli-user"));
}

function removeEntry(from, entry) {
    const key = String(from || "cli-user");
    const history = chatHistories.get(key);
    if (!history || !entry) return;

    const index = history.indexOf(entry);
    if (index !== -1) history.splice(index, 1);
    if (history.length === 0) chatHistories.delete(key);
}

function getChatCount() {
    return chatHistories.size;
}

module.exports = {
    getHistory,
    addUserMessage,
    addModelResponse,
    clearHistory,
    removeEntry,
    getChatCount,
};
