const EventEmitter = require("events");

global.botEvents = new EventEmitter();

const { startWhatsAppBot } = require("./core/connection");
const { startControlServer } = require("./core/control");
const { loadFeatures } = require("./utils/featureManager");
const config = require("./config");
const { acquireProcessLock } = require("./utils/lockFile");
const aiClient = require("./ai_engine/aiClient");
const scheduler = require("./features/scheduler");
const assistantManager = require("./ai_engine/assistantManager");
const toolExecutor = require("./ai_engine/toolExecutor");
const { assistantSendMessage } = require("./whatsapp_events/messageHandler");

require("./whatsapp_events/vaultLogger");

loadFeatures();

if (config.ownerNumbers.length === 0) {
    console.warn("⚠️ [CONFIG] OWNER_NUMBERS is empty — owner-only commands will be rejected.");
    console.warn("   Set OWNER_NUMBERS in .env (comma-separated, digits only).");
}

if (config.ai.allowPublic) {
    console.warn("⚠️ [CONFIG] AI_ALLOW_PUBLIC=true — anyone can chat with the AI.");
    if ((config.ai.allowedNumbers || []).length > 0) {
        console.warn("   AI_ALLOWED_NUMBERS is ignored while public access is enabled.");
    }
}

let processLock = null;
try {
    processLock = acquireProcessLock(config.runtime.lockFile);
} catch (error) {
    console.error(`❌ [LOCK] ${error.message}`);
    process.exit(1);
}

global.botState = "starting";

let controlServer = null;
let shuttingDown = false;

function shutdown(exitCode = 0) {
    if (shuttingDown) return;
    shuttingDown = true;
    global.botState = "stopping";

    try {
        scheduler.stop();
    } catch (error) {
        console.error(`⚠️ [SHUTDOWN] scheduler: ${error.message}`);
    }

    try {
        aiClient.stopProxyProcess();
    } catch (error) {
        console.error(`⚠️ [SHUTDOWN] AI gateway: ${error.message}`);
    }

    try {
        if (controlServer) controlServer.close();
    } catch (error) {}

    processLock?.release();
    setTimeout(() => process.exit(exitCode), 250);
}

process.on("exit", () => processLock?.release());
process.on("SIGTERM", () => shutdown(0));
process.on("SIGINT", () => shutdown(0));
process.on("uncaughtException", (error) => {
    console.error("❌ [FATAL] uncaught exception:", error);
    shutdown(1);
});
process.on("unhandledRejection", (reason) => {
    console.error("❌ [FATAL] unhandled rejection:", reason);
    shutdown(1);
});

global.botEvents.on("bot:fatal", (error) => {
    console.error(`❌ [FATAL] ${error.message}`);
    shutdown(1);
});

try {
    controlServer = startControlServer({
        socketPath: config.runtime.controlSocket,
        onStop: () => shutdown(0),
    });
} catch (error) {
    console.error(`⚠️ [CONTROL] disabled: ${error.message}`);
}

aiClient
    .ensureProxyReady()
    .then((up) => {
        if (!up) {
            console.log("⚠️ [AI] gateway not ready — AI replies will fail until it is reachable.");
            console.log(`   ${aiClient.getProxyInfo().lastError || aiClient.proxyDownMessage()}`);
        }
    })
    .catch((error) => {
        console.error(`⚠️ [AI] gateway check failed: ${error.message}`);
    });

if (config.scheduler.enabled) {
    scheduler.loadTasks();
    scheduler.setExecuteTaskHandler(async (task) => {
        await assistantManager.handleScheduledTask(task);
    });
    scheduler.start();
}

toolExecutor.setupBuiltInTools({
    sendMessageFn: assistantSendMessage,
    schedulerFn: scheduler,
    getContactsFn: null,
});

assistantManager.setSendMessageHandler(assistantSendMessage);

startWhatsAppBot().catch((error) => {
    console.error(`❌ [WA] startup failed: ${error.message}`);
    shutdown(1);
});
