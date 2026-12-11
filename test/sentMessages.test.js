const test = require("node:test");
const assert = require("node:assert/strict");

const { isBotSentMessage, resetSentMessages, trackSentMessage } = require("../utils/sentMessages");

test("sent bot messages are recognized by message id", () => {
    resetSentMessages();
    const msg = { key: { id: "bot-message-1" } };

    assert.equal(isBotSentMessage(msg), false);

    trackSentMessage({ key: { id: "bot-message-1" } });
    assert.equal(isBotSentMessage(msg), true);

    assert.equal(isBotSentMessage({ key: { id: "human-message-1" } }), false);
});
