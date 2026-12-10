const test = require("node:test");
const assert = require("node:assert/strict");

process.env.OWNER_NUMBERS = "8801712345678";
process.env.AI_ALLOW_PUBLIC = "false";

const { isOwnerContext, isAssistantAllowed } = require("../utils/access");

test("CLI and linked-device messages are owner contexts", () => {
    assert.equal(isOwnerContext({ isCLI: true }), true);
    assert.equal(isOwnerContext({ msg: { key: { fromMe: true } } }), true);
});

test("a phone-number participant is recognized as owner", () => {
    assert.equal(
        isOwnerContext({
            msg: { key: { participant: "8801712345678:4@s.whatsapp.net" } },
        }),
        true
    );
    assert.equal(
        isOwnerContext({
            msg: {
                key: {
                    participant: "123456789-123456@g.us",
                    senderPn: "8801712345678@s.whatsapp.net",
                },
            },
        }),
        true
    );
});

test("a group JID that contains owner digits does not grant owner access", () => {
    assert.equal(
        isOwnerContext({
            from: "8801712345678@g.us",
            msg: { key: { remoteJid: "8801712345678@g.us" } },
        }),
        false
    );
});

test("AI access stays owner-only unless public access or an allowlist is configured", () => {
    assert.equal(
        isAssistantAllowed({ msg: { key: { participant: "8801712345678@s.whatsapp.net" } } }),
        true
    );
    assert.equal(isAssistantAllowed({ senderPhone: "8809999999999" }), false);
    assert.equal(isAssistantAllowed({ from: "8801712345678@g.us" }), false);
});
