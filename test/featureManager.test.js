const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "sentinel-features-"));
process.env.SCHEDULER_STORE_FILE = path.join(tempDir, "tasks.json");
process.env.PLUGINS_ENABLED = "false";
process.env.OWNER_NUMBERS = "8801712345678";

const scheduler = require("../features/scheduler");
const featureManager = require("../utils/featureManager");

test.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
});

test("loading features keeps the scheduler singleton used by the process", async () => {
    scheduler.loadTasks();
    const id = scheduler.addTask({
        time: Date.now() + 60000,
        task: "sendMessage",
        payload: { to: "8801712345678@s.whatsapp.net", text: "hello" },
        from: "cli",
    });

    featureManager.loadFeatures();

    assert.equal(require("../features/scheduler"), scheduler);

    const lines = [];
    const executed = await featureManager.executeFeature("scheduler", "list", {
        isCLI: true,
        isOwner: true,
        safeLog: (line) => lines.push(line),
    });

    assert.equal(executed, true);
    assert.match(lines.join("\n"), new RegExp(id));
});
