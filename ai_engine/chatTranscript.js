const aiMemory = require("./aiMemory");
const { resolveSpeaker } = require("./speakerIdentity");

function recordChatMessage({ from, context, text }) {
    const content = String(text || "").trim();
    if (!content) return null;

    const speaker = resolveSpeaker(context, from);
    aiMemory.addUserMessage(from, content, speaker.label);
    return speaker;
}

module.exports = { recordChatMessage };
