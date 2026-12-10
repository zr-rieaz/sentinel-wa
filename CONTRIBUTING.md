# Contributing

Thanks for considering a contribution. Sentinel WA is a small, opinionated
project optimized for personal deployments on Termux and Linux.

## Before you start

- Open an issue for anything larger than a bug fix or documentation change.
- Do not commit personal data, real phone numbers, session files, vault
  contents, plugin code, or API keys.
- Do not add telemetry, analytics, or a mandatory cloud service.

## Development setup

```bash
git clone https://github.com/zr-rieaz/sentinel-wa.git
cd sentinel-wa
cp .env.example .env
npm install
npm run check
npm test
```

Node 20+ and `git` are required. `npm install` fetches all dependencies from
the npm registry.

## Code style

- CommonJS, 4-space indentation, 100-column Prettier formatting.
- **No inline comments.** The codebase is intentionally comment-free; use clear
  names, small functions, and documentation under `docs/` instead.
- Keep modules focused. Transport code does not belong in features; prompt
  policy does not belong in the gateway client.
- Prefer standard Node APIs over new dependencies. Every dependency must earn
  its place, especially on Termux.
- Do not log credentials, phone numbers, message bodies, or API keys.

Run the full local gate before opening a pull request:

```bash
npm run lint
npm test
```

`npm run lint` performs a syntax check across every `.js` file (including local
plugins) and verifies Prettier formatting. Use `npm run format` to fix
formatting.

## Tests

Tests use the built-in `node:test` runner and live in `test/*.test.js`. Add a
test for every behavioral fix. Prefer pure functions and dependency injection
over global state. If you need a Baileys fixture, keep it minimal and do not
commit session material.

## Pull requests

- Keep the diff focused; one concern per PR.
- Describe the user-visible behavior and the failure mode being fixed.
- Include test evidence (`npm test` output or a short description).
- Update `README.md` or `docs/` when behavior, configuration, or commands
  change.
- Do not bump dependency versions unrelated to the change.

## Security

Never open a public issue for a vulnerability. Follow [SECURITY.md](SECURITY.md).

## License

By contributing, you agree that your contribution is licensed under the MIT
License in [LICENSE](LICENSE).
