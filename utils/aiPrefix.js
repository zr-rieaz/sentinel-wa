const config = require("../config");

const AI_PREFIXES = (() => {
    const list = [];
    if (Array.isArray(config.aiPrefixes)) list.push(...config.aiPrefixes);
    if (config.aiPrefix) list.push(config.aiPrefix);
    if (list.length === 0) list.push("...");
    return [...new Set(list.filter(Boolean))].sort((a, b) => b.length - a.length);
})();

function matchAIPrefix(text) {
    if (!text) return null;
    for (const prefix of AI_PREFIXES) {
        if (text.startsWith(prefix)) return prefix;
    }
    return null;
}

module.exports = { AI_PREFIXES, matchAIPrefix };
