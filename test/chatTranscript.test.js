const test = require("node:test");
const assert = require("node:assert/strict");

process.env.OWNER_NUMBERS = "8801712345678";
process.env.AI_MAX_HISTORY = "20";

const aiMemory = require("../ai_engine/aiMemory");
const { recordChatMessage } = require("../ai_engine/chatTranscript");
const { resetSpeakerLabels } = require("../ai_engine/speakerIdentity");

test("owner and contact messages share one labelled transcript", () => {
    resetSpeakerLabels();
    const from = "8809999999999@s.whatsapp.net";
    aiMemory.clearHistory(from);

    const owner = recordChatMessage({
        from,
        text: "hello from owner",
        context: { isCLI: false, isOwner: true, from },
    });
    const contact = recordChatMessage({
        from,
        text: "hello from contact",
        context: {
            isCLI: false,
            isOwner: false,
            from,
            senderPhone: "8809999999999",
        },
    });

    assert.equal(owner.label, "Owner");
    assert.equal(contact.label, "Contact");

    const history = aiMemory.getHistory(from);
    assert.equal(history.length, 2);
    assert.equal(history[0].speaker, "Owner");
    assert.equal(history[1].speaker, "Contact");
});

test("group guests keep stable labels in the shared transcript", () => {
    resetSpeakerLabels();
    const from = "123456789@g.us";
    aiMemory.clearHistory(from);

    recordChatMessage({
        from,
        text: "first guest",
        context: {
            isCLI: false,
            isOwner: false,
            from,
            senderPhone: "8801111111111",
            msg: { key: { participant: "8801111111111@s.whatsapp.net" } },
        },
    });
    recordChatMessage({
        from,
        text: "second guest",
        context: {
            isCLI: false,
            isOwner: false,
            from,
            senderPhone: "8802222222222",
            msg: { key: { participant: "8802222222222@s.whatsapp.net" } },
        },
    });
    recordChatMessage({
        from,
        text: "first guest again",
        context: {
            isCLI: false,
            isOwner: false,
            from,
            senderPhone: "8801111111111",
            msg: { key: { participant: "8801111111111@s.whatsapp.net" } },
        },
    });

    const history = aiMemory.getHistory(from);
    assert.deepEqual(
        history.map((entry) => entry.speaker),
        ["Guest 1", "Guest 2", "Guest 1"]
    );
});

test("the shared transcript stays within the history cap", () => {
    const from = "bounded@s.whatsapp.net";
    aiMemory.clearHistory(from);

    for (let i = 0; i < 30; i++) {
        aiMemory.addUserMessage(from, `message ${i}`, "Owner");
    }

    const history = aiMemory.getHistory(from);
    assert.equal(history.length, 20);
    assert.equal(history[0].content, "message 10");
    assert.equal(history[19].content, "message 29");
});

test("removing a failed prompt keeps newer chat messages", () => {
    const from = "concurrent@s.whatsapp.net";
    aiMemory.clearHistory(from);

    const prompt = aiMemory.addUserMessage(from, "summarize this", "Owner");
    const contact = aiMemory.addUserMessage(from, "a newer contact message", "Contact");

    aiMemory.removeEntry(from, prompt);

    const history = aiMemory.getHistory(from);
    assert.equal(history.length, 1);
    assert.equal(history[0], contact);
});
