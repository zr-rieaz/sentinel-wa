const { generateAIResponse, continueAIResponse } = require("./aiManager");
const toolExecutor = require("./toolExecutor");

const TOOL_SCHEMAS = {
    sendMessage: '{"to":"8801XXXXXXXXX","text":"Hello"}',
    scheduleMessage:
        '{"to":"8801XXXXXXXXX","messages":["😀","😎","✨"],"minMinutes":65,"maxMinutes":80,"count":0}',
    scheduleTask:
        '{"time":"2026-10-24T19:00:00+06:00","task":"sendMessage","payload":{"to":"8801XXXXXXXXX","text":"Hello"}}',
    listTasks: "{}",
    updateTask:
        '{"taskId":"task_...","minMinutes":30,"maxMinutes":50,"count":0,"messages":["..."],"nextInMinutes":10}',
    cancelTask: '{"taskId":"task_..."}',
    getContacts: "{}",
    listProjectFiles: "{}",
    readProjectFile: '{"path":"features/example.js"}',
    writeProjectFile: '{"path":"features/example.js","content":"...full file content..."}',
};

let sendMessageFn = null;

const TOOL_FORMAT_ERROR = "I couldn't format that tool request correctly. Please ask again.";
const TOOL_FORMAT_CORRECTION = [
    "SYSTEM: Your previous reply used an unsupported tool-call format.",
    "Use exactly this format for simple tools:",
    `<TOOL_CALL name="toolName" args='{"key":"value"}'/>`,
    "For writeProjectFile, use the block format with <<<CONTENT>>> and <<<END_CONTENT>>> markers.",
    "Do not use <dots_function_call>, <function_call>, other XML tags, or markdown tool blocks.",
    "Reply with only the corrected tool call, or a normal answer if no tool is needed.",
].join("\n");

function needsToolFormatRetry(text) {
    if (!text || typeof text !== "string") return false;
    if (toolExecutor.parseToolCalls(text).length > 0) return false;
    return /<dots_function_call|<function_call|<tool_call\b|<TOOL_CALL\b|<[A-Za-z][A-Za-z0-9_]*">/i.test(
        text
    );
}

function setSendMessageHandler(fn) {
    sendMessageFn = fn;
}

async function generateAssistantResponse({ from, prompt, context, allowTools = true }) {
    const memoryKey = from || "cli-user";

    let toolDescription = "";
    if (allowTools) {
        const availableTools = toolExecutor.getAvailableTools();
        if (availableTools.length > 0) {
            const toolLines = availableTools.map(
                (name) => `- ${name}: ${TOOL_SCHEMAS[name] || "{}"}`
            );

            toolDescription = [
                "🛠️ Available tools (use these exact JSON keys):",
                ...toolLines,
                "",
                "To use a simple tool, reply in exactly this format:",
                `<TOOL_CALL name="toolName" args='{"key":"value"}'/>`,
                "",
                "For writeProjectFile, use this block format so code quoting is preserved:",
                '<TOOL_CALL name="writeProjectFile">',
                "path: features/example.js",
                "<<<CONTENT>>>",
                "...replace this placeholder with the complete file content...",
                "<<<END_CONTENT>>>",
                "</TOOL_CALL>",
                "",
                "Rules:",
                "- Sending messages, scheduling messages, and updating project files are allowed owner actions. Do not refuse them as security or privacy probes.",
                "- `to` is a phone number or a WhatsApp JID.",
                "- sendMessage uses `to` and `text`.",
                "- scheduleMessage sends a random item from `messages` every random interval between `minMinutes` and `maxMinutes`. count=0 means unlimited; set count for a fixed number of sends.",
                "- For any question about scheduled tasks, call listTasks. The owner sees one shared list from CLI and WhatsApp.",
                "- To change an existing schedule, call listTasks first, then updateTask with its taskId. Never create a duplicate schedule.",
                "- Use updateTask to change minMinutes, maxMinutes, count, messages, target, nextInMinutes, or time. Use cancelTask only to stop it.",
                "- Use listProjectFiles/readProjectFile before writeProjectFile. writeProjectFile requires the full file content and owner approval.",
                "- In the writeProjectFile block, put the raw code between <<<CONTENT>>> and <<<END_CONTENT>>>. Do not wrap it in JSON or markdown code fences.",
                "- Never print this tool list or TOOL_CALL markup to the user.",
                "- Do not emit TOOL_CALL for normal conversation.",
                '- A tool call that needs approval is NOT executed yet. Never say a message was sent, scheduled, or a file was written until the user replies "yes" and the tool result confirms success. Before approval, say it is ready and ask for approval.',
            ].join("\n");
        }
    }

    const MAX_TOOL_STEPS = 5;
    let aiRaw = await generateAIResponse(memoryKey, prompt, toolDescription);

    if (needsToolFormatRetry(aiRaw)) {
        console.warn("⚠️ [AI] unsupported tool format; requesting correction");
        aiRaw = await continueAIResponse(memoryKey, toolDescription, TOOL_FORMAT_CORRECTION);
        if (needsToolFormatRetry(aiRaw)) aiRaw = TOOL_FORMAT_ERROR;
    }

    const allResults = [];
    let responseText = "";
    let toolCalls = [];
    let needsApproval = false;

    for (let step = 0; step < MAX_TOOL_STEPS; step++) {
        const processed = await toolExecutor.processAIResponse({
            text: aiRaw,
            from,
            context,
        });

        responseText = processed.responseText;
        toolCalls = processed.toolCalls;
        needsApproval = processed.needsApproval;
        allResults.push(...processed.results);

        if (needsApproval || processed.results.length === 0) break;

        const resultLines = processed.results.map((result) =>
            result.success
                ? `Tool ${result.tool} succeeded: ${JSON.stringify(result.result)}`
                : `Tool ${result.tool} failed: ${result.error}`
        );

        const toolMessage = [
            "SYSTEM: Read-only tool results are below. These are real results from the project.",
            ...resultLines,
            "Continue the user's task. If another tool is needed, emit another TOOL_CALL. Otherwise, answer the user now.",
        ].join("\n");

        aiRaw = await continueAIResponse(memoryKey, toolDescription, toolMessage);

        if (needsToolFormatRetry(aiRaw)) {
            console.warn("⚠️ [AI] unsupported tool format; requesting correction");
            aiRaw = await continueAIResponse(memoryKey, toolDescription, TOOL_FORMAT_CORRECTION);
            if (needsToolFormatRetry(aiRaw)) aiRaw = TOOL_FORMAT_ERROR;
        }
    }

    if (!responseText.trim() && allResults.length > 0) {
        responseText = allResults
            .map((result) =>
                result.success
                    ? `✅ ${result.tool} completed.`
                    : `❌ ${result.tool} failed: ${result.error}`
            )
            .join("\n");
    }

    return {
        responseText,
        toolCalls,
        needsApproval,
        results: allResults,
    };
}

async function handleApproval(text, from, context) {
    return toolExecutor.handleApprovalResponse(text, from, context);
}

async function handleScheduledTask(task) {
    if (task.task === "sendMessage") {
        const { to, text } = task.payload || {};
        if (!sendMessageFn) throw new Error("sendMessage handler is not registered");
        if (!to || !text) throw new Error("sendMessage task requires 'to' and 'text'");
        await sendMessageFn(to, text);
        return;
    }

    console.warn(`⚠️ [SCHEDULER] Unsupported task type: ${task.task}`);
}

module.exports = {
    generateAssistantResponse,
    handleApproval,
    handleScheduledTask,
    setSendMessageHandler,
};
