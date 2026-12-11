const test = require("node:test");
const assert = require("node:assert/strict");

process.env.OWNER_NUMBERS = "8801712345678";
process.env.ASSISTANT_REQUIRE_APPROVAL = "true";

const toolExecutor = require("../ai_engine/toolExecutor");

toolExecutor.registerTool("approvalTestWrite", async (args) => ({ written: args.value }));

test("a non-owner tool call is rejected without creating an approval", async () => {
    const from = "guest@lid";
    const result = await toolExecutor.processAIResponse({
        text: `<TOOL_CALL name="approvalTestWrite" args='{"value":"unsafe"}'/>`,
        from,
        context: {
            isCLI: false,
            isOwner: false,
            from,
            senderPhone: "8809999999999",
            msg: { key: { participant: "8809999999999@s.whatsapp.net" } },
        },
    });

    assert.equal(result.needsApproval, false);
    assert.equal(result.results.length, 1);
    assert.equal(result.results[0].success, false);
    assert.match(result.results[0].error, /restricted to the owner/);
    assert.equal(toolExecutor.listPendingApprovals(from).length, 0);
});

test("an owner approval can only be consumed by the same sender", async () => {
    const from = "owner-chat@s.whatsapp.net";
    const owner = {
        isCLI: false,
        isOwner: true,
        from,
        senderPhone: "8801712345678",
        msg: { key: { remoteJid: from } },
    };

    const result = await toolExecutor.processAIResponse({
        text: `<TOOL_CALL name="approvalTestWrite" args='{"value":"safe"}'/>`,
        from,
        context: owner,
    });

    assert.equal(result.needsApproval, true);
    assert.equal(result.results.length, 0);

    const pending = toolExecutor.listPendingApprovals(from);
    assert.equal(pending.length, 1);
    assert.equal(pending[0].requester, "8801712345678");

    const otherOwner = { ...owner, senderPhone: "8801999999999" };
    assert.equal(await toolExecutor.handleApprovalResponse("yes", from, otherOwner), null);
    assert.equal(toolExecutor.listPendingApprovals(from).length, 1);

    const approved = await toolExecutor.handleApprovalResponse("yes", from, owner);
    assert.equal(approved.action, "approved");
    assert.deepEqual(approved.result, { written: "safe" });
    assert.equal(toolExecutor.listPendingApprovals(from).length, 0);
});

test("the CLI owner can create and approve its own request", async () => {
    const owner = { isCLI: true, isOwner: true, from: null };

    const result = await toolExecutor.processAIResponse({
        text: `<TOOL_CALL name="approvalTestWrite" args='{"value":"cli"}'/>`,
        from: null,
        context: owner,
    });

    assert.equal(result.needsApproval, true);
    const pending = toolExecutor.listPendingApprovals(null);
    assert.equal(pending.length, 1);
    assert.equal(pending[0].requester, "cli");

    const approved = await toolExecutor.handleApprovalResponse("yes", null, owner);
    assert.equal(approved.action, "approved");
    assert.deepEqual(approved.result, { written: "cli" });
});
