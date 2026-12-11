const MAX_TRACKED = 5000;
const TRACK_TTL_MS = 60 * 60 * 1000;
const sentMessages = new Map();

function trackSentMessage(result) {
    const id = result?.key?.id;
    if (!id) return;

    sentMessages.set(id, Date.now());
    while (sentMessages.size > MAX_TRACKED) {
        sentMessages.delete(sentMessages.keys().next().value);
    }
}

function isBotSentMessage(msg) {
    const id = msg?.key?.id;
    if (!id) return false;

    const timestamp = sentMessages.get(id);
    if (!timestamp) return false;

    if (Date.now() - timestamp > TRACK_TTL_MS) {
        sentMessages.delete(id);
        return false;
    }

    return true;
}

function resetSentMessages() {
    sentMessages.clear();
}

module.exports = { isBotSentMessage, resetSentMessages, trackSentMessage };
