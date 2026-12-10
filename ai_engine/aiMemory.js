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

function addUserMessage(from, text) {
    getHistory(from).push({ role: "user", content: text });
}

function addModelResponse(from, text) {
    const history = getHistory(from);
    history.push({ role: "assistant", content: text });
    const limit = Math.max(1, config.ai.maxHistoryPerUser || 20);
    if (history.length > limit) {
        chatHistories.set(String(from || "cli-user"), history.slice(-limit));
    }
}

function clearHistory(from) {
    return chatHistories.delete(String(from || "cli-user"));
}

function rollbackLastUserMessage(from) {
    const key = String(from || "cli-user");
    const history = chatHistories.get(key);
    if (history && history.length > 0) history.pop();
    if (history && history.length === 0) chatHistories.delete(key);
}

function removeLastModelResponse(from) {
    const key = String(from || "cli-user");
    const history = chatHistories.get(key);
    if (history && history.length > 0 && history[history.length - 1].role === "assistant") {
        history.pop();
    }
    if (history && history.length === 0) chatHistories.delete(key);
}

function getChatCount() {
    return chatHistories.size;
}

module.exports = {
    getHistory,
    addUserMessage,
    addModelResponse,
    clearHistory,
    rollbackLastUserMessage,
    removeLastModelResponse,
    getChatCount,
};
