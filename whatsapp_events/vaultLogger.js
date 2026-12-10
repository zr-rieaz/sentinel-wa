const config = require("../config");
const { saveMessageToVault, saveMediaToVault } = require("../utils/vaultHelper");
const { extractPhoneNumber, resolvePeerNumber } = require("../utils/phoneUtils");

const messageStore = new Map();

function initVaultLogger() {
    if (!global.botEvents) {
        setTimeout(initVaultLogger, 100);
        return;
    }

    global.botEvents.on("message:upsert", async ({ sock, msg, messageType, rawText }) => {
        try {
            if (!msg || !msg.message) return;

            const remoteJid = msg.key?.remoteJid;
            if (!remoteJid) return;

            const isGroup = remoteJid.endsWith("@g.us");
            const isStatus = remoteJid === "status@broadcast";
            const isFromMe = msg.key.fromMe;
            const msgId = msg.key.id;

            const cleanId = remoteJid.split("@")[0];
            const senderJid = msg.key.participant || remoteJid;
            const realPhone = extractPhoneNumber(
                msg.key.participantPn || msg.key.senderPn || senderJid
            );

            let peerNumber = null;
            if (!isGroup && !isStatus) {
                peerNumber = await resolvePeerNumber(msg, {
                    sock,
                    sessionPath: config.sessionPath,
                });
            }

            const fileName = isStatus
                ? `status_${realPhone !== "N/A" ? realPhone : cleanId}`
                : isGroup
                  ? `group_${cleanId}`
                  : peerNumber || (realPhone !== "N/A" ? realPhone : cleanId);

            const deletedMessage = msg.message.protocolMessage;
            if (deletedMessage && deletedMessage.type === 0) {
                const deletedId = deletedMessage.key?.id;
                const savedMsg = deletedId ? messageStore.get(deletedId) : null;

                saveMessageToVault(fileName, {
                    messageId: msgId,
                    fromMe: isFromMe,
                    deleted: true,
                    deletedMessageId: deletedId || null,
                    text: savedMsg?.text ? `[deleted] ${savedMsg.text}` : "[deleted message]",
                    timestamp: new Date().toISOString(),
                });
                return;
            }

            let mediaPath = null;
            if (
                [
                    "imageMessage",
                    "videoMessage",
                    "audioMessage",
                    "documentMessage",
                    "stickerMessage",
                ].includes(messageType)
            ) {
                mediaPath = await saveMediaToVault(msg, messageType);
            }

            const textForVault = rawText || (mediaPath ? `[Media File Saved: ${mediaPath}]` : "");

            if (textForVault || mediaPath) {
                const now = new Date();
                const timeString = now.toLocaleTimeString("en-US", {
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                    hour12: true,
                });
                const dateString = now.toISOString().split("T")[0];

                const messageData = {
                    messageId: msgId,
                    fromMe: isFromMe,
                    text: textForVault,
                    timestamp: `${dateString} ${timeString}`,
                };

                if (peerNumber) messageData.chatPhone = peerNumber;

                if (mediaPath) messageData.media = mediaPath;

                if (!isFromMe) {
                    messageData.senderDetails = {
                        name: msg.pushName || "Unknown",
                        phone: realPhone,
                        uid: senderJid,
                    };
                }

                saveMessageToVault(fileName, messageData);
            }

            messageStore.set(msgId, { text: rawText, sender: remoteJid });
            const storeLimit = config.vault?.vaultLoggerStoreLimit || 500;
            if (messageStore.size > storeLimit) {
                messageStore.delete(messageStore.keys().next().value);
            }
        } catch (error) {
            console.error("❌ Error in VaultLogger:", error);
        }
    });
}

initVaultLogger();

module.exports = { initVaultLogger };
