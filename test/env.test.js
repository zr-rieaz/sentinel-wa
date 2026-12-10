const test = require("node:test");
const assert = require("node:assert/strict");
const { parseEnv } = require("../utils/loadEnv");

test("parseEnv ignores comments and blank lines", () => {
    const parsed = parseEnv("# comment\n\nBOT_NAME=Sentinel\nOWNER_NUMBERS=8801,8802\n");
    assert.equal(parsed.BOT_NAME, "Sentinel");
    assert.equal(parsed.OWNER_NUMBERS, "8801,8802");
});

test("parseEnv strips matching quotes and keeps inner equals signs", () => {
    const parsed = parseEnv("AI_API_KEY=\"abc=123\"\nSECRET='value'\n");
    assert.equal(parsed.AI_API_KEY, "abc=123");
    assert.equal(parsed.SECRET, "value");
});

test("parseEnv ignores invalid lines", () => {
    assert.deepEqual(parseEnv("JUST_A_KEY\n=value\nVALID=ok\n"), { VALID: "ok" });
});
