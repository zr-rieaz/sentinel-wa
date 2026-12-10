const fs = require("fs");
const path = require("path");
const config = require("../config");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const instructionsDir = process.env.INSTRUCTIONS_DIR
    ? path.resolve(
          PROJECT_ROOT,
          String(process.env.INSTRUCTIONS_DIR).replace(
              /^~(?=$|\/)/,
              process.env.HOME || process.cwd()
          )
      )
    : path.join(__dirname, "instructions");

const FALLBACK_INSTRUCTION = "You are a helpful, concise AI assistant.";
const MODE_ALIASES = {
    friend: "_friend",
    normal: "_normal",
};

function renderTemplate(content) {
    return content
        .replace(/\{\{OWNER_NAME\}\}/g, config.ownerName)
        .replace(/\{\{BOT_NAME\}\}/g, config.botName);
}

function displayMode(mode) {
    return String(mode || "").replace(/^_/, "");
}

const personalities = Object.create(null);
let DEFAULT_MODE = "";
let CURRENT_MODE = "";
let CACHED_INSTRUCTION = FALLBACK_INSTRUCTION;

function loadAllModes() {
    if (!fs.existsSync(instructionsDir)) {
        try {
            fs.mkdirSync(instructionsDir, { recursive: true });
        } catch (error) {
            console.error(`❌ [MODE] cannot create ${instructionsDir}: ${error.message}`);
        }
        return;
    }

    const files = fs.readdirSync(instructionsDir).sort();
    for (const key of Object.keys(personalities)) delete personalities[key];

    for (const file of files) {
        if (!file.endsWith(".txt")) continue;
        const modeName = path.basename(file, ".txt").toLowerCase();
        const filePath = path.join(instructionsDir, file);
        try {
            const content = renderTemplate(fs.readFileSync(filePath, "utf-8").trim());
            if (content) personalities[modeName] = content;
        } catch (error) {
            console.error(`❌ [MODE LOAD ERROR] ${file}:`, error.message);
        }
    }

    const requestedDefault = String(config.ai.defaultMode || "normal").toLowerCase();
    const preferred = MODE_ALIASES[requestedDefault] || requestedDefault;
    DEFAULT_MODE = personalities[preferred] ? preferred : Object.keys(personalities)[0] || "";

    if (!CURRENT_MODE || !personalities[CURRENT_MODE]) {
        CURRENT_MODE = DEFAULT_MODE;
    }

    CACHED_INSTRUCTION = personalities[CURRENT_MODE] || FALLBACK_INSTRUCTION;
}

loadAllModes();

function getSystemInstruction() {
    return CACHED_INSTRUCTION;
}

function setMode(newMode) {
    loadAllModes();
    const requested = String(newMode || "")
        .trim()
        .toLowerCase();
    const modeKey = MODE_ALIASES[requested] || requested;
    const availableModes = [...new Set(Object.keys(personalities).map(displayMode))];

    if (Object.prototype.hasOwnProperty.call(personalities, modeKey)) {
        CURRENT_MODE = modeKey;
        CACHED_INSTRUCTION = personalities[CURRENT_MODE];
        return {
            success: true,
            mode: displayMode(CURRENT_MODE),
            availableModes,
        };
    }

    return {
        success: false,
        availableModes,
    };
}

function getCurrentMode() {
    return displayMode(CURRENT_MODE || DEFAULT_MODE);
}

module.exports = {
    getSystemInstruction,
    setMode,
    getCurrentMode,
};
