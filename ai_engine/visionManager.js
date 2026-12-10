const fs = require("fs");
const config = require("../config");
const aiClient = require("./aiClient");
const { getCurrentMode } = require("./modeManager");
const { saveMediaToVault, getMediaVaultPath } = require("../utils/vaultHelper");

const DEFAULT_PROMPT = "এই ছবিতে কী আছে তা বিস্তারিত বুঝিয়ে বলো।";

const SUPPORTED_IMAGE_TYPES = new Set(["imageMessage", "documentMessage"]);

function extractVisionPrompt(captionText) {
    const prefix = config.prefix || ".";
    const cleanCaption = String(captionText || "").trim();

    if (!cleanCaption.startsWith(prefix)) return null;

    const prompt = cleanCaption.slice(prefix.length).trim();
    return prompt || DEFAULT_PROMPT;
}

function isVisionImage(messageContent, messageType, captionText) {
    if (!messageContent || !SUPPORTED_IMAGE_TYPES.has(messageType)) {
        return false;
    }

    const media = messageContent[messageType];
    if (!media) return false;

    const hasMediaPayload = Boolean(media.url || media.mediaKey || media.jpegThumbnail);
    if (!hasMediaPayload) return false;

    if (messageType === "documentMessage") {
        return String(media.mimetype || "").startsWith("image/");
    }

    return extractVisionPrompt(captionText) !== null;
}

async function loadVaultImage(msg, messageType) {
    const media = msg?.message?.[messageType];
    const vaultPath = getMediaVaultPath(msg, messageType, media);
    if (!vaultPath) return null;

    try {
        if (fs.existsSync(vaultPath)) return fs.readFileSync(vaultPath);
    } catch (e) {}

    const savedPath = await saveMediaToVault(msg, messageType);
    if (savedPath) {
        try {
            return fs.readFileSync(vaultPath);
        } catch (e) {}
    }

    return null;
}

function buildImagePart(buffer, mimeType) {
    return {
        type: "image_url",
        image_url: {
            url: `data:${mimeType || "image/jpeg"};base64,${buffer.toString("base64")}`,
        },
    };
}

async function analyzeImage({ msg, messageContent, messageType, captionText, reply }) {
    const prompt = extractVisionPrompt(captionText);
    if (!prompt) return false;

    const media = messageContent?.[messageType] || {};

    const buffer = await loadVaultImage(msg, messageType);
    if (!buffer || buffer.length === 0) {
        console.error("❌ [VISION] could not obtain image buffer (vault + download both failed)");
        try {
            await reply("❌ Could not download the image. Please try again.");
        } catch (e) {
            console.error("❌ [VISION] error reply failed:", e.message);
        }
        return true;
    }

    try {
        const messages = [
            {
                role: "system",
                content:
                    "You analyze images. Reply in the user's language, naturally like ChatGPT.",
            },
            {
                role: "user",
                content: [{ type: "text", text: prompt }, buildImagePart(buffer, media.mimetype)],
            },
        ];

        const responseText = await aiClient.chatCompletion({ messages });

        await reply(`💬 *${config.botName}* _${getCurrentMode()}_\n\n${responseText}`);
        return true;
    } catch (error) {
        console.error("❌ [VISION] AI failed:", error.message);
        try {
            await reply("❌ Image analysis failed. Please try again.");
        } catch (sendErr) {
            console.error("❌ [VISION] error reply also failed:", sendErr.message);
        }
        return true;
    }
}

async function handleVisionMessage({ sock, msg, messageContent, messageType, captionText, reply }) {
    if (!isVisionImage(messageContent, messageType, captionText)) return false;

    await analyzeImage({ msg, messageContent, messageType, captionText, reply });
    return true;
}

module.exports = {
    DEFAULT_PROMPT,
    extractVisionPrompt,
    isVisionImage,
    handleVisionMessage,
};
