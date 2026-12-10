const fs = require("fs");
const path = require("path");
const config = require("../config");
const { formatJid } = require("../utils/phoneUtils");

const schedulerConfig = config.scheduler || {};
const STORE_FILE = schedulerConfig.storeFile || path.join(__dirname, "../scheduler_tasks.json");
const CHECK_INTERVAL_MS = schedulerConfig.checkIntervalMs || 30000;

let tasks = [];
let taskIndex = new Map();
let timer = null;

function loadTasks() {
    try {
        if (!fs.existsSync(STORE_FILE)) {
            tasks = [];
            saveTasks();
        } else {
            const raw = fs.readFileSync(STORE_FILE, "utf8");
            const parsed = JSON.parse(raw);
            tasks = Array.isArray(parsed) ? parsed : [];
        }
    } catch (e) {
        console.error(`❌ [SCHEDULER] Failed to load tasks: ${e.message}`);
        tasks = [];
    }
    rebuildTaskIndex();
}

function rebuildTaskIndex() {
    taskIndex = new Map(tasks.map((task) => [task.id, task]));
}

function findTask(taskId) {
    return taskIndex.get(String(taskId || ""));
}

function saveTasks() {
    try {
        pruneCompletedTasks();
        const dir = path.dirname(STORE_FILE);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

        const tmp = `${STORE_FILE}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(tasks, null, 2));
        fs.renameSync(tmp, STORE_FILE);
    } catch (e) {
        console.error(`❌ [SCHEDULER] Failed to save tasks: ${e.message}`);
    }
}

function pruneCompletedTasks() {
    const maxCompleted = config.scheduler?.maxCompletedTasks || 0;
    if (maxCompleted <= 0) return;

    const finished = tasks
        .filter((task) => task.executed || task.cancelled)
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    if (finished.length <= maxCompleted) return;

    const remove = new Set(
        finished.slice(0, finished.length - maxCompleted).map((task) => task.id)
    );
    tasks = tasks.filter((task) => !remove.has(task.id));
    rebuildTaskIndex();
}

function generateId() {
    return `task_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeRepeat(repeat) {
    if (!repeat || typeof repeat !== "object") return null;

    const minMs = Math.max(60 * 1000, Number(repeat.minMs) || 65 * 60 * 1000);
    const maxMs = Math.max(minMs, Number(repeat.maxMs) || 80 * 60 * 1000);
    const messages = Array.isArray(repeat.messages)
        ? repeat.messages.map((message) => String(message)).filter(Boolean)
        : [];
    const count =
        Number.isFinite(Number(repeat.count)) && Number(repeat.count) > 0
            ? Math.floor(Number(repeat.count))
            : 0;

    return { minMs, maxMs, messages, count, sent: 0 };
}

function randomDelayMs(minMs, maxMs) {
    return Math.floor(minMs + Math.random() * (maxMs - minMs + 1));
}

function nextRepeatTime(repeat) {
    return Date.now() + randomDelayMs(repeat.minMs, repeat.maxMs);
}

function addTask({ time, task, payload, from, repeat }) {
    const timeMs = new Date(time).getTime();
    if (!Number.isFinite(timeMs)) {
        throw new Error(`Invalid task time: ${time}`);
    }

    const taskObj = {
        id: generateId(),
        time: timeMs,
        task,
        payload: payload || {},
        from,
        createdAt: Date.now(),
        executed: false,
        cancelled: false,
    };

    const repeatConfig = normalizeRepeat(repeat);
    if (repeatConfig) taskObj.repeat = repeatConfig;

    tasks.push(taskObj);
    taskIndex.set(taskObj.id, taskObj);
    saveTasks();
    return taskObj.id;
}

function cancelTask(taskId, from) {
    const task = findTask(taskId);
    if (!task) throw new Error("Task not found");
    if (from && task.from !== from) throw new Error("Not authorized to cancel this task");
    task.cancelled = true;
    saveTasks();
    return true;
}

function normalizeMessageList(value) {
    if (Array.isArray(value)) {
        return value.map((message) => String(message).trim()).filter(Boolean);
    }
    if (typeof value === "string") {
        return value
            .split(/[|\n]+/)
            .map((message) => message.trim())
            .filter(Boolean);
    }
    return [];
}

function updateTask(taskId, updates = {}, { from, allowAny = false } = {}) {
    const task = findTask(taskId);
    if (!task) throw new Error("Task not found");
    if (!allowAny && from && task.from !== from) {
        throw new Error("Not authorized to update this task");
    }

    const changed = [];
    const payload = { ...(task.payload || {}) };
    let repeat = task.repeat ? { ...task.repeat } : null;

    if (updates.to !== undefined) {
        const target = formatJid(String(updates.to).trim());
        if (!target) throw new Error("Invalid target number");
        payload.to = target;
        changed.push("target");
    }

    if (updates.text !== undefined) {
        payload.text = String(updates.text);
        changed.push("text");
    }

    if (updates.messages !== undefined) {
        if (!repeat) throw new Error("This task is not a repeating task");
        const messages = normalizeMessageList(updates.messages);
        if (messages.length === 0) throw new Error("messages cannot be empty");
        repeat.messages = messages;
        changed.push("messages");
    }

    const minMinutes = updates.minMinutes !== undefined ? Number(updates.minMinutes) : undefined;
    const maxMinutes = updates.maxMinutes !== undefined ? Number(updates.maxMinutes) : undefined;
    if (minMinutes !== undefined || maxMinutes !== undefined) {
        if (!repeat) throw new Error("This task is not a repeating task");
        if (minMinutes !== undefined) {
            if (!Number.isFinite(minMinutes) || minMinutes <= 0)
                throw new Error("minMinutes must be > 0");
            repeat.minMs = minMinutes * 60000;
            changed.push("minMinutes");
        }
        if (maxMinutes !== undefined) {
            if (!Number.isFinite(maxMinutes) || maxMinutes <= 0)
                throw new Error("maxMinutes must be > 0");
            repeat.maxMs = maxMinutes * 60000;
            changed.push("maxMinutes");
        }
        if (repeat.maxMs < repeat.minMs) throw new Error("maxMinutes must be >= minMinutes");
    }

    if (updates.count !== undefined) {
        if (!repeat) throw new Error("This task is not a repeating task");
        const count = Number(updates.count);
        if (!Number.isFinite(count) || count < 0)
            throw new Error("count must be >= 0 (0 = unlimited)");
        repeat.count = Math.floor(count);
        repeat.sent = 0;
        changed.push("count");
    }

    if (updates.nextInMinutes !== undefined) {
        const minutes = Number(updates.nextInMinutes);
        if (!Number.isFinite(minutes) || minutes <= 0) throw new Error("nextInMinutes must be > 0");
        task.time = Date.now() + minutes * 60000;
        task.executed = false;
        task.cancelled = false;
        changed.push("nextRun");
    }

    if (updates.time !== undefined) {
        const timeMs = new Date(updates.time).getTime();
        if (!Number.isFinite(timeMs)) throw new Error(`Invalid task time: ${updates.time}`);
        task.time = timeMs;
        task.executed = false;
        task.cancelled = false;
        changed.push("time");
    }

    if (changed.length === 0) throw new Error("No update fields provided");

    task.payload = payload;
    if (repeat) task.repeat = repeat;
    saveTasks();
    return { task, changed };
}

function getTasks(from, { all = false } = {}) {
    if (all || !from) return [...tasks];
    return tasks.filter((t) => t.from === from);
}

function getPendingTasks() {
    const now = Date.now();
    return tasks.filter((t) => !t.executed && !t.cancelled && t.time <= now);
}

function markExecuted(taskId) {
    const task = findTask(taskId);
    if (task) {
        task.executed = true;
        saveTasks();
    }
}

let executeTaskFn = null;

function setExecuteTaskHandler(fn) {
    executeTaskFn = fn;
}

let isRunning = false;
let bootTimer = null;

async function runPendingTasks() {
    if (!executeTaskFn || isRunning) return;
    isRunning = true;

    try {
        const pending = getPendingTasks();
        for (const task of pending) {
            try {
                let runTask = task;
                if (task.repeat && task.repeat.messages.length > 0) {
                    const text =
                        task.repeat.messages[
                            Math.floor(Math.random() * task.repeat.messages.length)
                        ];
                    runTask = { ...task, payload: { ...task.payload, text } };
                }

                await executeTaskFn(runTask);

                task.retryCount = 0;
                if (task.repeat && !task.cancelled) {
                    task.repeat.sent = (task.repeat.sent || 0) + 1;
                    if (task.repeat.count > 0 && task.repeat.sent >= task.repeat.count) {
                        task.executed = true;
                    } else {
                        task.time = nextRepeatTime(task.repeat);
                    }
                } else {
                    task.executed = true;
                }
            } catch (e) {
                task.retryCount = (task.retryCount || 0) + 1;
                const maxRetries = 5;
                if (task.retryCount < maxRetries) {
                    task.time = Date.now() + 30000;
                    console.error(
                        `❌ [SCHEDULER] Task failed (${task.id}), retry ` +
                            `${task.retryCount}/${maxRetries} in 30s: ${e.message}`
                    );
                } else {
                    console.error(
                        `❌ [SCHEDULER] Task failed (${task.id}) ${maxRetries} times, ` +
                            `skipping this run: ${e.message}`
                    );
                    task.retryCount = 0;
                    if (task.repeat && !task.cancelled) {
                        task.repeat.sent = (task.repeat.sent || 0) + 1;
                        if (task.repeat.count > 0 && task.repeat.sent >= task.repeat.count) {
                            task.executed = true;
                        } else {
                            task.time = nextRepeatTime(task.repeat);
                        }
                    } else {
                        task.executed = true;
                    }
                }
            } finally {
                saveTasks();
            }
        }
    } finally {
        isRunning = false;
    }
}

function start() {
    if (timer) return;
    timer = setInterval(runPendingTasks, CHECK_INTERVAL_MS);
    bootTimer = setTimeout(runPendingTasks, 2000);
    console.log(`✅ [SCHEDULER] started (interval: ${CHECK_INTERVAL_MS}ms)`);
}

function stop() {
    if (timer) {
        clearInterval(timer);
        timer = null;
    }
    if (bootTimer) {
        clearTimeout(bootTimer);
        bootTimer = null;
    }
}

module.exports = {
    name: "scheduler",
    aliases: ["schedule", "tasks", "canceltask", "task"],
    description: "Manage scheduled tasks (usage: schedule <add|list|update|cancel> ...)",

    ownerOnly: true,
    isWA: true,
    isCLI: true,

    async execute(rawArgs, context) {
        const { isCLI, safeLog, reply } = context;
        const out = (text) => (isCLI ? safeLog(text) : reply(text));

        const args = String(rawArgs || "")
            .trim()
            .split(/\s+(.+)?/s);
        const subCommand = args[0]?.toLowerCase();

        if (subCommand === "add" || subCommand === "set") {
            const rest = args.slice(1).join(" ").trim();
            const parts = rest.match(/(\S+)\s+(\S+)\s+(.*)/s);
            if (!parts) {
                await out("❌ Usage: schedule add <YYYY-MM-DDTHH:MM> <taskName> <payload>");
                return;
            }
            const [, time, taskName, rawPayload] = parts;
            const payload = rawPayload.trim();
            try {
                let taskPayload = { text: payload };
                if (taskName.toLowerCase() === "sendmessage") {
                    const [toRaw, ...textParts] = payload.split(/\s+/);
                    taskPayload = { to: formatJid(toRaw), text: textParts.join(" ").trim() };
                    if (!taskPayload.text) throw new Error("sendMessage requires a message text");
                }
                const id = addTask({
                    time,
                    task: taskName,
                    payload: taskPayload,
                    from: context.from || "cli",
                });
                await out(`✅ Task scheduled: ${id}\nTime: ${time}\nTask: ${taskName}`);
            } catch (e) {
                await out(`❌ Failed: ${e.message}`);
            }
            return;
        }

        if (subCommand === "repeat" || subCommand === "random") {
            const rest = args
                .slice(1)
                .join(" ")
                .trim()
                .replace(/[<>]/g, " ")
                .replace(/\s+/g, " ")
                .trim();
            const parts = rest.match(/(\S+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)/s);
            if (!parts) {
                await out(
                    "❌ Usage: schedule repeat <to> <minMinutes> <maxMinutes> <count|0> <msg1|msg2|...>\n" +
                        "Example: schedule repeat 8801XXXXXXXXX 30 50 0 jaan|sona|miss you|😘"
                );
                return;
            }
            const [, toRaw, minRaw, maxRaw, countRaw, messageList] = parts;
            const minMinutes = Number(minRaw);
            const maxMinutes = Number(maxRaw);
            const countDigits = countRaw.replace(/[^0-9]/g, "");
            const count = countDigits ? Number(countDigits) : 0;
            const messages = messageList
                .split("|")
                .map((message) => message.trim())
                .filter(Boolean);

            if (messages.length === 0 || minMinutes <= 0 || maxMinutes < minMinutes) {
                await out("❌ Invalid repeat schedule.");
                return;
            }

            try {
                const firstDelay = minMinutes + Math.random() * (maxMinutes - minMinutes);
                const id = addTask({
                    time: Date.now() + firstDelay * 60000,
                    task: "sendMessage",
                    payload: {
                        to: formatJid(toRaw),
                        text: messages.length === 1 ? messages[0] : undefined,
                    },
                    from: context.from || "cli",
                    repeat: {
                        minMs: minMinutes * 60000,
                        maxMs: maxMinutes * 60000,
                        messages,
                        count,
                    },
                });
                await out(
                    `✅ Repeating message scheduled: ${id}\n` +
                        `To: ${formatJid(toRaw)}\n` +
                        `Every: ${minMinutes}-${maxMinutes} min\n` +
                        `Messages: ${messages.length} (${count ? `count ${count}` : "unlimited"})`
                );
            } catch (e) {
                await out(`❌ Failed: ${e.message}`);
            }
            return;
        }

        if (subCommand === "list" || subCommand === "ls") {
            const list = getTasks();
            if (list.length === 0) {
                await out("📋 No scheduled tasks.");
                return;
            }
            const text = list
                .map((t) => {
                    const status = t.cancelled
                        ? "❌ cancelled"
                        : t.executed
                          ? "✅ done"
                          : `⏳ pending (${new Date(t.time).toLocaleString()})`;
                    let repeatLine = "";
                    if (t.repeat) {
                        const min = Math.round(t.repeat.minMs / 60000);
                        const max = Math.round(t.repeat.maxMs / 60000);
                        const sent = t.repeat.sent || 0;
                        const total = t.repeat.count > 0 ? `/ ${t.repeat.count}` : "(unlimited)";
                        repeatLine = `\n  Repeat: every ${min}-${max} min, sent ${sent} ${total}`;
                    }
                    const source = t.from === "cli" ? "CLI" : t.from ? "WhatsApp" : "unknown";
                    return `• ${t.id}\n  Time: ${new Date(t.time).toLocaleString()}\n  Task: ${t.task}${repeatLine}\n  Source: ${source}\n  Status: ${status}`;
                })
                .join("\n\n");
            await out(`📋 *Scheduled tasks:*\n\n${text}`);
            return;
        }

        if (subCommand === "cancel" || subCommand === "rm") {
            const taskId = args[1];
            if (!taskId) {
                await out("❌ Usage: schedule cancel <taskId>");
                return;
            }
            try {
                await cancelTask(taskId);
                await out(`✅ Task cancelled: ${taskId}`);
            } catch (e) {
                await out(`❌ ${e.message}`);
            }
            return;
        }

        if (subCommand === "update" || subCommand === "edit") {
            const rest = args.slice(1).join(" ").trim();
            const match = rest.match(/^(\S+)\s+([\s\S]+)$/);
            if (!match) {
                await out(
                    "❌ Usage: schedule update <taskId> key=value ...\n" +
                        "Keys: to=, min=, max=, count=, messages=a|b, next=10, time=ISO, text=..."
                );
                return;
            }

            const [, taskId, kvText] = match;
            const updates = {};
            const pairRegex = /([a-zA-Z]+)=("[^"]*"|[\s\S]*?)(?=\s+[a-zA-Z]+=|$)/g;
            let pairMatch;
            while ((pairMatch = pairRegex.exec(kvText)) !== null) {
                const key = pairMatch[1].toLowerCase();
                const cleanPair = pairMatch[2].trim();
                const rawValue = cleanPair.replace(/^"|"$/g, "");
                if (key === "to") updates.to = rawValue;
                else if (key === "min" || key === "minminutes")
                    updates.minMinutes = Number(rawValue);
                else if (key === "max" || key === "maxminutes")
                    updates.maxMinutes = Number(rawValue);
                else if (key === "count") updates.count = Number(rawValue);
                else if (key === "messages" || key === "msg") updates.messages = rawValue;
                else if (key === "next" || key === "nextinminutes")
                    updates.nextInMinutes = Number(rawValue);
                else if (key === "time") updates.time = rawValue;
                else if (key === "text") updates.text = rawValue;
            }

            try {
                const { task, changed } = updateTask(taskId, updates, {
                    allowAny: Boolean(context.isOwner),
                    from: context.from,
                });
                await out(
                    `✅ Task updated: ${task.id}\n` +
                        `Changed: ${changed.join(", ")}\n` +
                        `Next run: ${new Date(task.time).toLocaleString()}`
                );
            } catch (e) {
                await out(`❌ ${e.message}`);
            }
            return;
        }

        const helpText = `🤖 *Scheduler Help*

Usage:
• schedule add <YYYY-MM-DDTHH:MM> sendMessage <to> <text>
• schedule repeat <to> <minMinutes> <maxMinutes> <count|0> <msg1|msg2|...>
• schedule list
• schedule update <taskId> key=value ...
• schedule cancel <taskId>

Update keys:
• to=8801XXXXXXXXX
• min=30 max=50 count=0
• messages=jaan|sona|miss you
• next=10  (minutes from now)

Examples:
• schedule add 2025-10-25T19:00:00 sendMessage 8801XXXXXXXXX "Reminder: 7 PM"
• schedule repeat 8801XXXXXXXXX 65 80 0 😀|😎|✨
• schedule update task_123 min=30 max=50 count=0`;
        await out(helpText);
    },
};

module.exports.loadTasks = loadTasks;
module.exports.saveTasks = saveTasks;
module.exports.addTask = addTask;
module.exports.updateTask = updateTask;
module.exports.cancelTask = cancelTask;
module.exports.getTasks = getTasks;
module.exports.getPendingTasks = getPendingTasks;
module.exports.markExecuted = markExecuted;
module.exports.setExecuteTaskHandler = setExecuteTaskHandler;
module.exports.start = start;
module.exports.stop = stop;
module.exports.runPendingTasks = runPendingTasks;
