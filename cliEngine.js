const readline = require("readline");
const fs = require("fs");
const path = require("path");
const config = require("./config");
const { executeFeature, getAllCommands } = require("./utils/featureManager");
const { printBanner, safeLog, setupCLIResizing } = require("./utils/helper");
const { getCurrentMode } = require("./ai_engine/modeManager");
const { generateAssistantResponse, handleApproval } = require("./ai_engine/assistantManager");
const { matchAIPrefix } = require("./utils/aiPrefix");

const HISTORY_FILE =
    config.runtime.historyFile || path.join(__dirname, ".run", "command_history.txt");
fs.mkdirSync(path.dirname(HISTORY_FILE), { recursive: true });

let commandHistory = [];
if (fs.existsSync(HISTORY_FILE)) {
    try {
        commandHistory = fs
            .readFileSync(HISTORY_FILE, "utf-8")
            .split("\n")
            .map((cmd) => cmd.trim())
            .filter((cmd) => cmd.length > 0);
    } catch (e) {
        commandHistory = [];
    }
}

let historyIndex = -1;
let rlInstance = null;

let activeSock = null;
function setActiveSock(sock) {
    activeSock = sock;
}
function getActiveSock() {
    return activeSock;
}

function saveCommandToHistory(command) {
    if (!command) return;
    if (commandHistory.length === 0 || commandHistory[commandHistory.length - 1] !== command) {
        commandHistory.push(command);
        try {
            fs.appendFileSync(HISTORY_FILE, `${command}\n`);
        } catch (error) {
            console.error(`⚠️ [CLI] could not save command history: ${error.message}`);
        }
    }
}

async function handleCLIInput(input, rl, cliSafeLog) {
    const cmdPrefix = config.prefix || ".";

    const cliContext = {
        sock: activeSock,
        isCLI: true,
        isOwner: true,
        safeLog: cliSafeLog,
        reply: null,
        from: null,
        commandName: "ai",
    };

    try {
        const approvalResult = await handleApproval(input, null, cliContext);
        if (approvalResult) {
            if (approvalResult.action === "approved") {
                cliSafeLog(
                    `\x1b[32m✅ Tool executed: *${approvalResult.tool}*\n` +
                        `Result: ${JSON.stringify(approvalResult.result)}\x1b[0m`
                );
            } else if (approvalResult.action === "denied") {
                cliSafeLog(`\x1b[33m❌ Tool cancelled: *${approvalResult.tool}*\x1b[0m`);
            } else {
                cliSafeLog(
                    `\x1b[31m❌ Tool failed: *${approvalResult.tool}*\n${approvalResult.error}\x1b[0m`
                );
            }
            return true;
        }
    } catch (error) {
        cliSafeLog(`\x1b[31m❌ Approval error: ${error.message}\x1b[0m`);
        return true;
    }

    const aiPrefix = matchAIPrefix(input);
    if (aiPrefix) {
        let prompt = input.slice(aiPrefix.length).trim();
        if (!prompt) return true;

        cliSafeLog(`\x1b[36m🤖 Asking AI (${getCurrentMode()})...\x1b[0m`);
        try {
            const result = await generateAssistantResponse({
                from: null,
                prompt,
                context: cliContext,
            });

            let finalText = result.responseText;
            if (!result.needsApproval) {
                const failures = result.results
                    .filter((item) => !item.success)
                    .map((item) => `❌ ${item.tool}: ${item.error}`)
                    .join("\n");
                if (failures) finalText += `\n\n🛠️ Tool errors:\n${failures}`;
            }

            cliSafeLog(
                `\x1b[33m💬 *${config.botName}* _${getCurrentMode()}_\n\n${finalText}\x1b[0m`
            );
        } catch (error) {
            cliSafeLog(`\x1b[31m❌ AI Error: ${error.message}\x1b[0m`);
        }
        return true;
    }

    if (input.startsWith(cmdPrefix)) {
        input = input.substring(cmdPrefix.length).trim();
    } else {
        return false;
    }

    const commandParts = input.split(/\s+/);
    const commandName = commandParts[0].toLowerCase();
    const rawArgs = input.substring(commandParts[0].length).trim();

    const context = {
        sock: activeSock,
        isCLI: true,
        safeLog: cliSafeLog,
        reply: null,
        from: null,
        commandName,
    };

    if (global.botEvents) {
        global.botEvents.emit("cli:input", { commandName, rawArgs, context });
    }

    const executed = await executeFeature(commandName, rawArgs, context);

    if (!executed) {
        cliSafeLog(`\x1b[33m⚠️ Unknown command: ${commandName}\x1b[0m`);
    }
    return true;
}

function initCLI(sock) {
    if (!process.stdin.isTTY) return;

    if (rlInstance) {
        try {
            rlInstance.close();
        } catch (e) {}
    }
    process.stdin.removeAllListeners("keypress");
    process.stdin.removeAllListeners("data");

    printBanner(getCurrentMode());

    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
        prompt: "\x1b[33m~#\x1b[0m ",
        completer: (line) => {
            const cmdPrefix = config.prefix || ".";
            const rawLine = line.startsWith(cmdPrefix) ? line.substring(cmdPrefix.length) : line;
            const allCmdObjects = getAllCommands();
            const commandNames = allCmdObjects.map((c) => c.name);
            const completions = [...commandNames, "exit", "clear"];

            const hits = completions.filter((c) => c.startsWith(rawLine.toLowerCase()));

            if (line.startsWith(cmdPrefix)) {
                return [hits.map((h) => `${cmdPrefix}${h}`), line];
            }
            return [hits.length ? hits : completions, line];
        },
    });

    rlInstance = rl;

    const cliSafeLog = (msg) => safeLog(rl, msg);
    setupCLIResizing(rl);

    process.stdin.on("keypress", (str, key) => {
        if (key && key.name === "up") {
            if (commandHistory.length > 0 && historyIndex < commandHistory.length - 1) {
                historyIndex++;
                const cmd = commandHistory[commandHistory.length - 1 - historyIndex];
                rl.write(null, { ctrl: true, name: "u" });
                rl.write(cmd);
            }
        } else if (key && key.name === "down") {
            if (historyIndex > 0) {
                historyIndex--;
                const cmd = commandHistory[commandHistory.length - 1 - historyIndex];
                rl.write(null, { ctrl: true, name: "u" });
                rl.write(cmd);
            } else if (historyIndex === 0) {
                historyIndex = -1;
                rl.write(null, { ctrl: true, name: "u" });
            }
        }
    });

    rl.prompt();

    rl.on("line", async (line) => {
        let input = line.trim();

        if (input) {
            saveCommandToHistory(input);
            historyIndex = -1;
        }

        if (input === "exit" || input === ".exit" || input === ".quit") {
            cliSafeLog("\x1b[31m👋 Exiting System...\x1b[0m");
            process.kill(process.pid, "SIGTERM");
            return;
        } else if (input === "clear" || input === ".clear") {
            printBanner(getCurrentMode());
            rl.prompt();
            return;
        }

        if (input !== "") {
            await handleCLIInput(input, rl, cliSafeLog);
        }

        rl.prompt();
    });

    rl.on("close", () => process.kill(process.pid, "SIGTERM"));
}

module.exports = { initCLI, setActiveSock, getActiveSock };
