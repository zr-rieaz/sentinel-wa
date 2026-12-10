const test = require("node:test");
const assert = require("node:assert/strict");

process.env.AI_PREFIXES = "...";
process.env.AI_PREFIX = ",,,";

const { AI_PREFIXES, matchAIPrefix } = require("../utils/aiPrefix");

test("AI prefixes are unique and sorted longest first", () => {
    assert.deepEqual(AI_PREFIXES, ["...", ",,,"]);
});

test("matchAIPrefix returns the matched prefix", () => {
    assert.equal(matchAIPrefix(",,,hello"), ",,,");
    assert.equal(matchAIPrefix("...hello"), "...");
    assert.equal(matchAIPrefix("hello"), null);
    assert.equal(matchAIPrefix(""), null);
});
