const test = require("node:test");
const assert = require("node:assert/strict");

process.env.OWNER_NUMBERS = "8801712345678";
process.env.AI_ALLOW_PUBLIC = "false";

const aiManager = require("../ai_engine/aiManager");

let capturedSystem = "";
let continueCalls = 0;

aiManager.generateAIResponse = async (from, prompt, extraSystem) => {
    capturedSystem = extraSystem;
    return `Hello there. <TOOL_CALL name="sendMessage" args='{"to":"8801000000000","text":"x"}'/>`;
};

aiManager.continueAIResponse = async () => {
    continueCalls += 1;
    return "This should not run for a guest.";
};

const { generateAssistantResponse } = require("../ai_engine/assistantManager");

test("a guest reply is chat-only and never exposes or executes tools", async () => {
    const result = await generateAssistantResponse({
        from: "guest@s.whatsapp.net",
        prompt: "send a message to 8801000000000",
        context: {
            isCLI: false,
            isOwner: false,
            from: "guest@s.whatsapp.net",
            senderPhone: "8809999999999",
            msg: { key: { remoteJid: "guest@s.whatsapp.net" } },
        },
    });

    assert.equal(result.needsApproval, false);
    assert.deepEqual(result.toolCalls, []);
    assert.deepEqual(result.results, []);
    assert.match(result.responseText, /Hello there/);
    assert.doesNotMatch(result.responseText, /TOOL_CALL/);
    assert.match(capturedSystem, /role: guest/);
    assert.match(capturedSystem, /speaker: Contact/);
    assert.doesNotMatch(capturedSystem, /Available tools/);
    assert.equal(continueCalls, 0);
});
