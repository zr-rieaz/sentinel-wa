const fs = require("fs");
const path = require("path");
const config = require("../config");
const { loadBaileys } = require("./baileys");

const VAULT_DIR = config.vault.localDir;
const CHATS_DIR = path.join(VAULT_DIR, "chats");
const GROUPS_DIR = path.join(VAULT_DIR, "groups");
const MEDIA_DIR = path.join(VAULT_DIR, "media");

const MEDIA_TYPE_MAP = {
    imageMessage: { folder: "images", ext: "jpg" },
    videoMessage: { folder: "videos", ext: "mp4" },
    audioMessage: { folder: "audio", ext: "mp3" },
    stickerMessage: { folder: "stickers", ext: "webp" },
    documentMessage: { folder: "documents", ext: "bin" },
};

function mediaFileSlug(msg) {
    const id = String(msg?.key?.id || "")
        .replace(/[^a-zA-Z0-9_-]/g, "")
        .slice(0, 30);
    return id || `media_${Date.now()}`;
}

const inFlightDownloads = new Map();

async function downloadMediaOnce(msg) {
    const key = `media_${msg?.key?.id || "unknown"}`;
    if (inFlightDownloads.has(key)) return inFlightDownloads.get(key);
    const { downloadMediaMessage } = await loadBaileys();
    const job = downloadMediaMessage(msg, "buffer", {}).finally(() =>
        inFlightDownloads.delete(key)
    );
    inFlightDownloads.set(key, job);
    return job;
}

function getMediaVaultPath(msg, type, mediaData) {
    const target = MEDIA_TYPE_MAP[type];
    if (!target) return null;

    let ext = target.ext;

    if (type === "documentMessage") {
        const originalFileName = mediaData?.fileName || "";
        const mimeExt = mediaData?.mimetype
            ? mediaData.mimetype.split("/")[1]?.split(";")[0] || "bin"
            : "bin";
        ext = (path.extname(originalFileName) || `.${mimeExt}`).slice(0, 10) || `.${mimeExt}`;
    } else {
        ext = `.${ext}`;
    }

    return path.join(MEDIA_DIR, target.folder, `${mediaFileSlug(msg)}${ext}`);
}

function initializeVault() {
    const dirs = [
        VAULT_DIR,
        CHATS_DIR,
        GROUPS_DIR,
        MEDIA_DIR,
        path.join(MEDIA_DIR, "images"),
        path.join(MEDIA_DIR, "videos"),
        path.join(MEDIA_DIR, "audio"),
        path.join(MEDIA_DIR, "documents"),
        path.join(MEDIA_DIR, "stickers"),
        path.join(VAULT_DIR, "status_stories"),
    ];

    for (const dir of dirs) {
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    }
}

function extractCleanId(remoteJid) {
    if (!remoteJid) return "unknown";
    const userPart = remoteJid.split("@")[0].split(":")[0];
    return userPart.replace(/[^a-zA-Z0-9_-]/g, "") || "unknown";
}

function getChatFilePath(remoteJid) {
    initializeVault();
    const cleanId = extractCleanId(remoteJid);
    return path.join(CHATS_DIR, `${cleanId}.json`);
}

function saveMessageToVault(fileName, messageData) {
    initializeVault();
    const cleanFileName = fileName.replace(/[^a-zA-Z0-9_-]/g, "");
    const filePath = path.join(CHATS_DIR, `${cleanFileName}.json`);
    let history = [];

    if (fs.existsSync(filePath)) {
        try {
            history = JSON.parse(fs.readFileSync(filePath, "utf-8"));
        } catch (e) {
            try {
                fs.copyFileSync(filePath, `${filePath}.corrupt-${Date.now()}`);
            } catch (e2) {}
            console.error(`⚠️ [VAULT] corrupt chat file backed up: ${filePath}`);
            history = [];
        }
    }

    if (!Array.isArray(history)) history = [];
    history.push(messageData);

    const limit = config.vault.maxMessagesPerChat;
    if (limit > 0 && history.length > limit) {
        history = history.slice(-limit);
    }

    try {
        const tmp = `${filePath}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(history, null, 2), "utf-8");
        fs.renameSync(tmp, filePath);
    } catch (e) {
        fs.writeFileSync(filePath, JSON.stringify(history, null, 2), "utf-8");
    }
}

async function saveMediaToVault(msg, type) {
    initializeVault();
    const target = MEDIA_TYPE_MAP[type];
    if (!target) return null;

    try {
        const buffer = await downloadMediaOnce(msg);
        const mediaData = msg.message[type];
        const filePath = getMediaVaultPath(msg, type, mediaData);
        if (!filePath) return null;

        fs.writeFileSync(filePath, buffer);
        return `media/${target.folder}/${path.basename(filePath)}`;
    } catch (error) {
        return null;
    }
}

module.exports = {
    initializeVault,
    saveMessageToVault,
    saveMediaToVault,
    getChatFilePath,
    getMediaVaultPath,
    CHATS_DIR,
    CHAT_DIR: CHATS_DIR,
    GROUPS_DIR,
    MEDIA_DIR,
};
