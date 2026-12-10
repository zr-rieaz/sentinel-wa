const test = require("node:test");
const assert = require("node:assert/strict");

process.env.OWNER_NUMBERS = "8801712345678";
process.env.ASSISTANT_REQUIRE_APPROVAL = "true";

const toolExecutor = require("../ai_engine/toolExecutor");

toolExecutor.registerTool("approvalTestWrite", async (args) => ({ written: args.value }));

test("a non-owner cannot approve or consume a pending tool call", async () => {
    const from = "peer@lid";
    const result = await toolExecutor.processAIResponse({
        text: `<TOOL_CALL name="approvalTestWrite" args='{"value":"safe"}'/>`,
        from,
        context: { isCLI: false, isOwner: false, from },
    });

    assert.equal(result.needsApproval, true);
    assert.equal(result.results.length, 0);

    const nonOwner = {
        isCLI: false,
        isOwner: false,
        from,
        msg: { key: { participant: "8809999999999@s.whatsapp.net" } },
    };
    assert.equal(await toolExecutor.handleApprovalResponse("yes", from, nonOwner), null);
    assert.equal(toolExecutor.listPendingApprovals(from).length, 1);

    const owner = { isCLI: true, isOwner: true, from };
    const approved = await toolExecutor.handleApprovalResponse("yes", from, owner);
    assert.equal(approved.action, "approved");
    assert.deepEqual(approved.result, { written: "safe" });
    assert.equal(toolExecutor.listPendingApprovals(from).length, 0);
});
