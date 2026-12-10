const { spawn } = require("child_process");
const config = require("../config");

const state = {
    child: null,
    pid: null,
    spawnAttempted: false,
    exitHookRegistered: false,
    lastError: "",
    stdTail: [],
    lastHealthAt: 0,
    stopping: false,
};

function proxyConfig() {
    return config.ai.proxy || {};
}

function baseUrl() {
    const proxy = proxyConfig();
    return (proxy.baseUrl || "http://127.0.0.1:3001/v1").replace(/\/+$/, "");
}

function aiLog(...args) {
    if (config.ai.quietLogs === false) console.log(...args);
}

function resolveApiKey() {
    const cfgKey = String(proxyConfig().apiKey || "").trim();
    if (cfgKey) return { key: cfgKey, source: "config" };
    const envKey = String(process.env.FREELLMAPI_API_KEY || "").trim();
    if (envKey) return { key: envKey, source: "env" };
    return { key: "", source: "none" };
}

function authHeaders() {
    const { key } = resolveApiKey();
    return key ? { Authorization: `Bearer ${key}` } : {};
}

function maskKey(key) {
    const raw = String(key || "");
    return raw.length <= 8 ? "****" : `${raw.slice(0, 8)}…${raw.slice(-4)}`;
}

function authKeyHint() {
    const { key, source } = resolveApiKey();
    if (source === "none") {
        return (
            "Auth error (invalid API key): the bot is not sending any key. " +
            "Set the gateway's unified API key as AI_API_KEY in .env."
        );
    }
    return (
        `Auth error (invalid API key): the bot is sending ${maskKey(key)} (${source}), ` +
        "but the gateway does not recognize it. Copy the correct gateway key into AI_API_KEY."
    );
}

async function isGatewayUp(timeoutMs = 4000) {
    try {
        const res = await fetch(`${baseUrl()}/models`, {
            method: "GET",
            headers: { Accept: "application/json", ...authHeaders() },
            signal: AbortSignal.timeout(timeoutMs),
        });
        state.lastHealthAt = Date.now();
        return res.status < 500;
    } catch (e) {
        return false;
    }
}

function pushTail(line) {
    const value = String(line || "").trim();
    if (!value) return;
    state.stdTail.push(value);
    if (state.stdTail.length > 12) state.stdTail.shift();
}

function registerExitCleanup() {
    if (state.exitHookRegistered) return;
    state.exitHookRegistered = true;
    process.on("exit", stopProxyProcess);
}

function spawnGateway() {
    if (state.child) return state.child;

    state.stopping = false;
    const [cmd, ...args] = proxyConfig().command || ["npx", "freellmapi", "start"];
    const cwd = proxyConfig().cwd || undefined;
    aiLog(`🚀 [AI PROXY] starting gateway: ${cmd} ${args.join(" ")}${cwd ? ` (cwd: ${cwd})` : ""}`);

    try {
        const child = spawn(cmd, args, {
            detached: true,
            stdio: ["ignore", "pipe", "pipe"],
            cwd,
            env: { ...process.env },
        });

        state.child = child;
        state.pid = child.pid;

        child.stdout.on("data", (data) => String(data).split("\n").forEach(pushTail));
        child.stderr.on("data", (data) => String(data).split("\n").forEach(pushTail));

        child.on("error", (error) => {
            state.lastError = `spawn failed: ${error.message}`;
            console.error(`❌ [AI PROXY] ${state.lastError}`);
            state.child = null;
            state.pid = null;
            state.spawnAttempted = false;
        });

        child.on("close", (code) => {
            if (state.stopping) {
                aiLog(`🛑 [AI PROXY] gateway exited (code ${code})`);
            } else {
                console.error(`⚠️ [AI PROXY] gateway process exited unexpectedly (code ${code})`);
                state.spawnAttempted = false;
            }
            state.child = null;
            state.pid = null;
        });

        child.unref();
        registerExitCleanup();
        return child;
    } catch (error) {
        state.lastError = `spawn error: ${error.message}`;
        console.error(`❌ [AI PROXY] ${state.lastError}`);
        return null;
    }
}

function stopProxyProcess() {
    const child = state.child;
    if (!child) return;
    state.stopping = true;
    state.child = null;
    const pid = child.pid;
    try {
        process.kill(-pid, "SIGTERM");
    } catch (e) {
        try {
            child.kill("SIGTERM");
        } catch (e2) {}
    }
    try {
        child.unref();
    } catch (e) {}
    state.pid = null;
    aiLog("🛑 [AI PROXY] gateway stopped");
}

let readyPromise = null;

function ensureProxyReady(timeoutMs) {
    const total = timeoutMs || proxyConfig().readyTimeoutMs || 60000;

    if (readyPromise) return readyPromise;

    readyPromise = (async () => {
        if (await isGatewayUp()) return true;

        if (proxyConfig().autoStart === false) {
            state.lastError = `gateway is not reachable at ${baseUrl()}`;
            return false;
        }

        if (!state.spawnAttempted) {
            state.spawnAttempted = true;
            spawnGateway();
        }

        const deadline = Date.now() + total;
        while (Date.now() < deadline) {
            if (await isGatewayUp()) {
                aiLog(`✅ [AI PROXY] gateway ready at ${baseUrl()}`);
                return true;
            }
            if (
                !state.child &&
                state.spawnAttempted &&
                state.lastError &&
                state.lastError.includes("spawn")
            ) {
                break;
            }
            await new Promise((resolve) => setTimeout(resolve, 1500));
        }

        state.lastError =
            state.lastError ||
            `gateway did not become ready at ${baseUrl()} within ${Math.round(total / 1000)}s`;
        return false;
    })();

    readyPromise.finally(() => {
        readyPromise = null;
    });
    return readyPromise;
}

async function chatCompletionsCreate({ model, messages, temperature, maxTokens }) {
    const timeoutMs = config.ai.requestTimeoutMs || 90000;

    const doCall = async () => {
        const res = await fetch(`${baseUrl()}/chat/completions`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...authHeaders() },
            body: JSON.stringify({
                model: model || config.ai.model || "auto",
                messages,
                temperature: temperature ?? 0.8,
                ...(maxTokens ? { max_tokens: maxTokens } : {}),
            }),
            signal: AbortSignal.timeout(timeoutMs),
        });

        if (!res.ok) {
            const errText = await res.text().catch(() => "");
            const error =
                res.status === 401 || res.status === 403
                    ? new Error(authKeyHint())
                    : new Error(`gateway ${res.status}: ${errText.slice(0, 200)}`);
            if (res.status >= 400 && res.status < 500) error.noRetry = true;
            throw error;
        }

        const data = await res.json();
        const content = data?.choices?.[0]?.message?.content;
        if (typeof content !== "string" || !content.trim()) {
            throw new Error("gateway returned empty response");
        }
        return content.trim();
    };

    try {
        return await doCall();
    } catch (error) {
        if (error.noRetry) throw error;
        return await doCall();
    }
}

async function chatCompletion({ messages, temperature, maxTokens }) {
    const up = await ensureProxyReady();
    if (!up) throw new Error(proxyDownMessage());
    return chatCompletionsCreate({ model: config.ai.model, messages, temperature, maxTokens });
}

function proxyDownMessage() {
    return (
        `AI gateway offline — ${baseUrl()} is not reachable. ` +
        "Start the gateway, or set AI_AUTOSTART=true and AI_GATEWAY_COMMAND in .env." +
        (state.lastError ? ` Detail: ${state.lastError}` : "")
    );
}

function getProxyInfo() {
    const { key, source } = resolveApiKey();
    return {
        baseUrl: baseUrl(),
        pid: state.pid,
        spawnAttempted: state.spawnAttempted,
        autoStart: proxyConfig().autoStart !== false,
        lastError: state.lastError || "",
        stdTail: state.stdTail.slice(-5),
        command: (proxyConfig().command || []).join(" "),
        cwd: proxyConfig().cwd || "",
        lastHealthAt: state.lastHealthAt,
        authSource: source,
        authKeyPreview: key ? maskKey(key) : "",
    };
}

async function listModels() {
    const res = await fetch(`${baseUrl()}/models`, {
        headers: { Accept: "application/json", ...authHeaders() },
        signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
        if (res.status === 401 || res.status === 403) throw new Error(authKeyHint());
        throw new Error(`gateway ${res.status}`);
    }
    const data = await res.json();
    return (data?.data || []).map((model) => model?.id).filter(Boolean);
}

module.exports = {
    chatCompletion,
    chatCompletionsCreate,
    ensureProxyReady,
    isGatewayUp,
    getProxyInfo,
    listModels,
    stopProxyProcess,
    proxyDownMessage,
};
