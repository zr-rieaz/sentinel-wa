const net = require("net");
const fs = require("fs");
const path = require("path");
const config = require("../config");
const scheduler = require("../features/scheduler");

const MAX_REQUEST_BYTES = 64 * 1024;
const COMMANDS = ["status", "tasks", "help", "stop"];

function summarizeTasks(tasks) {
    const now = Date.now();
    const list = Array.isArray(tasks) ? tasks : [];
    const active = list.filter((t) => !t.executed && !t.cancelled).length;
    const executed = list.filter((t) => t.executed).length;
    const cancelled = list.filter((t) => t.cancelled).length;
    const overdue = list.filter((t) => !t.executed && !t.cancelled && t.time <= now).length;

    return { total: list.length, active, executed, cancelled, overdue };
}

function summarizeTask(t) {
    return {
        id: t.id,
        time: t.time,
        task: t.task,
        repeat: t.repeat || "once",
        executed: Boolean(t.executed),
        cancelled: Boolean(t.cancelled),
    };
}

function buildStatusPayload() {
    const memory = process.memoryUsage();
    const { total, active, executed, cancelled, overdue } = summarizeTasks(
        scheduler.getTasks(null, { all: true })
    );

    return {
        ok: true,
        command: "status",
        pid: process.pid,
        botName: config.botName,
        uptimeSeconds: Math.round(process.uptime()),
        memory: {
            rssKb: Math.round(memory.rss / 1024),
            heapUsedKb: Math.round(memory.heapUsed / 1024),
        },
        whatsapp: global.botState || "unknown",
        ai: {
            configured: Boolean(config.ai?.proxy?.apiKey || process.env.FREELLMAPI_API_KEY),
            autoStart: Boolean(config.ai?.proxy?.autoStart),
            endpoint: config.ai?.proxy?.baseUrl || "",
        },
        scheduler: {
            enabled: Boolean(config.scheduler?.enabled),
            total,
            active,
            executed,
            cancelled,
            overdue,
        },
        runtime: {
            lockFile: config.runtime?.lockFile || "",
            controlSocket: config.runtime?.controlSocket || "",
        },
    };
}

function buildTasksPayload() {
    const tasks = scheduler.getTasks(null, { all: true });
    const summary = summarizeTasks(tasks);

    return {
        ok: true,
        command: "tasks",
        ...summary,
        tasks: tasks.map(summarizeTask),
    };
}

function createControlServer({ getStatus, getTasks, onStop } = {}) {
    return net.createServer((socket) => {
        let buffer = "";
        let answered = false;

        const send = (payload) => {
            if (answered) return;
            answered = true;
            socket.write(`${JSON.stringify(payload)}\n`, () => socket.end());
        };

        socket.setEncoding("utf8");

        socket.on("data", (chunk) => {
            buffer += chunk;
            if (buffer.length > MAX_REQUEST_BYTES) {
                send({ ok: false, error: "request_too_large" });
                return;
            }
            if (!buffer.includes("\n")) return;

            const command = buffer.trim().toLowerCase();
            if (command === "status") {
                try {
                    send(typeof getStatus === "function" ? getStatus() : buildStatusPayload());
                } catch (error) {
                    send({ ok: false, error: "status_failed", message: error.message });
                }
            } else if (command === "tasks") {
                try {
                    send(typeof getTasks === "function" ? getTasks() : buildTasksPayload());
                } catch (error) {
                    send({ ok: false, error: "tasks_failed", message: error.message });
                }
            } else if (command === "help") {
                send({ ok: true, command: "help", commands: COMMANDS });
            } else if (command === "stop") {
                send({ ok: true, command: "stop", stopping: true });
                setImmediate(() => {
                    try {
                        if (typeof onStop === "function") onStop();
                        else process.kill(process.pid, "SIGTERM");
                    } catch (error) {
                        console.error(`❌ [CONTROL] stop failed: ${error.message}`);
                    }
                });
            } else {
                send({
                    ok: false,
                    error: "unknown_command",
                    command,
                    commands: COMMANDS,
                });
            }
        });

        socket.on("error", () => {});
        socket.setTimeout(5000, () => {
            if (!answered) {
                send({ ok: false, error: "request_timeout" });
            } else {
                socket.destroy();
            }
        });
    });
}

function startControlServer({ socketPath, getStatus, getTasks, onStop } = {}) {
    const resolvedPath = path.resolve(socketPath || "");
    if (!resolvedPath || resolvedPath === path.sep) {
        throw new Error("control socket path is not configured");
    }

    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true, mode: 0o700 });
    fs.rmSync(resolvedPath, { force: true });

    const server = createControlServer({ getStatus, getTasks, onStop });

    server.on("close", () => {
        try {
            fs.rmSync(resolvedPath, { force: true });
        } catch (error) {}
    });

    server.listen(resolvedPath, () => {
        try {
            fs.chmodSync(resolvedPath, 0o600);
            console.log(`✅ [CONTROL] listening on ${resolvedPath}`);
        } catch (error) {
            console.warn(`⚠️ [CONTROL] socket chmod failed: ${error.message}`);
        }
    });

    server.on("error", (error) => {
        console.error(`❌ [CONTROL] ${error.message}`);
    });

    return server;
}

module.exports = {
    COMMANDS,
    summarizeTasks,
    summarizeTask,
    buildStatusPayload,
    buildTasksPayload,
    createControlServer,
    startControlServer,
};
