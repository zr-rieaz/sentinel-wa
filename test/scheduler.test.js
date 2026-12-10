const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "sentinel-scheduler-"));
process.env.SCHEDULER_STORE_FILE = path.join(tempDir, "tasks.json");
process.env.SCHEDULER_MAX_COMPLETED_TASKS = "2";

const scheduler = require("../features/scheduler");
const storeFile = process.env.SCHEDULER_STORE_FILE;

function reset() {
    if (fs.existsSync(storeFile)) fs.unlinkSync(storeFile);
    scheduler.loadTasks();
}

test.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
});

test("adds, cancels, and persists a task", () => {
    reset();
    const id = scheduler.addTask({
        time: Date.now() + 60000,
        task: "sendMessage",
        payload: { to: "8801712345678@s.whatsapp.net", text: "hi" },
        from: "cli",
    });

    assert.equal(scheduler.getTasks(null, { all: true }).length, 1);
    scheduler.cancelTask(id);
    scheduler.loadTasks();

    const [task] = scheduler.getTasks(null, { all: true });
    assert.equal(task.id, id);
    assert.equal(task.cancelled, true);
});

test("updates a repeating task and validates the interval", () => {
    reset();
    const id = scheduler.addTask({
        time: Date.now() + 60000,
        task: "sendMessage",
        payload: { to: "8801712345678@s.whatsapp.net" },
        from: "cli",
        repeat: { minMs: 60000, maxMs: 120000, messages: ["a"], count: 0 },
    });

    const { task, changed } = scheduler.updateTask(
        id,
        {
            minMinutes: 30,
            maxMinutes: 40,
            count: 3,
            messages: ["a", "b"],
        },
        { allowAny: true }
    );

    assert.equal(task.repeat.minMs, 30 * 60000);
    assert.equal(task.repeat.maxMs, 40 * 60000);
    assert.equal(task.repeat.count, 3);
    assert.deepEqual(task.repeat.messages, ["a", "b"]);
    assert.ok(changed.includes("minMinutes"));

    assert.throws(
        () => scheduler.updateTask(id, { minMinutes: 60, maxMinutes: 10 }, { allowAny: true }),
        /maxMinutes must be >= minMinutes/
    );
});

test("completed tasks are pruned while pending tasks are kept", () => {
    reset();
    for (let i = 0; i < 3; i++) {
        const id = scheduler.addTask({
            time: Date.now() + 60000,
            task: "sendMessage",
            payload: { to: "8801712345678@s.whatsapp.net", text: `message ${i}` },
            from: "cli",
        });
        scheduler.markExecuted(id);
    }

    assert.equal(scheduler.getTasks(null, { all: true }).length, 2);

    scheduler.addTask({
        time: Date.now() + 60000,
        task: "sendMessage",
        payload: { to: "8801712345678@s.whatsapp.net", text: "pending" },
        from: "cli",
    });

    assert.equal(scheduler.getTasks(null, { all: true }).length, 3);
});

test("getPendingTasks only returns due, active tasks", () => {
    reset();
    const dueId = scheduler.addTask({
        time: Date.now() - 1000,
        task: "sendMessage",
        payload: { to: "8801712345678@s.whatsapp.net", text: "due" },
        from: "cli",
    });
    scheduler.addTask({
        time: Date.now() + 60000,
        task: "sendMessage",
        payload: { to: "8801712345678@s.whatsapp.net", text: "later" },
        from: "cli",
    });

    const pending = scheduler.getPendingTasks();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].id, dueId);
});
