const test = require("node:test");
const assert = require("node:assert/strict");

process.env.OWNER_NUMBERS = "8801712345678";
process.env.AI_ALLOW_PUBLIC = "false";

const { buildSpeakerBlock } = require("../ai_engine/assistantManager");
const { resetSpeakerLabels } = require("../ai_engine/speakerIdentity");

test("owner contexts receive the owner role and tool access", () => {
    const speaker = buildSpeakerBlock({ isCLI: true });

    assert.equal(speaker.isOwner, true);
    assert.equal(speaker.canUseTools, true);
    assert.equal(speaker.role, "owner");
    assert.equal(speaker.label, "Owner");
    assert.equal(speaker.channel, "cli");
    assert.match(speaker.block, /role: owner/);
    assert.match(speaker.block, /speaker: Owner/);
    assert.match(speaker.block, /may use the available tools/);
});

test("owner chat-only requests do not advertise tools", () => {
    const speaker = buildSpeakerBlock({ isCLI: true }, { allowTools: false });

    assert.equal(speaker.isOwner, true);
    assert.equal(speaker.canUseTools, false);
    assert.match(speaker.block, /request is chat-only/);
    assert.doesNotMatch(speaker.block, /may use the available tools/);
});

test("non-owner WhatsApp contexts receive the guest role and no tool access", () => {
    const speaker = buildSpeakerBlock({
        isCLI: false,
        isOwner: false,
        from: "8809999999999@s.whatsapp.net",
        senderPhone: "8809999999999",
    });

    assert.equal(speaker.isOwner, false);
    assert.equal(speaker.canUseTools, false);
    assert.equal(speaker.role, "guest");
    assert.equal(speaker.label, "Contact");
    assert.equal(speaker.channel, "whatsapp-dm");
    assert.match(speaker.block, /role: guest/);
    assert.match(speaker.block, /speaker: Contact/);
    assert.match(speaker.block, /must not use tools/);
    assert.match(speaker.block, /not address Contact/);
});

test("group chats are labelled as groups", () => {
    resetSpeakerLabels();
    const speaker = buildSpeakerBlock({
        isCLI: false,
        isOwner: false,
        from: "123456789@g.us",
    });

    assert.equal(speaker.channel, "whatsapp-group");
    assert.equal(speaker.role, "guest");
    assert.equal(speaker.label, "Guest 1");
    assert.match(speaker.block, /speaker: Guest 1/);
});

test("group guests receive stable distinct labels", () => {
    resetSpeakerLabels();
    const from = "123456789@g.us";
    const first = buildSpeakerBlock({
        isCLI: false,
        isOwner: false,
        from,
        senderPhone: "8801111111111",
        msg: { key: { participant: "8801111111111@s.whatsapp.net" } },
    });
    const second = buildSpeakerBlock({
        isCLI: false,
        isOwner: false,
        from,
        senderPhone: "8802222222222",
        msg: { key: { participant: "8802222222222@s.whatsapp.net" } },
    });
    const firstAgain = buildSpeakerBlock({
        isCLI: false,
        isOwner: false,
        from,
        senderPhone: "8801111111111",
        msg: { key: { participant: "8801111111111@s.whatsapp.net" } },
    });

    assert.equal(first.label, "Guest 1");
    assert.equal(second.label, "Guest 2");
    assert.equal(firstAgain.label, "Guest 1");
});
