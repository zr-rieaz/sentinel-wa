const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const config = require("../config");

const REQUIRED_NODE_MAJOR = 20;
const isTermux = Boolean(
    process.env.TERMUX_VERSION || String(process.env.PREFIX || "").includes("com.termux")
);

function line(label, value) {
    console.log(`${label.padEnd(22)} ${value}`);
}

function checkWritable(directory) {
    try {
        fs.mkdirSync(directory, { recursive: true });
        fs.accessSync(directory, fs.constants.W_OK);
        return "ok";
    } catch (error) {
        return `not writable (${error.message})`;
    }
}

async function main() {
    const major = Number(process.versions.node.split(".")[0]);
    line("Node", `${process.version} ${major >= REQUIRED_NODE_MAJOR ? "ok" : "TOO OLD"}`);
    line("Platform", `${process.platform} ${process.arch}${isTermux ? " (Termux)" : ""}`);
    line("Project", process.cwd());

    const git = spawnSync("git", ["--version"], { encoding: "utf8" });
    line("git", git.status === 0 ? git.stdout.trim() : "not found (needed for npm install)");

    const envPath = path.join(__dirname, "..", ".env");
    line(".env", fs.existsSync(envPath) ? "present" : "missing (copy .env.example)");
    line(
        "OWNER_NUMBERS",
        config.ownerNumbers.length ? `${config.ownerNumbers.length} configured` : "EMPTY"
    );
    line("AI gateway", config.ai.proxy.baseUrl);
    line(
        "AI API key",
        config.ai.proxy.apiKey || process.env.FREELLMAPI_API_KEY ? "configured" : "not set"
    );
    line("Local vault", `${config.vault.localDir} (${checkWritable(config.vault.localDir)})`);
    line("Runtime dir", checkWritable(path.dirname(config.runtime.lockFile)));

    const creds = path.join(config.sessionPath, "creds.json");
    line("WhatsApp session", fs.existsSync(creds) ? "paired" : "not paired");

    try {
        const apiKey = config.ai.proxy.apiKey || process.env.FREELLMAPI_API_KEY || "";
        const response = await fetch(`${config.ai.proxy.baseUrl.replace(/\/+$/, "")}/models`, {
            headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
            signal: AbortSignal.timeout(4000),
        });
        const health =
            response.status === 401 || response.status === 403
                ? `auth rejected (${response.status})`
                : response.status < 500
                  ? `ok (${response.status})`
                  : `unhealthy (${response.status})`;
        line("Gateway health", health);
    } catch (error) {
        line("Gateway health", `offline (${error.message})`);
    }

    if (major < REQUIRED_NODE_MAJOR) process.exitCode = 1;
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
