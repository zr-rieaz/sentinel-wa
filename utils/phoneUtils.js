const fs = require("fs");
const path = require("path");
const config = require("../config");

function formatJid(numberStr) {
    const raw = String(numberStr || "").trim();
    if (!raw) return "";
    if (raw.includes("@")) return raw;

    let digits = raw.replace(/[^0-9]/g, "");
    if (!digits) return "";
    if (digits.startsWith("00")) {
        digits = digits.slice(2);
    } else if (digits.startsWith("0")) {
        digits = `${config.countryCode}${digits.slice(1)}`;
    } else if (config.countryCode === "880" && digits.length === 10 && digits.startsWith("1")) {
        digits = `${config.countryCode}${digits}`;
    }

    return `${digits}@s.whatsapp.net`;
}

function extractPhoneNumber(jidOrString) {
    if (!jidOrString) return "N/A";
    const cleanNum = String(jidOrString)
        .split("@")[0]
        .split(":")[0]
        .replace(/[^0-9]/g, "");
    return cleanNum || "N/A";
}

function normalizeJid(jid) {
    const raw = String(jid || "");
    if (!raw) return raw;
    const at = raw.lastIndexOf("@");
    if (at < 0) return raw;
    return `${raw.slice(0, at).split(":")[0]}@${raw.slice(at + 1)}`;
}

function isPnJid(jid) {
    return Boolean(jid && jid.endsWith("@s.whatsapp.net"));
}

function resolvePeerPhoneJid(msg) {
    const key = msg?.key || {};
    const remote = String(key.remoteJid || "");
    if (remote.endsWith("@g.us") || remote.endsWith("@broadcast")) return null;

    const candidates = [key.remoteJidAlt];
    if (!key.fromMe) candidates.push(key.senderPn, key.participantPn);
    candidates.push(remote);

    for (const candidate of candidates) {
        if (candidate && String(candidate).endsWith("@s.whatsapp.net")) return String(candidate);
    }
    return null;
}

const lidToPnCache = new Map();

function withTimeout(promise, ms) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timeout after ${ms}ms`)), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function readMappingFile(sessionPath, fileName) {
    if (!sessionPath) return null;
    try {
        const raw = fs.readFileSync(path.join(sessionPath, fileName), "utf8");
        const value = JSON.parse(raw);
        const digits = String(value || "").replace(/[^0-9]/g, "");
        return digits || null;
    } catch (e) {
        return null;
    }
}

function lidToPhoneNumber(lidDigits, sessionPath) {
    if (!lidDigits || lidDigits === "N/A") return null;
    if (lidToPnCache.has(lidDigits)) return lidToPnCache.get(lidDigits);
    const pn = readMappingFile(sessionPath, `lid-mapping-${lidDigits}_reverse.json`);
    if (pn) lidToPnCache.set(lidDigits, pn);
    return pn;
}

async function resolveLidToPhoneNumber(lidDigits, { sock, sessionPath } = {}) {
    const lid = String(lidDigits || "").replace(/[^0-9]/g, "");
    if (!lid) return null;

    const lidStore = sock?.signalRepository?.lidMapping;
    if (lidStore && typeof lidStore.getPNForLID === "function") {
        for (const candidate of [lid, `${lid}@lid`]) {
            try {
                const pn = await withTimeout(
                    Promise.resolve(lidStore.getPNForLID(candidate)),
                    1500
                );
                const digits = extractPhoneNumber(pn);
                if (digits !== "N/A") return digits;
            } catch (e) {}
        }
    }

    return lidToPhoneNumber(lid, sessionPath);
}

async function resolvePeerNumber(msg, { sock, sessionPath } = {}) {
    const key = msg?.key || {};
    const remote = String(key.remoteJid || "");
    if (remote.endsWith("@g.us") || remote.endsWith("@broadcast")) return null;

    const directJid = resolvePeerPhoneJid(msg);
    if (directJid) {
        const digits = extractPhoneNumber(directJid);
        if (digits !== "N/A") return digits;
    }

    if (remote.endsWith("@lid")) {
        const lid = extractPhoneNumber(remote);
        if (lid !== "N/A") {
            const resolved = await resolveLidToPhoneNumber(lid, { sock, sessionPath });
            if (resolved) return resolved;
        }
    }

    return null;
}

module.exports = {
    formatJid,
    extractPhoneNumber,
    normalizeJid,
    isPnJid,
    resolvePeerPhoneJid,
    resolvePeerNumber,
    resolveLidToPhoneNumber,
    lidToPhoneNumber,
};
