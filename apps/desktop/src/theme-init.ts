/**
 * Pre-paint theme initializer loaded synchronously via `<script src="./dist/theme-init.js">`
 * without inline script blocks so `DEFAULT_DESKTOP_CSP` (`script-src 'self'`) holds everywhere.
 */
(() => {
  const HEX_COLOR_6_RE = /^#[0-9a-fA-F]{6}$/;
  const PRESET_ACCENTS = new Set([
    "indigo",
    "blue",
    "teal",
    "emerald",
    "rose",
    "amber",
    "slate",
  ]);
  const THEMES = new Set([
    "light",
    "dark",
    "system",
    "obsidian",
    "midnight",
    "sepia",
    "rose",
    "nord",
    "tokyo-night",
    "gruvbox",
    "catppuccin",
    "solarized",
    "everforest",
  ]);

  try {
    const root = document.documentElement;
    const savedTheme = localStorage.getItem("kveria.theme");
    if (savedTheme !== null && THEMES.has(savedTheme)) {
      root.dataset.theme = savedTheme;
    }
    const savedAccent = localStorage.getItem("kveria.accent");
    if (savedAccent !== null && PRESET_ACCENTS.has(savedAccent)) {
      root.dataset.accent = savedAccent;
    } else if (savedAccent !== null && HEX_COLOR_6_RE.test(savedAccent)) {
      // Mirrors `hexToOklchHueChroma` in `theme-applier.ts` so the pre-paint
      // custom accent matches React hydration exactly.
      const rRaw = Number.parseInt(savedAccent.slice(1, 3), 16) / 255;
      const gRaw = Number.parseInt(savedAccent.slice(3, 5), 16) / 255;
      const bRaw = Number.parseInt(savedAccent.slice(5, 7), 16) / 255;
      const r =
        rRaw <= 0.04045 ? rRaw / 12.92 : Math.pow((rRaw + 0.055) / 1.055, 2.4);
      const g =
        gRaw <= 0.04045 ? gRaw / 12.92 : Math.pow((gRaw + 0.055) / 1.055, 2.4);
      const b =
        bRaw <= 0.04045 ? bRaw / 12.92 : Math.pow((bRaw + 0.055) / 1.055, 2.4);

      const l = Math.cbrt(
        0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b,
      );
      const m = Math.cbrt(
        0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b,
      );
      const s = Math.cbrt(
        0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b,
      );

      const okA = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
      const okB = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;

      const rawChroma = Math.hypot(okA, okB);
      let hue = 250;
      let chroma = 0;
      if (rawChroma >= 0.004) {
        const rawHue = (Math.atan2(okB, okA) * 180) / Math.PI;
        hue = Math.round((rawHue < 0 ? rawHue + 360 : rawHue) * 100) / 100;
        chroma = Math.round(Math.min(0.22, rawChroma) * 10000) / 10000;
      }
      root.dataset.accent = savedAccent;
      if (
        root.style !== undefined &&
        root.style !== null &&
        typeof root.style.setProperty === "function"
      ) {
        root.style.setProperty("--md-primary-hue", String(hue));
        root.style.setProperty("--md-primary-chroma", String(chroma));
      }
    }
    const savedDensity = localStorage.getItem("kveria.density");
    if (savedDensity === "comfortable" || savedDensity === "compact") {
      root.dataset.density = savedDensity;
    }
    const savedCorner = localStorage.getItem("kveria.cornerStyle");
    if (
      savedCorner === "sharp" ||
      savedCorner === "m3" ||
      savedCorner === "pill"
    ) {
      root.dataset.cornerStyle = savedCorner;
    }
    const savedMotion = localStorage.getItem("kveria.motionSpeed");
    if (
      savedMotion === "snappy" ||
      savedMotion === "standard" ||
      savedMotion === "slow" ||
      savedMotion === "reduced"
    ) {
      root.dataset.motion = savedMotion;
    }
  } catch {
    // Ignore storage unavailability under restricted contexts.
  }
})();
