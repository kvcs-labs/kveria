---
"@kveria/plugin-sdk": minor
"@kveria/plugin-host": minor
"@kveria/core": minor
"@kveria/desktop-ipc": minor
"@kveria/workbench-state": minor
"@kveria/workbench-ui": minor
"@kveria/desktop": minor
---

Add safe token-only plugin desktop theme contributions (`contributes.themes` /
`extensions.themes`) and desktop appearance integration:

- canonical `ui:theme` capability in SDK bitmasks, manifest validation,
  `.kvpkg` parsing/verification, lifecycle policy/effective grants, and profile
  consent; active themes are exposed only when actively granted `allow` and
  disappear immediately on revoke, disable, uninstall, Vault narrowing, or
  incompatible upgrade;
- closed semantic token schema (surfaces/text/borders/accent/status/effects/
  scale/font allowlist/motion scale + optional editor syntax), strict bounded
  hex/rgb/rgba/oklch parser, WCAG contrast checks, limits, rejection of raw
  CSS/selectors/URLs/`var()`/expressions/HTML/scripts/external fonts, and
  deterministic compilation to existing host CSS custom properties;
- host parity parser, validated IPC catalog, `PluginThemeRegistry`, Profile
  `appearance.themeId` persistence (`plugin:<pluginId>:<themeId>`), Settings ->
  Appearance plugin theme picker with swatches/source badges, live application,
  reduced-motion support, built-in fallback with localized EN/zh-CN warnings,
  and unit/Playwright coverage.
