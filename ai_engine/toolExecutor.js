const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const config = require("../config");
const { formatJid } = require("../utils/phoneUtils");
const { isOwnerContext } = require("../utils/access");

const assistantConfig = config.assistant || {};
const requireApproval = assistantConfig.requireApproval !== false;

const PROJECT_ROOT = path.resolve(__dirname, "..");
const EDITABLE_DIRS = new Set([
    "features",
    "plugins",
    "ai_engine",
    "utils",
    "whatsapp_events",
    "core",
]);
const READABLE_ROOT_FILES = new Set(["package.json", "index.js", "config.js"]);
const APPROVAL_TTL_MS = 5 * 60 * 1000;
const MAX_FILE_BYTES = 300 * 1024;
const MAX_BACKUPS = 3;

const pendingApprovals = new Map();

const toolRegistry = new Map();

function registerTool(name, handler) {
    if (toolRegistry.has(name)) {
        console.warn(`⚠️ [TOOL] Tool "${name}" already registered, overwriting`);
    }
    toolRegistry.set(name, handler);
    return true;
}

function getAvailableTools() {
    return Array.from(toolRegistry.keys());
}

const BLOCK_TOOL_CALL = /<TOOL_CALL\s+name="([^"]+)"\s*>([\s\S]*?)<\/TOOL_CALL>/g;

function decodeXmlEntities(value) {
    return String(value)
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&amp;/g, "&");
}

function coerceNativeArgs(name, rawArgs) {
    const args = {};

    for (const [key, rawValue] of Object.entries(rawArgs)) {
        const value = String(rawValue);

        if (
            [
                "minMinutes",
                "maxMinutes",
                "count",
                "startInMinutes",
                "startAfterMinutes",
                "nextInMinutes",
            ].includes(key)
        ) {
            const num = Number(value.trim());
            args[key] = Number.isFinite(num) ? num : value.trim();
            continue;
        }

        if (key === "messages") {
            const items = Array.isArray(rawValue) ? rawValue : [value];
            const messages = [];
            for (const item of items) {
                const text = String(item).trim();
                try {
                    const parsed = JSON.parse(text);
                    if (Array.isArray(parsed)) {
                        messages.push(...parsed.map((message) => String(message)));
                    } else {
                        messages.push(
                            ...text
                                .split(/[,،\n]+/)
                                .map((part) => part.trim())
                                .filter(Boolean)
                        );
                    }
                } catch (e) {
                    messages.push(
                        ...text
                            .split(/[,،\n]+/)
                            .map((part) => part.trim())
                            .filter(Boolean)
                    );
                }
            }
            args[key] = messages;
            continue;
        }

        if (key === "payload" || key === "args") {
            try {
                args[key] = JSON.parse(value);
            } catch (e) {
                args[key] = value.trim();
            }
            continue;
        }

        if (key === "content") {
            args[key] = value.replace(/^\r?\n/, "").replace(/\r?\n$/, "");
            continue;
        }

        args[key] = value.trim();
    }

    return args;
}

function parseNativeParameters(body) {
    const rawArgs = {};
    const parameterRegex = /<parameter\s+name="([^"]+)"\s*>([\s\S]*?)<\/parameter>/gi;
    let match;

    while ((match = parameterRegex.exec(body)) !== null) {
        const key = match[1];
        const value = decodeXmlEntities(match[2]);

        if (key === "messages" && rawArgs.messages !== undefined) {
            rawArgs.messages = [].concat(rawArgs.messages, value);
        } else {
            rawArgs[key] = value;
        }
    }

    return rawArgs;
}

function parseKeyValueBlock(body) {
    const args = {};
    let currentKey = null;

    for (const line of String(body).split(/\r?\n/)) {
        const match = line.match(/^\s*([A-Za-z0-9_]+)\s*:\s*(.*)$/);
        if (match) {
            currentKey = match[1];
            args[currentKey] = match[2];
        } else if (currentKey) {
            args[currentKey] += `\n${line}`;
        }
    }

    return args;
}

function parsePathContentBlock(body) {
    const header = String(body).split(/\r?\n[ \t]*content[ \t]*:/i)[0];
    const pathMatch = header.match(/^[ \t]*path[ \t]*:[ \t]*(.+)$/m);
    const contentMatch = String(body).match(/^[ \t]*content[ \t]*:[ \t]*\r?\n?([\s\S]*)$/im);
    if (!pathMatch || !contentMatch) return null;

    return {
        path: pathMatch[1].trim(),
        content: contentMatch[1].replace(/\r?\n$/, ""),
    };
}

function parseAttributeCalls(text, calls) {
    const openRegex = /<TOOL_CALL\s+name="([^"]+)"\s+args=/g;
    let match;

    while ((match = openRegex.exec(text)) !== null) {
        const quote = text[openRegex.lastIndex];
        if (quote !== "'" && quote !== '"') continue;

        const start = openRegex.lastIndex + 1;
        let search = start;

        while (search < text.length) {
            const end = text.indexOf(quote, search);
            if (end === -1) break;

            const tail = text.slice(end + 1).match(/^\s*\/?>/);
            if (tail) {
                try {
                    const args = JSON.parse(text.slice(start, end));
                    calls.push({
                        name: match[1],
                        args,
                        raw: text.slice(match.index, end + 1 + tail[0].length),
                    });
                    openRegex.lastIndex = end + 1 + tail[0].length;
                    break;
                } catch (error) {
                    search = end + 1;
                    continue;
                }
            }
            search = end + 1;
        }
    }
}

function parseToolCalls(text) {
    const calls = [];
    if (!text || typeof text !== "string") return calls;

    const blockRegex = new RegExp(BLOCK_TOOL_CALL.source, "g");
    let blockMatch;
    while ((blockMatch = blockRegex.exec(text)) !== null) {
        const name = blockMatch[1];
        const body = blockMatch[2].trim();
        let args = null;

        if (name === "writeProjectFile") {
            const header = body.split("<<<CONTENT>>>")[0];
            const pathMatch = header.match(/^\s*path\s*:\s*(.+)$/m);
            const contentMatch = body.match(/<<<CONTENT>>>\r?\n?([\s\S]*)<<<END_CONTENT>>>/);
            if (pathMatch && contentMatch) {
                args = {
                    path: pathMatch[1].trim(),
                    content: contentMatch[1],
                };
            }

            if (!args) args = parsePathContentBlock(body);
        }

        if (!args) {
            try {
                const parsed = JSON.parse(body);
                if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                    args = parsed;
                }
            } catch (e) {}
        }

        if (!args && body) {
            const rawArgs = parseKeyValueBlock(body);
            if (Object.keys(rawArgs).length > 0) {
                args = coerceNativeArgs(name, rawArgs);
            }
        }

        if (!args && !body) args = {};

        if (args) {
            calls.push({ name, args, raw: blockMatch[0] });
        } else {
            console.error(`❌ [TOOL] Invalid block tool call: ${name}`);
        }
    }

    const attributeText = text.replace(BLOCK_TOOL_CALL, "");
    parseAttributeCalls(attributeText, calls);

    const nativeText = attributeText.replace(
        /<TOOL_CALL\s+name="[^"]*"\s+args=(['"])([\s\S]*?)\1\s*\/?>/g,
        ""
    );
    const invokeRegex = /<invoke\s+name="([^"]+)"\s*>([\s\S]*?)<\/invoke>/gi;
    let nativeMatch;
    while ((nativeMatch = invokeRegex.exec(nativeText)) !== null) {
        calls.push({
            name: nativeMatch[1],
            args: coerceNativeArgs(nativeMatch[1], parseNativeParameters(nativeMatch[2])),
            raw: nativeMatch[0],
        });
    }

    const directQuotedRegex = /<([A-Za-z][A-Za-z0-9_]*)"\s*>([\s\S]*?)<\/\1>/gi;
    while ((nativeMatch = directQuotedRegex.exec(nativeText)) !== null) {
        const name = nativeMatch[1];
        if (!toolRegistry.has(name)) continue;

        calls.push({
            name,
            args: coerceNativeArgs(name, parseNativeParameters(nativeMatch[2])),
            raw: nativeMatch[0],
        });
    }

    const directText = nativeText.replace(directQuotedRegex, "");
    const directPlainRegex = /<([A-Za-z][A-Za-z0-9_]*)\s*>([\s\S]*?)<\/\1>/gi;
    while ((nativeMatch = directPlainRegex.exec(directText)) !== null) {
        const name = nativeMatch[1];
        if (!toolRegistry.has(name)) continue;

        calls.push({
            name,
            args: coerceNativeArgs(name, parseNativeParameters(nativeMatch[2])),
            raw: nativeMatch[0],
        });
    }

    return calls;
}

function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripToolCalls(text) {
    if (!text) return text;

    let cleaned = text
        .replace(/<TOOL_CALL\s+name="[^"]*"\s*>[\s\S]*?<\/TOOL_CALL>/g, "")
        .replace(/<TOOL_CALL\s+name="[^"]*"\s+args=(['"])([\s\S]*?)\1\s*\/?>/g, "")
        .replace(/<dots_function_call>[\s\S]*?<\/dots_function_call>/gi, "")
        .replace(/<\/?dots_function_call>/gi, "")
        .replace(/<invoke\s+name="[^"]*"\s*>[\s\S]*?<\/invoke>/gi, "");

    const toolNames = [...toolRegistry.keys()]
        .map(escapeRegExp)
        .sort((a, b) => b.length - a.length);
    if (toolNames.length > 0) {
        const names = toolNames.join("|");
        const directBlock = new RegExp(`<(${names})"?\\s*>[\\s\\S]*?<\\/\\1>`, "gi");
        const directSelfClosing = new RegExp(`<(${names})"?\\s+[^>]*\\/>`, "gi");
        cleaned = cleaned.replace(directBlock, "").replace(directSelfClosing, "");
    }

    return cleaned.trim();
}

function normalizeRecipient(to) {
    const raw = String(to || "").trim();
    if (!raw) return "";
    if (raw.includes("@")) return raw;
    return formatJid(raw);
}

function assertOwner(context) {
    if (!isOwnerContext(context)) {
        throw new Error("This action is restricted to the owner");
    }
}

function assertRealPathInsideProject(absPath) {
    const realRoot = fs.realpathSync(PROJECT_ROOT);
    let probe = absPath;
    while (!fs.existsSync(probe)) {
        const parent = path.dirname(probe);
        if (parent === probe) break;
        probe = parent;
    }
    const realProbe = fs.realpathSync(probe);
    const relProbe = path.relative(realRoot, realProbe);
    if (relProbe.startsWith("..") || path.isAbsolute(relProbe)) {
        throw new Error("Path is outside the project");
    }
}

function resolveProjectPath(relativePath, { forWrite = false } = {}) {
    const raw = String(relativePath || "").trim();
    if (!raw) throw new Error("Project path is required");

    const abs = path.resolve(PROJECT_ROOT, raw);
    const rel = path.relative(PROJECT_ROOT, abs);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
        throw new Error("Path is outside the project");
    }

    const parts = rel.split(path.sep);
    const top = parts[0];
    const isReadableRootFile = parts.length === 1 && READABLE_ROOT_FILES.has(top);

    if (!EDITABLE_DIRS.has(top) && !isReadableRootFile) {
        throw new Error("Path is not in an editable project directory");
    }
    if (forWrite && !EDITABLE_DIRS.has(top)) {
        throw new Error(
            "Only files under features/, plugins/, ai_engine/, utils/, whatsapp_events/, or core/ can be written"
        );
    }

    const ext = path.extname(abs).toLowerCase();
    if (![".js", ".json", ".md"].includes(ext)) {
        throw new Error("Only .js, .json, and .md files are supported");
    }

    assertRealPathInsideProject(abs);
    return abs;
}

function readProjectFileContent(relativePath) {
    const abs = resolveProjectPath(relativePath);
    const stat = fs.statSync(abs);
    if (!stat.isFile()) throw new Error("Path is not a file");
    if (stat.size > MAX_FILE_BYTES) {
        throw new Error(`File is too large to read (max ${Math.round(MAX_FILE_BYTES / 1024)} KB)`);
    }

    return {
        path: path.relative(PROJECT_ROOT, abs),
        content: fs.readFileSync(abs, "utf8"),
    };
}

function pruneBackups(absPath) {
    const directory = path.dirname(absPath);
    const prefix = `${path.basename(absPath)}.bak.`;
    try {
        const backups = fs
            .readdirSync(directory)
            .filter((file) => file.startsWith(prefix))
            .sort();
        while (backups.length > MAX_BACKUPS) {
            const oldest = backups.shift();
            try {
                fs.unlinkSync(path.join(directory, oldest));
            } catch (error) {}
        }
    } catch (error) {}
}

function writeProjectFileContent(relativePath, content, context) {
    assertOwner(context);

    const abs = resolveProjectPath(relativePath, { forWrite: true });
    const text = String(content ?? "");
    if (!text) throw new Error("File content is empty");
    if (Buffer.byteLength(text, "utf8") > MAX_FILE_BYTES) {
        throw new Error(`File content is too large (max ${Math.round(MAX_FILE_BYTES / 1024)} KB)`);
    }

    const dir = path.dirname(abs);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    const tmp = `${abs}.tmp${path.extname(abs)}`;
    fs.writeFileSync(tmp, text, "utf8");
    try {
        const ext = path.extname(abs).toLowerCase();
        if (ext === ".json") {
            JSON.parse(text);
        } else if (ext === ".js") {
            execFileSync(process.execPath, ["--check", tmp], { stdio: "pipe" });
        }
    } catch (error) {
        try {
            fs.unlinkSync(tmp);
        } catch (unlinkError) {}
        const detail = error.stderr ? String(error.stderr).trim().slice(0, 400) : error.message;
        throw new Error(`Validation failed: ${detail}`);
    }

    let backup = "";
    if (fs.existsSync(abs)) {
        backup = `${abs}.bak.${Date.now()}`;
        fs.copyFileSync(abs, backup);
        pruneBackups(abs);
    }
    fs.renameSync(tmp, abs);

    const rel = path.relative(PROJECT_ROOT, abs);
    const isReloadableFile =
        (rel.startsWith(`features${path.sep}`) || rel.startsWith(`plugins${path.sep}`)) &&
        path.extname(rel).toLowerCase() === ".js";
    let featuresReloaded = false;
    let restartRequired = !isReloadableFile;
    let reloadError = null;

    if (isReloadableFile) {
        try {
            const reload = require("../utils/featureManager").reloadFeature(rel);
            featuresReloaded = Boolean(reload.reloaded);
            restartRequired = Boolean(reload.restartRequired);
            if (restartRequired) {
                reloadError = "Stateful feature changed; restart required";
            }
        } catch (error) {
            reloadError = error.message;
            restartRequired = true;
            console.error(`⚠️ [TOOL] Feature reload failed: ${error.message}`);
        }
    }

    return {
        written: true,
        path: rel,
        bytes: Buffer.byteLength(text, "utf8"),
        backup: backup ? path.relative(PROJECT_ROOT, backup) : null,
        featuresReloaded,
        restartRequired,
        ...(reloadError ? { reloadError } : {}),
    };
}

function listProjectFilesContent() {
    const results = [];
    const max = 300;

    function walk(dir, relBase) {
        if (results.length >= max) return;
        let entries;
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch (e) {
            return;
        }

        for (const entry of entries) {
            if (results.length >= max) return;
            if (entry.name.startsWith(".") || entry.name === "node_modules") continue;

            const abs = path.join(dir, entry.name);
            const rel = path.join(relBase, entry.name);
            if (entry.isDirectory()) {
                walk(abs, rel);
            } else if ([".js", ".json", ".md"].includes(path.extname(entry.name).toLowerCase())) {
                results.push(rel);
            }
        }
    }

    for (const dir of EDITABLE_DIRS) {
        walk(path.join(PROJECT_ROOT, dir), dir);
    }
    return results.sort();
}

async function executeTool({ name, args, from, context }) {
    const handler = toolRegistry.get(name);
    if (!handler) {
        throw new Error(`Unknown tool: ${name}`);
    }

    try {
        return await handler(args, { ...(context || {}), from });
    } catch (err) {
        throw new Error(`Tool "${name}" failed: ${err?.message || err}`);
    }
}

function createApprovalKey(from, toolName) {
    return `${from}:${toolName}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
}

function getApprovalSender(context = {}) {
    if (context.isCLI) return "cli";

    const key = context.msg?.key || {};
    const candidates = [
        context.senderPhone,
        key.participantPn,
        key.senderPn,
        key.participant,
        key.remoteJid,
        context.from,
    ];

    for (const candidate of candidates) {
        const value = String(candidate || "").trim();
        if (value) return value;
    }

    return "unknown";
}

function requestApproval({ toolName, args, from, requester }) {
    const key = createApprovalKey(from, toolName);
    const expiresAt = Date.now() + APPROVAL_TTL_MS;

    pendingApprovals.set(key, {
        tool: toolName,
        args,
        from,
        requester: requester || "unknown",
        timestamp: Date.now(),
        expiresAt,
    });

    const timer = setTimeout(() => {
        pendingApprovals.delete(key);
    }, APPROVAL_TTL_MS);
    if (timer.unref) timer.unref();

    return key;
}

function consumeApproval(key) {
    const approval = pendingApprovals.get(key);
    if (approval) pendingApprovals.delete(key);
    return approval;
}

function listPendingApprovals(from, requester) {
    const list = [];
    for (const [key, approval] of pendingApprovals.entries()) {
        if (approval.from !== from || approval.expiresAt <= Date.now()) continue;
        if (requester !== undefined && approval.requester !== requester) continue;
        list.push({ key, ...approval });
    }
    return list;
}

async function handleApprovalResponse(text, from, context) {
    if (!isOwnerContext(context)) return null;

    const clean = String(text || "")
        .trim()
        .toLowerCase()
        .replace(/^[,،]+/, "")
        .trim();
    const requester = getApprovalSender(context);
    const pending = listPendingApprovals(from, requester);
    if (pending.length === 0) return null;

    const isYes =
        clean === "হ্যাঁ" ||
        clean === "হা" ||
        clean === "yes" ||
        clean === "y" ||
        clean === "approve" ||
        clean === "ok";
    const isNo =
        clean === "না" || clean === "no" || clean === "n" || clean === "deny" || clean === "reject";

    if (!isYes && !isNo) return null;

    const approval = pending[0];
    const key = approval.key;

    if (isNo) {
        consumeApproval(key);
        return { action: "denied", tool: approval.tool };
    }

    try {
        const result = await executeTool({
            name: approval.tool,
            args: approval.args,
            from,
            context,
        });
        consumeApproval(key);
        return { action: "approved", tool: approval.tool, result };
    } catch (err) {
        consumeApproval(key);
        return { action: "error", tool: approval.tool, error: err.message };
    }
}

function setupBuiltInTools({ sendMessageFn, schedulerFn, getContactsFn }) {
    registerTool("sendMessage", async (args, context) => {
        assertOwner(context);
        const to = normalizeRecipient(args.to ?? args.number ?? args.recipient ?? args.jid);
        const text = args.text ?? args.message ?? args.body;

        if (!to || text === undefined || text === null || String(text).length === 0) {
            throw new Error("sendMessage requires 'to' and 'text'");
        }
        if (!sendMessageFn) throw new Error("sendMessage handler is not registered");

        await sendMessageFn(to, String(text));
        return { sent: true, to, text: String(text) };
    });

    registerTool("scheduleMessage", async (args, context) => {
        assertOwner(context);
        const from = context.from || "cli";
        const to = normalizeRecipient(args.to ?? args.number ?? args.recipient ?? args.jid);
        if (!to) throw new Error("scheduleMessage requires 'to'");
        if (!schedulerFn) throw new Error("scheduler is not registered");

        const rawMessages = args.messages ?? args.text ?? args.message;
        let messages = [];
        if (Array.isArray(rawMessages)) {
            messages = rawMessages.map((message) => String(message).trim()).filter(Boolean);
        } else if (typeof rawMessages === "string") {
            messages = rawMessages
                .split(/[,،\n]+/)
                .map((message) => message.trim())
                .filter(Boolean);
        }
        if (messages.length === 0) {
            throw new Error("scheduleMessage requires 'text' or a non-empty 'messages' array");
        }

        const minMinutes = Number(args.minMinutes ?? args.min ?? 65);
        const maxMinutes = Number(args.maxMinutes ?? args.max ?? 80);
        if (
            !Number.isFinite(minMinutes) ||
            minMinutes <= 0 ||
            !Number.isFinite(maxMinutes) ||
            maxMinutes < minMinutes
        ) {
            throw new Error(
                "scheduleMessage requires valid minMinutes/maxMinutes (max >= min > 0)"
            );
        }

        const requestedStart = Number(args.startInMinutes ?? args.startAfterMinutes);
        const firstDelayMinutes =
            Number.isFinite(requestedStart) && requestedStart > 0
                ? requestedStart
                : minMinutes + Math.random() * (maxMinutes - minMinutes);

        const requestedCount = Number(args.count);
        const count =
            Number.isFinite(requestedCount) && requestedCount > 0 ? Math.floor(requestedCount) : 0;

        const taskId = await schedulerFn.addTask({
            time: Date.now() + firstDelayMinutes * 60 * 1000,
            task: "sendMessage",
            payload: {
                to,
                text: messages.length === 1 ? messages[0] : undefined,
            },
            from,
            repeat: {
                minMs: minMinutes * 60 * 1000,
                maxMs: maxMinutes * 60 * 1000,
                messages,
                count,
            },
        });

        return {
            scheduled: true,
            taskId,
            to,
            minMinutes,
            maxMinutes,
            count: count || "unlimited",
            messageCount: messages.length,
            firstRunInMinutes: Math.round(firstDelayMinutes * 10) / 10,
        };
    });

    registerTool("scheduleTask", async (args, context) => {
        assertOwner(context);
        const from = context.from || "cli";
        const time = args.time ?? args.when ?? args.at;
        const task = args.task ?? args.action;
        const payload = args.payload ?? args.args ?? {};

        if (!time || !task) throw new Error("scheduleTask requires both 'time' and 'task'");
        if (!schedulerFn) throw new Error("scheduler is not registered");

        const taskId = await schedulerFn.addTask({ time, task, payload, from });
        return { scheduled: true, taskId, time, task };
    });

    registerTool("listTasks", async (_, context) => {
        assertOwner(context);
        if (!schedulerFn) throw new Error("scheduler is not registered");
        const list = schedulerFn.getTasks();
        return list.map((task) => ({
            taskId: task.id,
            time: new Date(task.time).toISOString(),
            task: task.task,
            source: task.from === "cli" ? "CLI" : task.from ? "WhatsApp" : "unknown",
            status: task.cancelled ? "cancelled" : task.executed ? "done" : "pending",
            repeat: task.repeat
                ? {
                      minMinutes: Math.round(task.repeat.minMs / 60000),
                      maxMinutes: Math.round(task.repeat.maxMs / 60000),
                      sent: task.repeat.sent || 0,
                      count: task.repeat.count || "unlimited",
                  }
                : null,
        }));
    });

    registerTool("cancelTask", async (args, context) => {
        assertOwner(context);
        const taskId = args.taskId ?? args.id;
        if (!taskId) throw new Error("cancelTask requires 'taskId'");
        if (!schedulerFn) throw new Error("scheduler is not registered");

        await schedulerFn.cancelTask(taskId);
        return { cancelled: true, taskId };
    });

    registerTool("updateTask", async (args, context) => {
        assertOwner(context);
        const taskId = args.taskId ?? args.id;
        if (!taskId) throw new Error("updateTask requires 'taskId'");
        if (!schedulerFn) throw new Error("scheduler is not registered");

        const updates = {};
        if (args.to !== undefined) updates.to = args.to;
        if (args.text !== undefined) updates.text = args.text;
        if (args.messages !== undefined) updates.messages = args.messages;
        if (args.minMinutes !== undefined) updates.minMinutes = args.minMinutes;
        if (args.maxMinutes !== undefined) updates.maxMinutes = args.maxMinutes;
        if (args.count !== undefined) updates.count = args.count;
        if (args.nextInMinutes !== undefined) updates.nextInMinutes = args.nextInMinutes;
        if (args.time !== undefined) updates.time = args.time;

        const { task, changed } = schedulerFn.updateTask(taskId, updates, { allowAny: true });
        return {
            updated: true,
            taskId: task.id,
            changed,
            nextRun: new Date(task.time).toISOString(),
            to: task.payload?.to,
            repeat: task.repeat
                ? {
                      minMinutes: Math.round(task.repeat.minMs / 60000),
                      maxMinutes: Math.round(task.repeat.maxMs / 60000),
                      count: task.repeat.count || "unlimited",
                      sent: task.repeat.sent || 0,
                      messageCount: task.repeat.messages.length,
                  }
                : null,
        };
    });

    if (getContactsFn) {
        registerTool("getContacts", async (_, context) => {
            assertOwner(context);
            return await getContactsFn({ from: context.from });
        });
    }

    registerTool("listProjectFiles", async (_, context) => {
        assertOwner(context);
        return { files: listProjectFilesContent() };
    });

    registerTool("readProjectFile", async (args, context) => {
        assertOwner(context);
        if (!args.path) throw new Error("readProjectFile requires 'path'");
        return readProjectFileContent(args.path);
    });

    registerTool("writeProjectFile", async (args, context) => {
        assertOwner(context);
        if (!args.path) throw new Error("writeProjectFile requires 'path'");
        if (args.content === undefined || args.content === null) {
            throw new Error("writeProjectFile requires 'content'");
        }
        return writeProjectFileContent(args.path, args.content, context);
    });
}

const AUTO_APPROVE_TOOLS = new Set([
    "listTasks",
    "listProjectFiles",
    "readProjectFile",
    "getContacts",
]);

function formatApprovalArgs(call) {
    if (call.name === "writeProjectFile") {
        const content = String(call.args?.content ?? "");
        const limit = 3000;
        const preview =
            content.length > limit
                ? `${content.slice(0, limit)}\n... (truncated; ${content.length} chars total)`
                : content;
        return `path: ${call.args?.path}\ncontent (${content.length} chars):\n${preview}`;
    }

    const raw = JSON.stringify(call.args);
    return raw.length > 600 ? `${raw.slice(0, 600)}...` : raw;
}

async function processAIResponse({ text, from, context }) {
    const calls = parseToolCalls(text);
    const cleanText = stripToolCalls(text);

    if (calls.length === 0) {
        return {
            responseText: cleanText || text,
            toolCalls: [],
            needsApproval: false,
            results: [],
        };
    }

    const isOwner = isOwnerContext(context);
    const results = [];
    const needsApproval = [];

    for (const call of calls) {
        if (!isOwner) {
            results.push({
                tool: call.name,
                success: false,
                error: "This action is restricted to the owner",
            });
            continue;
        }

        if (requireApproval && !AUTO_APPROVE_TOOLS.has(call.name)) {
            const key = requestApproval({
                toolName: call.name,
                args: call.args,
                from,
                requester: getApprovalSender(context),
            });
            const warning =
                call.name === "writeProjectFile"
                    ? "\n⚠️ This will modify project code. Review the code above before approving."
                    : "";
            needsApproval.push({
                key,
                tool: call.name,
                args: call.args,
                message: `The AI wants to run a tool: *${call.name}*\nArguments: ${formatApprovalArgs(call)}${warning}\nApprove? (yes/no)`,
            });
        } else {
            try {
                const result = await executeTool({
                    name: call.name,
                    args: call.args,
                    from,
                    context,
                });
                results.push({ tool: call.name, success: true, result });
            } catch (err) {
                results.push({ tool: call.name, success: false, error: err.message });
            }
        }
    }

    let responseText = cleanText;
    if (needsApproval.length > 0) {
        let approvalMessages = needsApproval
            .map((a, index) =>
                needsApproval.length > 1 ? `${index + 1}) ${a.message}` : a.message
            )
            .join("\n\n");
        if (needsApproval.length > 1) {
            approvalMessages +=
                `\n\n⚠️ ${needsApproval.length} approvals are pending. ` +
                'Reply "yes" once for the first tool, then "yes" again for the next.';
        }
        responseText =
            "⏳ Approval required — nothing has been executed yet.\n\n" +
            (cleanText ? cleanText + "\n\n" : "") +
            approvalMessages;
    }

    return {
        responseText,
        toolCalls: calls,
        needsApproval: needsApproval.length > 0,
        results,
    };
}

module.exports = {
    registerTool,
    getAvailableTools,
    parseToolCalls,
    stripToolCalls,
    executeTool,
    listPendingApprovals,
    handleApprovalResponse,
    setupBuiltInTools,
    processAIResponse,
};
