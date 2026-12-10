const fs = require("fs");
const path = require("path");
const os = require("os");
const config = require("../config");
const { formatSize, mergeAndMoveSync } = require("../utils/fileUtils");

let currentPath = fs.existsSync(config.defaultExplorePath)
    ? config.defaultExplorePath
    : process.cwd();

module.exports = {
    name: "fileexplore",
    aliases: ["ls", "cd", "pwd", "mkdir", "rm", "cat", "vmv"],
    description: "Sleek file system navigation & Vault manager for CLI and WA",

    ownerOnly: true,
    isWA: true,
    isCLI: true,

    async execute(rawArgs, context) {
        const sendResponse = async (text) => {
            if (typeof context.reply === "function") {
                await context.reply(text);
            } else if (typeof context.safeLog === "function") {
                context.safeLog(text);
            } else {
                console.log(text);
            }
        };

        const invokedCmd = (context.commandName || "").toLowerCase();
        const inputText = (rawArgs || "").trim();
        const args = inputText.split(" ").filter(Boolean);

        try {
            switch (invokedCmd) {
                case "vmv": {
                    await sendResponse(
                        "⏳ \x1b[36m[Vault Migration]\x1b[0m Merging files without data loss..."
                    );

                    const botVaultDir = config.vault?.localDir || path.join(process.cwd(), "vault");
                    const targetBaseDir =
                        config.vault?.exportDir ||
                        path.join(os.homedir(), "Download", `${config.botName}_vault`);

                    if (!fs.existsSync(botVaultDir)) {
                        return await sendResponse(
                            "🚫 \x1b[31mVault directory not found in bot root.\x1b[0m"
                        );
                    }

                    const mediaSrc = path.join(botVaultDir, "media");
                    const chatsSrc = path.join(botVaultDir, "chats");

                    const mediaDest = path.join(targetBaseDir, "media");
                    const chatsDest = path.join(targetBaseDir, "chats");

                    let report = "📦 \x1b[32m[Vault Migration Complete]\x1b[0m\n\n";

                    if (fs.existsSync(mediaSrc)) {
                        mergeAndMoveSync(mediaSrc, mediaDest);
                        report += `  ├─ 📁 \x1b[33mMedia:\x1b[0m Merged to \`${mediaDest}\`\n`;
                    } else {
                        report += "  ├─ ⚠️ \x1b[33mMedia:\x1b[0m No media folder found.\n";
                    }

                    if (fs.existsSync(chatsSrc)) {
                        mergeAndMoveSync(chatsSrc, chatsDest);
                        report += `  └─ 📁 \x1b[33mChats:\x1b[0m Appended to \`${chatsDest}\`\n`;
                    } else {
                        report += "  └─ ⚠️ \x1b[33mChats:\x1b[0m No chats folder found.\n";
                    }

                    await sendResponse(report.trim());
                    break;
                }

                case "ls": {
                    const targetDir = args[0] ? path.resolve(currentPath, args[0]) : currentPath;

                    try {
                        if (!fs.existsSync(targetDir)) {
                            return await sendResponse(
                                `🚫 \x1b[31mDirectory does not exist:\x1b[0m ${targetDir}`
                            );
                        }

                        const items = fs.readdirSync(targetDir);

                        if (items.length === 0) {
                            return await sendResponse(
                                `📍 \x1b[36m${targetDir}\x1b[0m\n└── \x1b[90m(Empty Directory)\x1b[0m`
                            );
                        }

                        const dirs = [];
                        const files = [];

                        items.forEach((item) => {
                            const fullPath = path.join(targetDir, item);
                            try {
                                const stat = fs.statSync(fullPath);
                                if (stat.isDirectory()) {
                                    dirs.push({ name: item });
                                } else {
                                    files.push({ name: item, size: formatSize(stat.size) });
                                }
                            } catch (e) {
                                files.push({ name: item, size: "Locked" });
                            }
                        });

                        dirs.sort((a, b) => a.name.localeCompare(b.name));
                        files.sort((a, b) => a.name.localeCompare(b.name));

                        const allList = [
                            ...dirs.map((d) => ({ ...d, isDir: true })),
                            ...files.map((f) => ({ ...f, isDir: false })),
                        ];

                        let output = `📍 \x1b[1;34m${targetDir}\x1b[0m\n`;

                        allList.forEach((item, index) => {
                            const isLast = index === allList.length - 1;
                            const prefix = isLast ? "└── " : "├── ";

                            if (item.isDir) {
                                output += `${prefix}\x1b[1;36m📁 ${item.name}/\x1b[0m\n`;
                            } else {
                                output += `${prefix}📄 ${item.name} \x1b[90m(${item.size})\x1b[0m\n`;
                            }
                        });

                        await sendResponse(output.trim());
                    } catch (err) {
                        if (err.code === "EACCES" || err.code === "EPERM") {
                            await sendResponse(
                                `🔒 \x1b[31mAccess Denied:\x1b[0m OS restriction prevents reading this directory.\n📍 Path: ${targetDir}`
                            );
                        } else {
                            await sendResponse(
                                `❌ \x1b[31mUnable to list directory:\x1b[0m ${err.message}`
                            );
                        }
                    }
                    break;
                }

                case "cd": {
                    if (!args[0]) {
                        const defaultPath = config.defaultExplorePath;
                        if (fs.existsSync(defaultPath)) {
                            currentPath = defaultPath;
                            return await sendResponse(
                                `📍 \x1b[32mReset Working Path:\x1b[0m ${currentPath}`
                            );
                        } else {
                            return await sendResponse(
                                `🚫 \x1b[31mConfigured default path unavailable:\x1b[0m ${defaultPath}`
                            );
                        }
                    }

                    const targetPath = path.resolve(currentPath, args[0]);

                    try {
                        if (!fs.existsSync(targetPath)) {
                            return await sendResponse(
                                `🚫 \x1b[31mDirectory not found:\x1b[0m ${targetPath}`
                            );
                        }

                        const stat = fs.statSync(targetPath);
                        if (!stat.isDirectory()) {
                            return await sendResponse(
                                `⚠️ \x1b[33mNot a directory:\x1b[0m ${targetPath}`
                            );
                        }

                        fs.readdirSync(targetPath);

                        currentPath = targetPath;
                        await sendResponse(`📂 \x1b[32mSwitched to:\x1b[0m ${currentPath}`);
                    } catch (err) {
                        if (err.code === "EACCES" || err.code === "EPERM") {
                            await sendResponse(
                                `🔒 \x1b[31mPermission Denied:\x1b[0m OS limits access to restricted System/Root directories.\n📍 Attempted: ${targetPath}`
                            );
                        } else {
                            await sendResponse(
                                `❌ \x1b[31mNavigation Error:\x1b[0m ${err.message}`
                            );
                        }
                    }
                    break;
                }

                case "pwd": {
                    await sendResponse(`📍 \x1b[36mCurrent Path:\x1b[0m ${currentPath}`);
                    break;
                }

                case "mkdir": {
                    if (!args[0]) {
                        return await sendResponse("⚠️ Please provide a folder name.");
                    }

                    const newDir = path.resolve(currentPath, args[0]);
                    if (fs.existsSync(newDir)) {
                        return await sendResponse("⚠️ Folder already exists.");
                    }

                    try {
                        fs.mkdirSync(newDir, { recursive: true });
                        await sendResponse(`✅ \x1b[32mCreated:\x1b[0m ${newDir}`);
                    } catch (err) {
                        await sendResponse(
                            `🔒 \x1b[31mCannot create folder:\x1b[0m ${err.message}`
                        );
                    }
                    break;
                }

                case "rm": {
                    if (!args[0]) {
                        return await sendResponse("⚠️ Specify a file or folder to delete.");
                    }

                    const target = path.resolve(currentPath, args[0]);
                    if (!fs.existsSync(target)) {
                        return await sendResponse("🚫 Target file/folder does not exist.");
                    }

                    const projectRoot = path.resolve(__dirname, "..");
                    const protectedPaths = new Set([
                        path.parse(target).root,
                        os.homedir(),
                        projectRoot,
                        currentPath,
                        ...[
                            "features",
                            "plugins",
                            "ai_engine",
                            "utils",
                            "whatsapp_events",
                            "core",
                            "vault",
                            "node_modules",
                            ".git",
                            ".run",
                            "package.json",
                            "package-lock.json",
                            "index.js",
                            "config.js",
                            "README.md",
                            "LICENSE",
                            ".env",
                        ].map((name) => path.join(projectRoot, name)),
                    ]);
                    if (
                        protectedPaths.has(target) ||
                        projectRoot.startsWith(`${target}${path.sep}`)
                    ) {
                        return await sendResponse("🚫 Refusing to delete a protected path.");
                    }

                    try {
                        const stat = fs.statSync(target);
                        if (stat.isDirectory()) {
                            fs.rmSync(target, { recursive: true, force: true });
                        } else {
                            fs.unlinkSync(target);
                        }
                        await sendResponse(`🗑️ \x1b[32mDeleted:\x1b[0m ${target}`);
                    } catch (err) {
                        await sendResponse(`🔒 \x1b[31mDelete failed:\x1b[0m ${err.message}`);
                    }
                    break;
                }

                case "cat": {
                    if (!args[0]) {
                        return await sendResponse("⚠️ Specify a file to read.");
                    }

                    const filePath = path.resolve(currentPath, args[0]);
                    if (!fs.existsSync(filePath)) {
                        return await sendResponse("🚫 File does not exist.");
                    }

                    try {
                        if (fs.statSync(filePath).isDirectory()) {
                            return await sendResponse("⚠️ Target is a directory, not a file.");
                        }

                        const content = fs.readFileSync(filePath, "utf-8");
                        const truncatedContent =
                            content.length > 3000
                                ? content.slice(0, 3000) + "\n\n...[Content Truncated]"
                                : content;

                        await sendResponse(
                            `📄 \x1b[33mFile: ${path.basename(filePath)}\x1b[0m\n───\n${truncatedContent}`
                        );
                    } catch (err) {
                        await sendResponse(`🔒 \x1b[31mRead Error:\x1b[0m ${err.message}`);
                    }
                    break;
                }

                default:
                    await sendResponse(`🚫 Invalid file explore command: "${invokedCmd}"`);
                    break;
            }
        } catch (error) {
            console.error(`[FILE EXPLORE ERROR]:`, error);
            await sendResponse(`❌ Operation failed: ${error.message}`);
        }
    },
};
