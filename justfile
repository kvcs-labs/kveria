# Kveria monorepo quality gates. Always invoke via `just <recipe>`.
set shell := ["bash", "-euo", "pipefail", "-c"]

default:
    @just --list

install:
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 bun install --frozen-lockfile

deps:
    @test -d node_modules || { echo "Dependencies are not installed; run 'just install'" >&2; exit 1; }

fmt:
    bun fmt --no-script .

fmt-files *files:
    bun fmt --no-script {{files}}

fmt-check:
    bun fmt --no-script --check .

fmt-check-files *files:
    bun fmt --no-script --check {{files}}

typecheck: deps
    bun check --no-script

lint: deps
    bun lint --no-script

test: deps
    bun test tests/unit tests/cli

e2e: deps
    bun test tests/e2e/cli-e2e.test.ts
    ./node_modules/.bin/playwright test

build: deps
    bun run scripts/build-all.ts

desktop: build
    @electron_bin="$(command -v electron || true)"; \
    if [ -z "$electron_bin" ] && command -v nix >/dev/null 2>&1; then \
        electron_bin="$(nix path-info nixpkgs#electron 2>/dev/null || true)"; \
        if [ -n "$electron_bin" ] && [ -x "$electron_bin/bin/electron" ]; then \
            electron_bin="$electron_bin/bin/electron"; \
        else \
            electron_bin=""; \
        fi; \
    fi; \
    if [ -z "$electron_bin" ]; then \
        electron_bin="$(compgen -G '/nix/store/*-electron-*/bin/electron' | sort -V | tail -n1 || true)"; \
    fi; \
    if [ -z "$electron_bin" ] || [ ! -x "$electron_bin" ]; then \
        echo "Electron binary not found on PATH or in /nix/store; install electron to launch Kveria Desktop." >&2; \
        exit 1; \
    fi; \
    exec "$electron_bin" apps/desktop/dist/electron-main.mjs

release-gate: check build e2e
    @if command -v gitleaks >/dev/null 2>&1; then gitleaks git --config .gitleaks.toml .; else echo "gitleaks not installed; skipping secret scan" >&2; fi

lint-ci:
    actionlint -color=false

lint-nix:
    nix-instantiate --parse flake.nix >/dev/null

codeql:
    rm -rf .codeql-db sarif-results
    mkdir -p sarif-results
    printf 'paths-ignore:\n  - "**/dist/**"\n  - "dist/**"\n  - "**/build/**"\n  - "build/**"\n  - "**/coverage/**"\n  - "coverage/**"\n' > sarif-results/codeql-config.yml
    codeql database create .codeql-db --language=javascript --build-mode=none --codescanning-config=sarif-results/codeql-config.yml --overwrite
    codeql database analyze .codeql-db codeql/javascript-queries --format=sarifv2.1.0 --output=sarif-results/js.sarif
    @jq -e '[.runs[].results[]?] | length == 0' sarif-results/js.sarif >/dev/null
    rm -rf .codeql-db sarif-results

commit-check message=".git/COMMIT_EDITMSG":
    @head -n1 "{{message}}" | grep -Eq '^(\[KVR-[0-9]+\] )?(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([a-z0-9._/-]+\))?!?: .+' || { echo "Invalid commit subject in {{message}}" >&2; exit 1; }

hooks-install: deps
    ./node_modules/.bin/lefthook install

check: fmt-check typecheck lint test lint-ci lint-nix
