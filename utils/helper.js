const readline = require("readline");
const config = require("../config");

function printBanner(mode) {
    console.clear();
    const displayName = (config.botName || "SENTINEL").toUpperCase();
    console.log(
        "\x1b[34m%s\x1b[0m",
        `
░█████████ ░█████████     ░█████████  ░██
      ░██  ░██     ░██    ░██     ░██
     ░██   ░██     ░██    ░██     ░██ ░██ ░███████   ░██████   ░█████████
   ░███    ░█████████     ░█████████  ░██░██    ░██       ░██       ░███
  ░██      ░██   ░██      ░██   ░██   ░██░█████████  ░███████     ░███
 ░██       ░██    ░██     ░██    ░██  ░██░██        ░██   ░██   ░███
░█████████ ░██     ░██    ░██     ░██ ░██ ░███████   ░█████░██ ░█████████
 `
    );
    console.log("\x1b[31m%s\x1b[0m", `🤖 ${displayName} CORE ENGINE`);
    console.log(
        "\x1b[32m%s\x1b[0m",
        `● SYSTEM ONLINE | Active AI Mode: [${String(mode).toUpperCase()}]`
    );
    console.log("\x1b[90m%s\x1b[0m", "--------------------------------------------------\n");
}

function safeLog(rl, message) {
    readline.cursorTo(process.stdout, 0);
    readline.clearLine(process.stdout, 0);
    console.log(message);
    if (rl) rl.prompt(true);
}

function setupCLIResizing(rl) {
    process.stdout.on("resize", () => {
        readline.cursorTo(process.stdout, 0);
        readline.clearLine(process.stdout, 0);
        if (rl) rl.prompt(true);
    });
}

module.exports = { printBanner, safeLog, setupCLIResizing };
