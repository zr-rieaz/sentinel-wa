const ANSI_PATTERN = /\u001b\[[0-9;]*m/g;

function stripAnsi(value) {
    return String(value ?? "").replace(ANSI_PATTERN, "");
}

module.exports = { stripAnsi };
