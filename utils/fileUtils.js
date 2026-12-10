const fs = require("fs");
const path = require("path");

function resolveActualFilePath(inputPath) {
    if (!inputPath) return null;
    if (fs.existsSync(inputPath)) return inputPath;

    try {
        const dir = path.dirname(inputPath);
        const baseName = path.basename(inputPath).toLowerCase();

        if (fs.existsSync(dir)) {
            const files = fs.readdirSync(dir);
            const exactMatch = files.find((f) => f.toLowerCase() === baseName);
            if (exactMatch) return path.join(dir, exactMatch);
        }
    } catch (e) {
        return null;
    }
    return null;
}

function getMimeType(ext) {
    const mimeTypes = {
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".webp": "image/webp",
        ".mp4": "video/mp4",
        ".mkv": "video/x-matroska",
        ".mp3": "audio/mpeg",
        ".txt": "text/plain",
        ".pdf": "application/pdf",
        ".zip": "application/zip",
        ".html": "text/html",
        ".css": "text/css",
    };
    return mimeTypes[ext.toLowerCase()] || "application/octet-stream";
}

function formatSize(bytes) {
    if (bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
}

function mergeAndMoveSync(src, dest) {
    if (!fs.existsSync(src)) return;

    if (!fs.existsSync(dest)) {
        fs.mkdirSync(dest, { recursive: true });
    }

    const items = fs.readdirSync(src);

    for (const item of items) {
        const srcPath = path.join(src, item);
        const destPath = path.join(dest, item);
        const stat = fs.statSync(srcPath);

        if (stat.isDirectory()) {
            mergeAndMoveSync(srcPath, destPath);
            try {
                fs.rmdirSync(srcPath);
            } catch (e) {}
        } else {
            if (item.endsWith(".json") && fs.existsSync(destPath)) {
                try {
                    const oldDataRaw = fs.readFileSync(destPath, "utf-8").trim();
                    const newDataRaw = fs.readFileSync(srcPath, "utf-8").trim();

                    let oldData = oldDataRaw ? JSON.parse(oldDataRaw) : null;
                    let newData = newDataRaw ? JSON.parse(newDataRaw) : null;

                    let mergedData;

                    if (Array.isArray(oldData) && Array.isArray(newData)) {
                        mergedData = oldData.concat(newData);
                    } else if (
                        typeof oldData === "object" &&
                        typeof newData === "object" &&
                        oldData !== null &&
                        newData !== null
                    ) {
                        mergedData = { ...oldData, ...newData };
                    } else {
                        mergedData = newData;
                    }

                    fs.writeFileSync(destPath, JSON.stringify(mergedData, null, 2), "utf-8");
                    fs.unlinkSync(srcPath);
                } catch (e) {
                    fs.copyFileSync(srcPath, destPath);
                    fs.unlinkSync(srcPath);
                }
            } else {
                fs.copyFileSync(srcPath, destPath);
                fs.unlinkSync(srcPath);
            }
        }
    }
}

module.exports = {
    resolveActualFilePath,
    getMimeType,
    formatSize,
    mergeAndMoveSync,
};
