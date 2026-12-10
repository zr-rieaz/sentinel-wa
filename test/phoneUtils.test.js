const test = require("node:test");
const assert = require("node:assert/strict");

process.env.DEFAULT_COUNTRY_CODE = "880";

const {
    formatJid,
    extractPhoneNumber,
    normalizeJid,
    isPnJid,
    resolvePeerPhoneJid,
} = require("../utils/phoneUtils");

test("formatJid converts a local Bangladeshi number", () => {
    assert.equal(formatJid("01712345678"), "8801712345678@s.whatsapp.net");
});

test("formatJid accepts an international number and strips punctuation", () => {
    assert.equal(formatJid("+880 1712-345678"), "8801712345678@s.whatsapp.net");
});

test("formatJid preserves a full JID", () => {
    assert.equal(formatJid("123456789-123456@g.us"), "123456789-123456@g.us");
});

test("formatJid supports a ten digit number without the leading zero", () => {
    assert.equal(formatJid("1712345678"), "8801712345678@s.whatsapp.net");
});

test("normalizeJid removes the device suffix", () => {
    assert.equal(normalizeJid("8801712345678:12@s.whatsapp.net"), "8801712345678@s.whatsapp.net");
});

test("extractPhoneNumber handles JIDs and device suffixes", () => {
    assert.equal(extractPhoneNumber("8801712345678:3@s.whatsapp.net"), "8801712345678");
    assert.equal(extractPhoneNumber(""), "N/A");
});

test("isPnJid only accepts phone-number JIDs", () => {
    assert.equal(isPnJid("8801712345678@s.whatsapp.net"), true);
    assert.equal(isPnJid("123456789-123456@g.us"), false);
    assert.equal(isPnJid("999@lid"), false);
});

test("resolvePeerPhoneJid prefers an explicit sender PN over a LID chat", () => {
    const msg = {
        key: {
            remoteJid: "999@lid",
            senderPn: "8801712345678@s.whatsapp.net",
        },
    };
    assert.equal(resolvePeerPhoneJid(msg), "8801712345678@s.whatsapp.net");
});

test("resolvePeerPhoneJid ignores group chats", () => {
    const msg = {
        key: {
            remoteJid: "123456789-123456@g.us",
            participant: "8801712345678@s.whatsapp.net",
        },
    };
    assert.equal(resolvePeerPhoneJid(msg), null);
});
