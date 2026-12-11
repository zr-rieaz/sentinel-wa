# Security policy

## Supported versions

Sentinel WA is a personal project. Security fixes are applied to the latest
`main` branch. There are no long-term support branches.

## Reporting a vulnerability

Please do **not** open a public issue for a vulnerability.

Use GitHub's private vulnerability reporting:

<https://github.com/zr-rieaz/sentinel-wa/security/advisories/new>

Include:

- a short description and impact;
- reproduction steps or a proof of concept;
- affected version or commit;
- any suggested fix.

You can expect an acknowledgement within a few days. This is a volunteer
project, so please allow reasonable time before public disclosure.

## Scope

In scope:

- authentication or authorization bypasses (owner checks, AI access, tool
  approvals);
- path traversal or symlink escapes in file tools;
- remote code execution through the bot, plugins, or AI tool parsing;
- credential or session leaks through logs, replies, or git;
- denial of service that persists across restarts.

Out of scope:

- WhatsApp account bans or restrictions caused by automated use;
- vulnerabilities in Baileys, WhatsApp, Node.js, or third-party gateways;
- social engineering of the owner;
- deployments that deliberately disable owner checks or approval gates;
- physical access to a device with an unlocked vault.

## Design assumptions

- One trusted operator controls the machine and the `.env` file.
- `vault/account_auth/` is as sensitive as a password.
- Local plugins and AI-written project files execute with the bot's OS
  permissions. Only load code you trust.
- The Unix control socket is protected by filesystem permissions and must stay
  on a local filesystem.
- The AI gateway is trusted infrastructure. A malicious gateway can read every
  prompt sent to it.
- AI memory is a recent per-chat transcript, not an archive. It includes messages
  from other participants, even those who cannot trigger the AI, and is sent to
  the configured gateway on the next AI request. Speaker labels are context, not
  authorization. A chat transcript is shared by its participants; the assistant
  may reference earlier messages from one participant when replying to another.
- Non-owner AI sessions are chat-only. They never receive the tool catalogue,
  and tool authorization is enforced in code rather than by the model.

## Hardening checklist

- Keep `AI_ALLOW_PUBLIC=false`.
- Keep `OWNER_NUMBERS` complete and digits-only.
- Use `AI_MAX_HISTORY` to bound how much recent chat context leaves the machine.
- Never commit `.env`, `vault/`, `plugins/`, or `scheduler_tasks.json`.
- Use a dedicated WhatsApp number where possible.
- Keep Node.js and dependencies updated; run `npm audit` periodically.
- Restrict OS permissions on the project directory (`chmod 700`).
- Review AI-proposed file writes before approving them.
