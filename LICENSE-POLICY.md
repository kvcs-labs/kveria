# Kveria Licensing Policy (`v0.0.1` Incubation)

During `v0.0.1` private incubation, repositories remain private pending final license selection ahead of `v0.1.0` public release.

## Planned Open-Core License Split

| Surface                                                                  | Target License                                                 | Rationale                                                                                                    |
| :----------------------------------------------------------------------- | :------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------- |
| Desktop Application (`@kveria/desktop`, `@kveria/core`, bundled plugins) | `GPL-3.0-or-later`                                             | Ensures modifications and downstream commercial distributions of the desktop workbench remain open source.   |
| Plugin SDK & Extension Contracts (`@kveria/plugin-sdk`)                  | `Apache-2.0` / `MIT`                                           | Allows third-party and community plugins across diverse licenses to target the Kveria extension API cleanly. |
| CLI & Companion Packages (`@kveria/cli`)                                 | `GPL-3.0-or-later` or `Apache-2.0` (finalized before `v0.1.0`) | Tracks host redistribution requirements while keeping automation ergonomic.                                  |

Adding any third-party runtime dependency requires an entry in [`THIRD-PARTY.md`](THIRD-PARTY.md) in the same change.
