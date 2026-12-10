const net = require("net");
const config = require("../config");

const VALID = new Set(["status", "tasks", "help", "stop"]);
const command = String(process.argv[2] || "status").toLowerCase();

if (!VALID.has(command)) {
    console.error(`Usage: node scripts/ctl.js <${[...VALID].join("|")}>`);
    process.exit(2);
}

const socketPath = config.runtime.controlSocket;
const socket = net.createConnection(socketPath);
let buffer = "";
let finished = false;

function finish(code, payload) {
    if (finished) return;
    finished = true;
    if (payload !== undefined) {
        if (typeof payload === "string") console.log(payload);
        else console.log(JSON.stringify(payload, null, 2));
    }
    socket.destroy();
    process.exitCode = code;
}

socket.setEncoding("utf8");
socket.setTimeout(5000);

socket.on("connect", () => {
    socket.write(`${command}\n`);
});

socket.on("data", (chunk) => {
    buffer += chunk;
    const newline = buffer.indexOf("\n");
    if (newline === -1) return;

    const raw = buffer.slice(0, newline).trim();
    try {
        finish(0, JSON.parse(raw));
    } catch (error) {
        finish(1, `Invalid response from bot: ${raw}`);
    }
});

socket.on("timeout", () => {
    finish(1, "The bot did not answer within 5s.");
});

socket.on("error", (error) => {
    if (error.code === "ENOENT" || error.code === "ECONNREFUSED") {
        finish(1, "The bot is not running (control socket unavailable).");
        return;
    }
    finish(1, `Control socket error: ${error.message}`);
});

socket.on("close", () => {
    if (!finished) finish(1, "The bot closed the control connection without a response.");
});
