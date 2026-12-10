const fs = require("fs");
const path = require("path");

function parseEnv(content) {
    const values = {};
    for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) continue;

        const eq = line.indexOf("=");
        if (eq <= 0) continue;

        const key = line.slice(0, eq).trim();
        let value = line.slice(eq + 1).trim();

        if (
            (value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'"))
        ) {
            value = value.slice(1, -1);
        }

        values[key] = value;
    }
    return values;
}

function loadEnv(file = path.join(__dirname, "..", ".env")) {
    if (!fs.existsSync(file)) return false;

    const values = parseEnv(fs.readFileSync(file, "utf8"));
    for (const [key, value] of Object.entries(values)) {
        if (process.env[key] === undefined) process.env[key] = value;
    }
    return true;
}

module.exports = loadEnv;
module.exports.parseEnv = parseEnv;
