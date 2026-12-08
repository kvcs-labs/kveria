<!-- Conventional Commit title: feat(scope): description -->

## What & why

<!-- Summarize the change and link the tracking Issue (`Closes #...`) and CarryCtx task (`KVR-XXXX`). -->

## Verification

- [ ] `just check` passes (`bun fmt --check`, `bun check`, `bun lint`, `bun test`, `actionlint`)
- [ ] `just codeql` passes with 0 error alerts
- [ ] Google JSDoc comments added for all new exported APIs
- [ ] No hardcoded filesystem paths, secrets, or unlocalized user-facing strings
