# Changesets

Run `bun run changeset` inside the repository root to record version bumps and release notes for publishable `@kveria/*` packages before opening a PR.

Private workspace packages (such as `@kveria/desktop`) are versioned with
`privatePackages.version: true` but are not tagged or published
(`privatePackages.tag: false`); `changeset publish` skips private packages.
Release metadata-only changes that do not require another package bump use an
empty changeset (`./node_modules/.bin/changeset add --empty`) so
`changeset status` passes on release branches.
