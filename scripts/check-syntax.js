const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const SKIP_DIRS = new Set(["node_modules", ".git", "vault", ".run", "coverage"]);

function collectFiles(directory, files) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        if (entry.isDirectory()) {
            if (SKIP_DIRS.has(entry.name)) continue;
            collectFiles(path.join(directory, entry.name), files);
            continue;
        }
        if (entry.isFile() && entry.name.endsWith(".js")) {
            files.push(path.join(directory, entry.name));
        }
    }
}

const files = [];
collectFiles(ROOT, files);
files.sort();

const failures = [];
for (const file of files) {
    const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
    if (result.status !== 0) {
        failures.push({ file: path.relative(ROOT, file), output: result.stderr.trim() });
    }
}

if (failures.length === 0) {
    console.log(`✅ Syntax check passed for ${files.length} JavaScript files.`);
    process.exit(0);
}

console.error(`❌ Syntax check failed for ${failures.length} file(s):`);
for (const failure of failures) {
    console.error(`\n${failure.file}\n${failure.output}`);
}
process.exit(1);
