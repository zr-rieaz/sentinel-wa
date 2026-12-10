const fs = require("fs");
const path = require("path");
const config = require("../config");
const { isOwnerContext } = require("./access");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const CORE_DIR = path.join(PROJECT_ROOT, "features");
const PLUGIN_DIR = config.plugins?.dir || path.join(PROJECT_ROOT, "plugins");

const commands = new Map();
const aliases = new Map();
const featureSources = new Map();

function toSourcePath(absPath) {
    return path.relative(PROJECT_ROOT, absPath).split(path.sep).join("/");
}

function removeFeature(name) {
    commands.delete(name);
    featureSources.delete(name);
    for (const [alias, target] of aliases.entries()) {
        if (target === name) aliases.delete(alias);
    }
}

function registerFeature(feature, sourcePath) {
    if (!feature?.name || typeof feature.execute !== "function") return false;

    const name = String(feature.name).toLowerCase();
    if (commands.has(name)) {
        console.warn(`⚠️ [FEATURES] "${name}" is redefined by ${sourcePath}`);
        removeFeature(name);
    }

    commands.set(name, feature);
    featureSources.set(name, sourcePath);

    if (Array.isArray(feature.aliases)) {
        for (const alias of feature.aliases) {
            if (alias) aliases.set(String(alias).toLowerCase(), name);
        }
    }
    return true;
}

function ensureCommandListener() {
    if (global.botEvents && !global.botEvents.listenerCount("command:execute")) {
        global.botEvents.on("command:execute", async ({ commandName, rawArgs, context }) => {
            try {
                await executeFeature(commandName, rawArgs, context);
            } catch (err) {
                console.error("❌ command:execute crashed:", err?.message || err);
            }
        });
    }
}

function loadFeatureDirectory(directory) {
    if (!fs.existsSync(directory)) return 0;

    const files = fs
        .readdirSync(directory)
        .filter((file) => file.endsWith(".js"))
        .sort();
    let loaded = 0;

    for (const file of files) {
        const absPath = path.join(directory, file);
        try {
            const feature = require(absPath);
            if (registerFeature(feature, toSourcePath(absPath))) loaded++;
        } catch (error) {
            console.error(`Error loading feature ${file}:`, error.message);
        }
    }
    return loaded;
}

function loadFeatures() {
    commands.clear();
    aliases.clear();
    featureSources.clear();

    loadFeatureDirectory(CORE_DIR);
    if (config.plugins?.enabled) loadFeatureDirectory(PLUGIN_DIR);

    ensureCommandListener();
}

function reloadFeature(relativePath) {
    const absPath = path.resolve(PROJECT_ROOT, relativePath);
    const parent = path.dirname(absPath);
    const allowed =
        parent === CORE_DIR || (config.plugins?.enabled && parent === path.resolve(PLUGIN_DIR));

    if (!allowed) {
        throw new Error("Only files directly under features/ or plugins/ can be hot-reloaded");
    }

    const file = path.basename(absPath);
    if (!file.endsWith(".js")) throw new Error("Feature files must end with .js");
    if (parent === CORE_DIR && file === "scheduler.js") {
        return { reloaded: false, restartRequired: true };
    }

    delete require.cache[require.resolve(absPath)];
    const feature = require(absPath);

    const sourcePath = toSourcePath(absPath);
    for (const [name, source] of featureSources.entries()) {
        if (source === sourcePath) removeFeature(name);
    }

    if (!registerFeature(feature, sourcePath)) {
        throw new Error("Feature must export a name and an execute function");
    }

    ensureCommandListener();
    return { reloaded: true, restartRequired: false };
}

async function safeReply(context, text) {
    try {
        if (typeof context.reply === "function") await context.reply(text);
        return true;
    } catch (err) {
        console.error("❌ [WA] reply send failed:", err?.message || err);
        return false;
    }
}

async function executeFeature(commandName, rawArgs, context = {}) {
    if (!commandName) return false;

    const cleanCmdName = String(commandName).toLowerCase();
    const targetName = aliases.get(cleanCmdName) || cleanCmdName;
    const command = commands.get(targetName);

    if (!command) return false;

    context.commandName = cleanCmdName;

    const isCLI = Boolean(context.isCLI);
    const isWA = !isCLI;

    const allowWA = command.isWA !== undefined ? Boolean(command.isWA) : true;
    if (isWA && !allowWA) {
        await safeReply(context, "❌ This command is disabled on WhatsApp.");
        return false;
    }

    const allowCLI = command.isCLI !== undefined ? Boolean(command.isCLI) : true;
    if (isCLI && !allowCLI) {
        if (typeof context.safeLog === "function") {
            context.safeLog("\x1b[31m❌ This command is disabled in CLI.\x1b[0m");
        }
        return false;
    }

    if (command.needsSock && !context.sock) {
        const warn =
            "⚠️ Bot is offline (reconnecting...) — this command needs a live WhatsApp connection. It will work again after reconnect.";
        if (typeof context.safeLog === "function") context.safeLog(`\x1b[33m${warn}\x1b[0m`);
        else await safeReply(context, warn);
        return false;
    }

    const isOwner = isOwnerContext(context);

    const isOwnerRequired = command.ownerOnly !== undefined ? Boolean(command.ownerOnly) : false;
    if (isOwnerRequired && !isOwner) {
        await safeReply(context, "❌ Access Denied: This command is restricted to the Owner.");
        return false;
    }

    context.isOwner = isOwner;
    context.isWA = isWA;

    try {
        await command.execute(rawArgs, context);
        return true;
    } catch (err) {
        console.error(`Error executing command '${commandName}':`, err);
        await safeReply(context, `❌ Internal Error: Failed to execute command '${commandName}'.`);
    }
    return false;
}

function getAllCommands() {
    const list = [];
    for (const command of commands.values()) {
        list.push({
            name: command.name,
            aliases: command.aliases || [],
            description: command.description || "No description provided",
        });
    }
    return list;
}

module.exports = { loadFeatures, reloadFeature, executeFeature, getAllCommands };
