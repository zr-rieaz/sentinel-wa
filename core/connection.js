const pino = require("pino");
const readline = require("readline");
const NodeCache = require("node-cache");
const fs = require("fs");
const path = require("path");
const config = require("../config");
const { loadBaileys } = require("../utils/baileys");
const { initCLI, setActiveSock } = require("../cliEngine");
const {
    handleIncomingMessage,
    extractMessageContent,
    setWaSock,
} = require("../whatsapp_events/messageHandler");
const { matchAIPrefix } = require("../utils/aiPrefix");
const { initializeVault } = require("../utils/vaultHelper");

global.sentMsgCache = global.sentMsgCache || new Map();
const msgCache = global.sentMsgCache;

global.processedMsgIds = global.processedMsgIds || new Set();
const processedMsgIds = global.processedMsgIds;

function getMessageTimestampMs(msg) {
    const ts = msg?.messageTimestamp;
    if (ts === undefined || ts === null) return 0;
    if (typeof ts === "number") return ts * 1000;
    if (typeof ts === "object" && typeof ts.toNumber === "function") {
        try {
            return ts.toNumber() * 1000;
        } catch (e) {
            return 0;
        }
    }
    const parsed = Number(ts);
    return Number.isFinite(parsed) ? parsed * 1000 : 0;
}

function isRecentMessage(msg, windowMs = 60000) {
    const timestampMs = getMessageTimestampMs(msg);
    if (!timestampMs) return true;
    return Date.now() - timestampMs <= windowMs;
}

function markProcessed(msgId) {
    if (!msgId) return false;
    processedMsgIds.add(msgId);
    if (processedMsgIds.size > 5000) {
        processedMsgIds.delete(processedMsgIds.values().next().value);
    }
    return true;
}

function cacheMessage(msg) {
    if (!msg?.key?.id || !msg.message) return;
    const limit = config.vault?.sentMsgCacheLimit || 2000;
    msgCache.set(msg.key.id, msg.message);
    if (msgCache.size > limit) {
        msgCache.delete(msgCache.keys().next().value);
    }
}

function getSessionDirCandidates() {
    return [
        path.resolve(config.sessionPath),
        path.resolve(path.join(__dirname, ".."), "vault/account_auth/baileys_session"),
    ];
}

let waVersionPromise = null;

async function resolveWaVersion() {
    if (!waVersionPromise) {
        waVersionPromise = loadBaileys()
            .then(({ fetchLatestWaWebVersion }) => fetchLatestWaWebVersion({}))
            .then(({ version, isLatest, error }) => {
                if (!Array.isArray(version) || version.length !== 3) {
                    if (error) {
                        console.warn(
                            `\x1b[33m⚠️ [WA] could not resolve the WhatsApp Web version: ${error.message}\x1b[0m`
                        );
                    }
                    return undefined;
                }
                console.log(
                    `\x1b[36mℹ️ [WA] using WhatsApp Web version ${version.join(".")}${
                        isLatest ? "" : " (bundled fallback)"
                    }\x1b[0m`
                );
                return version;
            })
            .catch((error) => {
                console.warn(
                    `\x1b[33m⚠️ [WA] could not resolve the WhatsApp Web version: ${error.message}\x1b[0m`
                );
                return undefined;
            });
    }
    return waVersionPromise;
}

function invalidateWaVersion() {
    waVersionPromise = null;
}

function pairingMetaPath() {
    return path.join(config.sessionPath, "_pairing.json");
}

function readPairingMeta() {
    try {
        return JSON.parse(fs.readFileSync(pairingMetaPath(), "utf8"));
    } catch (error) {
        return null;
    }
}

function savePairingMeta(meta) {
    try {
        fs.mkdirSync(config.sessionPath, { recursive: true });
        fs.writeFileSync(pairingMetaPath(), JSON.stringify(meta, null, 2));
    } catch (error) {
        console.warn(`\x1b[33m⚠️ [WA] could not save pairing metadata: ${error.message}\x1b[0m`);
    }
}

function clearPairingMeta() {
    try {
        fs.unlinkSync(pairingMetaPath());
    } catch (error) {}
}

function printPairingCode(code, validMinutes = null) {
    console.log(
        `\n\x1b[32m🔑 YOUR PAIRING CODE${validMinutes ? " (still valid)" : ""}:\x1b[0m \x1b[1m\x1b[33m${code}\x1b[0m`
    );
    if (validMinutes) {
        console.log(
            `\x1b[36m   Enter it on the phone: WhatsApp -> Linked devices -> Link a device. Keep using this code for about ${validMinutes} more minute(s).\x1b[0m\n`
        );
    } else {
        console.log(
            "\x1b[36m   Enter it on the phone: WhatsApp -> Linked devices -> Link a device (code entry option)\x1b[0m\n"
        );
    }
}

function clearBaileysSession() {
    let removed = 0;
    for (const base of getSessionDirCandidates()) {
        if (!fs.existsSync(base)) continue;
        if (!/session/i.test(path.basename(base))) continue;
        for (const file of fs.readdirSync(base)) {
            if (!file.endsWith(".json")) continue;
            try {
                fs.unlinkSync(path.join(base, file));
                removed++;
            } catch (e) {}
        }
    }
    return removed;
}

function countKeyFiles() {
    let count = 0;
    for (const base of getSessionDirCandidates()) {
        if (!fs.existsSync(base)) continue;
        if (!/session/i.test(path.basename(base))) continue;
        count = Math.max(
            count,
            fs
                .readdirSync(base)
                .filter(
                    (file) =>
                        file.endsWith(".json") && file !== "creds.json" && file !== "_pairing.json"
                ).length
        );
    }
    return count;
}

function askPhoneNumber() {
    if (!process.stdin.isTTY) return Promise.resolve(null);
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    return new Promise((resolve) => {
        rl.question(
            "\n\x1b[36m📱 Enter WhatsApp Phone Number (with country code): \x1b[0m",
            (answer) => {
                rl.close();
                resolve(answer);
            }
        );
    });
}

async function resolvePairingNumber() {
    if (config.pairingNumber) return config.pairingNumber;
    const answer = await askPhoneNumber();
    return String(answer || "").replace(/[^0-9]/g, "");
}

let isCLIInitialized = false;
let restartScheduled = false;
let rememberedPhoneNumber = null;
let reconnectAttempts = 0;
let pairingRecoveryUsed = false;

const pairingCodeReuseMs = Math.max(60000, Number(config.pairingCodeReuseMs) || 15 * 60 * 1000);

function nextReconnectDelay() {
    const base = Math.max(1000, config.reconnectIntervalMs || 5000);
    const max = Math.max(base, config.reconnectMaxIntervalMs || 60000);
    const delay = Math.min(base * 2 ** Math.min(reconnectAttempts, 5), max);
    reconnectAttempts++;
    return delay;
}

function isPairingConfigurationError(error) {
    return /not paired|PAIRING_NUMBER|no phone number/i.test(String(error?.message || ""));
}

function stopForManualAction(message) {
    global.botState = "needs_pairing";
    if (global.botEvents) global.botEvents.emit("bot:fatal", new Error(message));
}

function scheduleReconnect() {
    if (restartScheduled) return;
    restartScheduled = true;
    global.botState = "disconnected";
    setActiveSock(null);
    setWaSock(null);

    const delay = nextReconnectDelay();
    console.warn(`\x1b[33m⏳ [WA] reconnecting in ${Math.round(delay / 1000)}s...\x1b[0m`);
    setTimeout(() => {
        restartScheduled = false;
        startWhatsAppBot().catch((error) => {
            console.error(`❌ [WA] reconnect failed: ${error.message}`);
            if (isPairingConfigurationError(error)) {
                global.botState = "needs_pairing";
                if (global.botEvents) global.botEvents.emit("bot:fatal", error);
                return;
            }
            scheduleReconnect();
        });
    }, delay);
}

async function startWhatsAppBot() {
    restartScheduled = false;
    initializeVault();

    const {
        default: makeWASocket,
        useMultiFileAuthState,
        makeCacheableSignalKeyStore,
        DisconnectReason,
    } = await loadBaileys();

    const { state, saveCreds } = await useMultiFileAuthState(config.sessionPath);

    if (state.creds.registered && countKeyFiles() === 0) {
        console.log(
            "\x1b[36mℹ️ [WA] Session is registered but has no key files yet (freshly paired) — continuing.\x1b[0m"
        );
    }

    const logger = pino({ level: config.baileysLogLevel || "silent" });
    const msgRetryCounterCache = new NodeCache();
    const version = await resolveWaVersion();

    const sock = makeWASocket({
        ...(version ? { version } : {}),
        auth: {
            creds: state.creds,
            keys: makeCacheableSignalKeyStore(state.keys, logger),
        },
        logger,
        msgRetryCounterCache,
        markOnlineOnConnect: config.keepOnline,
        syncFullHistory: false,
        fireInitQueries: false,
        generateHighQualityLinkPreview: false,
        retryRequestDelayMs: 1000,
        maxMsgRetryCount: config.maxMsgRetryCount || 5,
        getMessage: async (key) => {
            if (key?.id && msgCache.has(key.id)) return msgCache.get(key.id);
            return undefined;
        },
    });

    let pairingCodePending = false;

    if (!state.creds.registered) {
        if (!rememberedPhoneNumber) {
            const inputNumber = await resolvePairingNumber();
            rememberedPhoneNumber = String(inputNumber || "").replace(/[^0-9]/g, "");
        }

        if (!rememberedPhoneNumber) {
            throw new Error(
                "WhatsApp is not paired and no phone number is available. " +
                    "Set PAIRING_NUMBER=8801XXXXXXXXX or run the bot in an interactive terminal."
            );
        }

        const meta = readPairingMeta();
        const metaAge = meta ? Date.now() - Number(meta.requestedAt || 0) : Infinity;
        const canReuse =
            Boolean(meta?.code) &&
            meta.phone === rememberedPhoneNumber &&
            metaAge >= 0 &&
            metaAge < pairingCodeReuseMs;

        if (canReuse) {
            printPairingCode(
                meta.code,
                Math.max(1, Math.ceil((pairingCodeReuseMs - metaAge) / 60000))
            );
        } else {
            pairingCodePending = true;
            console.log(
                "\x1b[36mℹ️ [WA] waiting for the WhatsApp connection before requesting a pairing code...\x1b[0m"
            );
        }
    }

    let savePromise = Promise.resolve();
    sock.ev.on("creds.update", () => {
        savePromise = savePromise
            .then(() => saveCreds())
            .catch((error) =>
                console.error(`⚠️ [WA] Failed to save credentials: ${error.message}`)
            );
    });

    async function requestPairingCodeWhenReady() {
        if (state.creds.registered || !pairingCodePending || !rememberedPhoneNumber) return;
        pairingCodePending = false;

        const meta = readPairingMeta();
        const metaAge = meta ? Date.now() - Number(meta.requestedAt || 0) : Infinity;
        const canReuse =
            Boolean(meta?.code) &&
            meta.phone === rememberedPhoneNumber &&
            metaAge >= 0 &&
            metaAge < pairingCodeReuseMs;

        if (canReuse) {
            printPairingCode(
                meta.code,
                Math.max(1, Math.ceil((pairingCodeReuseMs - metaAge) / 60000))
            );
            return;
        }

        try {
            const code = await sock.requestPairingCode(rememberedPhoneNumber);
            savePairingMeta({
                phone: rememberedPhoneNumber,
                code,
                requestedAt: Date.now(),
            });
            printPairingCode(code);
        } catch (error) {
            pairingCodePending = true;
            console.log("\x1b[31m❌ Failed to request pairing code:\x1b[0m", error.message);
        }
    }

    async function handleConnectionUpdate(update) {
        const { connection, lastDisconnect, qr } = update;

        if (qr && !state.creds.registered) {
            requestPairingCodeWhenReady().catch((error) => {
                console.error(`❌ [WA] pairing code request failed: ${error.message}`);
            });
        }

        if (connection === "close") {
            const statusCode = lastDisconnect?.error?.output?.statusCode;
            const reasonData = lastDisconnect?.error?.data;
            const detail = reasonData ? ` ${JSON.stringify(reasonData)}` : "";
            const reasonName =
                Object.entries(DisconnectReason).find(([, value]) => value === statusCode)?.[0] ||
                statusCode;

            console.error(`\x1b[31m🔌 [WA] disconnected (reason: ${reasonName})${detail}\x1b[0m`);

            let shouldReconnect = true;

            if (statusCode === DisconnectReason.loggedOut) {
                const wasRegistered = Boolean(state.creds.registered);
                const removed = clearBaileysSession();
                rememberedPhoneNumber = null;

                if (!wasRegistered && !pairingRecoveryUsed) {
                    pairingRecoveryUsed = true;
                    console.warn(
                        `\x1b[33m⚠️ [WA] the previous pairing session was rejected (${removed} files cleared). ` +
                            "Starting one fresh pairing attempt...\x1b[0m"
                    );
                } else {
                    shouldReconnect = false;
                    stopForManualAction(
                        `WhatsApp logged out the session (${removed} files cleared). Restart the bot to request a new pairing code.`
                    );
                }
            } else if (statusCode === DisconnectReason.badSession) {
                const wasRegistered = Boolean(state.creds.registered);
                const removed = clearBaileysSession();
                rememberedPhoneNumber = null;

                if (!wasRegistered && !pairingRecoveryUsed) {
                    pairingRecoveryUsed = true;
                    console.warn(
                        `\x1b[33m⚠️ [WA] bad session (500): signal keys are corrupt (${removed} files cleared). ` +
                            "Starting one fresh pairing attempt...\x1b[0m"
                    );
                } else {
                    shouldReconnect = false;
                    stopForManualAction(
                        `Bad session (500): signal keys are corrupt (${removed} files cleared). Restart the bot to request a new pairing code.`
                    );
                }
            } else if (statusCode === DisconnectReason.connectionReplaced) {
                shouldReconnect = false;
                stopForManualAction(
                    "Session conflict (440): this WhatsApp account is already connected elsewhere. " +
                        "Close the other bot/WhatsApp Web session, then restart this bot."
                );
            } else if (statusCode === 405) {
                invalidateWaVersion();
                console.warn(
                    "\x1b[33m⚠️ [WA] Connection refused (405): WhatsApp rejected the client version. " +
                        "Refreshing the WhatsApp Web version and retrying. If this repeats, update @whiskeysockets/baileys.\x1b[0m"
                );
            } else if (statusCode === DisconnectReason.restartRequired) {
                console.log(
                    "\x1b[36mℹ️ [WA] restartRequired — normal right after requesting a pairing code.\x1b[0m"
                );
            }

            try {
                if (sock.ws) sock.ws.close();
            } catch (e) {}

            setActiveSock(null);
            setWaSock(null);
            if (shouldReconnect) scheduleReconnect();
            return;
        }

        if (connection === "open") {
            reconnectAttempts = 0;
            pairingRecoveryUsed = false;
            clearPairingMeta();
            console.log("\n\x1b[32m✅ WhatsApp Bot Connected Successfully!\x1b[0m\n");
            global.botState = "connected";
            setActiveSock(sock);
            setWaSock(sock);

            if (!isCLIInitialized) {
                initCLI(sock);
                isCLIInitialized = true;
            }
        }
    }

    sock.ev.on("connection.update", (update) => {
        handleConnectionUpdate(update).catch((error) => {
            console.error(`❌ [WA] connection handler failed: ${error.message}`);
        });
    });

    async function handleUpserts({ messages, type }) {
        const cmdPrefix = config.prefix || ".";

        for (const msg of messages) {
            if (!msg?.key?.id) continue;
            cacheMessage(msg);
            if (processedMsgIds.has(msg.key.id)) continue;

            const { rawText } = extractMessageContent(msg);
            const cleanText = String(rawText || "").replace(
                /^[\s\u200b-\u200f\u202a-\u202e\ufeff]+/,
                ""
            );

            let shouldProcess = false;

            if (type === "notify" && msg.message) {
                shouldProcess = true;
            } else if (type === "append" && msg.message) {
                const aiPrefix = matchAIPrefix(cleanText);
                const isAI = Boolean(aiPrefix && cleanText.slice(aiPrefix.length).trim());
                const isCmd =
                    cleanText.startsWith(cmdPrefix) &&
                    Boolean(cleanText.slice(cmdPrefix.length).trim());
                const isRecentOwnText = Boolean(msg.key.fromMe && cleanText);
                const windowMs = msg.key.fromMe ? 60000 : 10 * 60 * 1000;
                shouldProcess =
                    (isAI || isCmd || isRecentOwnText) && isRecentMessage(msg, windowMs);
            }

            if (!shouldProcess) continue;
            markProcessed(msg.key.id);

            handleIncomingMessage(sock, msg).catch((err) => {
                console.error("❌ [WA] message handler crashed:", err?.message || err);
            });
        }
    }

    sock.ev.on("messages.upsert", (event) => {
        handleUpserts(event).catch((error) => {
            console.error(`❌ [WA] upsert handler failed: ${error.message}`);
        });
    });

    return sock;
}

module.exports = { startWhatsAppBot };
