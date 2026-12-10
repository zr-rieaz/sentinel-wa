const fs = require("fs");
const path = require("path");

function isPidAlive(targetPid) {
    const pid = Number(targetPid);
    if (!Number.isInteger(pid) || pid <= 0) return false;

    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        if (error.code === "EPERM") return true;
        if (error.code === "ESRCH") return false;
        return true;
    }
}

function readLockPid(lockFile) {
    try {
        const raw = fs.readFileSync(lockFile, "utf8").trim();
        const pid = Number(raw);
        return Number.isInteger(pid) && pid > 0 ? pid : null;
    } catch (error) {
        return null;
    }
}

function acquireProcessLock(lockFile) {
    const file = path.resolve(lockFile);
    fs.mkdirSync(path.dirname(file), { recursive: true });

    for (;;) {
        try {
            const fd = fs.openSync(file, "wx");
            fs.writeSync(fd, `${process.pid}\n`);
            fs.closeSync(fd);

            let released = false;
            return {
                file,
                pid: process.pid,
                release() {
                    if (released) return;
                    released = true;
                    try {
                        const pid = readLockPid(file);
                        if (pid === process.pid) fs.unlinkSync(file);
                    } catch (error) {}
                },
            };
        } catch (error) {
            if (error.code !== "EEXIST") throw error;

            const holder = readLockPid(file);
            if (holder && isPidAlive(holder)) {
                const pidLabel = holder === process.pid ? `${holder} (this process)` : `${holder}`;
                const conflict = new Error(
                    `another sentinel-wa instance is already running (pid ${pidLabel})`
                );
                conflict.code = "ELOCKED";
                conflict.pid = holder;
                throw conflict;
            }

            try {
                fs.unlinkSync(file);
            } catch (unlinkError) {
                if (unlinkError.code !== "ENOENT") throw unlinkError;
            }
        }
    }
}

module.exports = { acquireProcessLock };
