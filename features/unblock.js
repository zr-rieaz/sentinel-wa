const { formatJid } = require("../utils/phoneUtils");

module.exports = {
    name: "unblock",
    needsSock: true,
    aliases: ["unban"],
    description: "Unblock a phone number on WhatsApp",

    ownerOnly: true,
    isWA: true,
    isCLI: true,

    async execute(rawArgs, context) {
        const { sock, isCLI, safeLog, reply } = context;
        const num = rawArgs.split(" ")[0]?.trim();

        if (!num) {
            const msg = "⚠️ Usage: unblock <number>";
            isCLI ? safeLog(`\x1b[31m${msg}\x1b[0m`) : await reply(msg);
            return;
        }

        const jid = formatJid(num);
        const displayNum = jid.split("@")[0];

        try {
            await sock.updateBlockStatus(jid, "unblock");
            const msg = `[+] [UNBLOCK SUCCESS] ${displayNum}`;
            isCLI ? safeLog(`\x1b[32m${msg}\x1b[0m`) : await reply(`✅ ${msg}`);
        } catch (e) {
            const msg = `[✖] [UNBLOCK FAILED] ${e.message}`;
            isCLI ? safeLog(`\x1b[31m${msg}\x1b[0m`) : await reply(`❌ ${msg}`);
        }
    },
};
