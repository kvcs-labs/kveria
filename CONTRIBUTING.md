# Contributing to Kveria

Thank you for contributing to `kvcs-labs/kveria`.

## Before You Start

1. Read [`AGENTS.md`](AGENTS.md) and the relevant architecture or specification documents in [`kveria-docs`](https://github.com/kvcs-labs/kveria-docs).
2. Open an issue describing the bug or proposal before starting non-trivial changes, and keep each pull request focused on a single scope.
3. Dependency direction is strictly one-way: `@kveria/*` consumes `@kvcs/core`, never the reverse.

## Language, Style, and Tooling

- **English Only**: Code, identifiers, JSDoc comments, Markdown docs, commit messages, issues, and PRs are written in English; user-facing translations belong strictly in `packages/core/src/i18n/`.
- **Google JS/TS Style**: All exported interfaces, classes, types, constants, and functions require complete JSDoc (`@param`, `@returns`, `@throws`) with no `TODO` placeholders.
- **Pure Bun Toolchain**: Format, type-check, lint, test, and build using Bun (`bun fmt`, `bun check`, `bun lint`, `bun test`, `bun run build`)—do not introduce Prettier, ESLint, or Vite.
- **Third-Party Dependencies**: Any added runtime dependency must be documented in [`THIRD-PARTY.md`](THIRD-PARTY.md) in the same change.

## Local Verification Gates

Run all required checks before opening a PR (install Git hooks once via `just hooks-install`):

```bash
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 bun install --frozen-lockfile
just check
just codeql
gitleaks git --verbose --redact --config .gitleaks.toml .
```

## Commit and Pull Request Process

- Follow the conventional commit format checked by `just commit-check`: `[KVR-N] type(scope): summary` (or `type(scope): summary`).
- Sign off commits (`git commit -s`) to certify the Developer Certificate of Origin.
- Reference the motivating issue with `Closes #<number>`.

## Security and Licensing

- Report vulnerabilities privately via [`SECURITY.md`](SECURITY.md).
- Contributions to `kveria` are licensed under [`LICENSE`](LICENSE) (`GPL-3.0-or-later`), and contributions to `packages/plugin-sdk` are licensed under [`packages/plugin-sdk/LICENSE`](packages/plugin-sdk/LICENSE) (`Apache-2.0`).
