const path = require("path");
const fs = require("fs");

require("./utils/loadEnv")();

const PROJECT_ROOT = __dirname;
const BOT_NAME = process.env.BOT_NAME || "Sentinel";

function bool(value, fallback = false) {
    if (value === undefined || value === "") return fallback;
    return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
}

function number(value, fallback) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
}

function integer(value, fallback) {
    const parsed = Math.trunc(Number(value));
    return Number.isFinite(parsed) ? parsed : fallback;
}

function list(value, fallback = []) {
    if (value === undefined || value === "") return fallback;
    return String(value)
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
}

function commandList(value, fallback = null) {
    if (value === undefined || value === "") return fallback;
    try {
        const parsed = JSON.parse(value);
        if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed.map((item) => String(item));
        }
    } catch (error) {}
    return String(value).split(/\s+/).filter(Boolean);
}

function fromRoot(value, fallback) {
    if (value === undefined || value === "") return fallback;
    const expanded = String(value).replace(/^~(?=$|\/)/, process.env.HOME || process.cwd());
    return path.resolve(PROJECT_ROOT, expanded);
}

const HOME = process.env.HOME || process.cwd();
const DEFAULT_DOWNLOAD = fs.existsSync("/sdcard/Download")
    ? "/sdcard/Download"
    : path.join(HOME, "Download");

const DOWNLOAD_DIR = process.env.DOWNLOAD_DIR || DEFAULT_DOWNLOAD;
const EXPORT_VAULT_DIR = fromRoot(
    process.env.VAULT_DIR,
    path.join(DOWNLOAD_DIR, `${BOT_NAME}_vault`)
);
const LOCAL_VAULT_DIR = fromRoot(process.env.LOCAL_VAULT_DIR, path.join(PROJECT_ROOT, "vault"));
const DEFAULT_EXPLORE_PATH = fromRoot(process.env.DEFAULT_EXPLORE_PATH, DOWNLOAD_DIR);

const countryCode =
    String(process.env.DEFAULT_COUNTRY_CODE || "880").replace(/[^0-9]/g, "") || "880";
const ownerNumbers = list(process.env.OWNER_NUMBERS)
    .map((numberValue) => numberValue.replace(/[^0-9]/g, ""))
    .filter(Boolean);

const commandPrefix = process.env.COMMAND_PREFIX || ",";
const aiPrefix = process.env.AI_PREFIX || ",,,";
const aiPrefixes = list(process.env.AI_PREFIXES, [aiPrefix]);

const sessionPath = fromRoot(
    process.env.SESSION_DIR,
    path.join(LOCAL_VAULT_DIR, "account_auth", "baileys_session")
);

const schedulerStoreFile = fromRoot(
    process.env.SCHEDULER_STORE_FILE,
    path.join(PROJECT_ROOT, "scheduler_tasks.json")
);

module.exports = {
    botName: BOT_NAME,
    ownerName: process.env.OWNER_NAME || "Owner",
    ownerNumbers,
    countryCode,
    pairingNumber: String(process.env.PAIRING_NUMBER || process.env.PHONE_NUMBER || "").replace(
        /[^0-9]/g,
        ""
    ),

    keepOnline: bool(process.env.KEEP_ONLINE, false),
    baileysLogLevel: process.env.BAILEYS_LOG_LEVEL || "silent",
    sessionPath,
    reconnectIntervalMs: number(process.env.RECONNECT_INTERVAL_MS, 5000),
    reconnectMaxIntervalMs: number(process.env.RECONNECT_MAX_INTERVAL_MS, 60000),
    pairingCodeReuseMs: integer(process.env.PAIRING_CODE_REUSE_MS, 15 * 60 * 1000),
    maxMsgRetryCount: integer(process.env.MAX_MSG_RETRY_COUNT, 5),

    prefix: commandPrefix,
    aiPrefix,
    aiPrefixes,

    ai: {
        model: process.env.AI_MODEL || "auto",
        requestTimeoutMs: number(process.env.AI_REQUEST_TIMEOUT_MS, 90000),
        quietLogs: bool(process.env.AI_QUIET_LOGS, true),
        maxHistoryPerUser: integer(process.env.AI_MAX_HISTORY, 20),
        maxChats: integer(process.env.AI_MAX_CHATS, 200),
        defaultFallbackMode: process.env.AI_FALLBACK_MODE || "normal",
        defaultMode: process.env.AI_DEFAULT_MODE || "normal",
        resetTrigger: process.env.AI_RESET_TRIGGER || "reset",
        allowPublic: bool(process.env.AI_ALLOW_PUBLIC, false),
        allowedNumbers: list(process.env.AI_ALLOWED_NUMBERS, ownerNumbers)
            .map((numberValue) => String(numberValue).replace(/[^0-9]/g, ""))
            .filter(Boolean),

        proxy: {
            baseUrl: process.env.AI_BASE_URL || "http://127.0.0.1:3001/v1",
            autoStart: bool(process.env.AI_AUTOSTART, false),
            cwd: process.env.AI_GATEWAY_CWD
                ? path.resolve(PROJECT_ROOT, process.env.AI_GATEWAY_CWD)
                : "",
            apiKey: process.env.AI_API_KEY || "",
            command: commandList(process.env.AI_GATEWAY_COMMAND),
            readyTimeoutMs: number(process.env.AI_GATEWAY_READY_TIMEOUT_MS, 60000),
        },
    },

    assistant: {
        requireApproval: bool(process.env.ASSISTANT_REQUIRE_APPROVAL, true),
    },

    send: {
        maxCount: integer(process.env.SEND_MAX_COUNT, 50),
        minDelayMs: integer(process.env.SEND_MIN_DELAY_MS, 100),
    },

    scheduler: {
        enabled: bool(process.env.SCHEDULER_ENABLED, true),
        storeFile: schedulerStoreFile,
        checkIntervalMs: number(process.env.SCHEDULER_CHECK_INTERVAL_MS, 30000),
        maxCompletedTasks: integer(process.env.SCHEDULER_MAX_COMPLETED_TASKS, 500),
    },

    plugins: {
        enabled: bool(process.env.PLUGINS_ENABLED, true),
        dir: fromRoot(process.env.PLUGINS_DIR, path.join(PROJECT_ROOT, "plugins")),
    },

    defaultExplorePath: DEFAULT_EXPLORE_PATH,

    vault: {
        localDir: LOCAL_VAULT_DIR,
        exportDir: EXPORT_VAULT_DIR,
        dirName: process.env.VAULT_DIR_NAME || `${BOT_NAME}_vault`,
        vaultZipName: process.env.VAULT_ZIP_NAME || `${BOT_NAME}_vault_backup.zip`,
        sentMsgCacheLimit: integer(process.env.SENT_MSG_CACHE_LIMIT, 2000),
        vaultLoggerStoreLimit: integer(process.env.VAULT_LOGGER_STORE_LIMIT, 500),
        maxMessagesPerChat: integer(process.env.VAULT_MAX_MESSAGES, 10000),
    },

    runtime: {
        lockFile: fromRoot(
            process.env.LOCK_FILE,
            path.join(PROJECT_ROOT, ".run", "sentinel-wa.lock")
        ),
        controlSocket: fromRoot(
            process.env.CONTROL_SOCKET,
            path.join(PROJECT_ROOT, ".run", "sentinel-wa.sock")
        ),
        historyFile: fromRoot(
            process.env.HISTORY_FILE,
            path.join(PROJECT_ROOT, ".run", "command_history.txt")
        ),
    },
};
