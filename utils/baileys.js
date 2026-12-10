let baileysPromise = null;

function loadBaileys() {
    if (!baileysPromise) {
        baileysPromise = import("@whiskeysockets/baileys").catch((error) => {
            baileysPromise = null;
            throw error;
        });
    }
    return baileysPromise;
}

module.exports = { loadBaileys };
