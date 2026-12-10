const test = require("node:test");
const assert = require("node:assert/strict");
const toolExecutor = require("../ai_engine/toolExecutor");

toolExecutor.registerTool("stripDemoTool", async () => ({ ok: true }));

test("parses attribute tool calls containing apostrophes", () => {
    const text =
        '<TOOL_CALL name="sendMessage" args=\'{"to":"8801712345678","text":"it\'s fine"}\'/>';
    const calls = toolExecutor.parseToolCalls(text);

    assert.equal(calls.length, 1);
    assert.equal(calls[0].name, "sendMessage");
    assert.equal(calls[0].args.text, "it's fine");
});

test("parses block tool calls with raw file content", () => {
    const text = [
        '<TOOL_CALL name="writeProjectFile">',
        "path: features/example.js",
        "<<<CONTENT>>>",
        "const value = 1;",
        "<<<END_CONTENT>>>",
        "</TOOL_CALL>",
    ].join("\n");
    const calls = toolExecutor.parseToolCalls(text);

    assert.equal(calls.length, 1);
    assert.equal(calls[0].name, "writeProjectFile");
    assert.equal(calls[0].args.path, "features/example.js");
    assert.match(calls[0].args.content, /const value = 1;/);
});

test("stripToolCalls removes tool markup but keeps ordinary HTML", () => {
    const text =
        '<b>bold</b> <TOOL_CALL name="sendMessage" args=\'{"to":"1","text":"hi"}\'/> ' +
        "<stripDemoTool>internal</stripDemoTool> done";
    const cleaned = toolExecutor.stripToolCalls(text);

    assert.equal(cleaned, "<b>bold</b>   done");
});
