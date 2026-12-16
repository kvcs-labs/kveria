/**
 * Pre-paint theme initializer loaded synchronously via `<script src="./dist/theme-init.js">`
 * without inline script blocks so `DEFAULT_DESKTOP_CSP` (`script-src 'self'`) holds everywhere.
 */
(() => {
  try {
    const savedTheme = localStorage.getItem("kveria.theme");
    if (
      savedTheme === "light" ||
      savedTheme === "dark" ||
      savedTheme === "system" ||
      savedTheme === "obsidian" ||
      savedTheme === "midnight" ||
      savedTheme === "sepia" ||
      savedTheme === "rose" ||
      savedTheme === "nord" ||
      savedTheme === "tokyo-night" ||
      savedTheme === "gruvbox" ||
      savedTheme === "catppuccin" ||
      savedTheme === "solarized" ||
      savedTheme === "everforest"
    ) {
      document.documentElement.dataset.theme = savedTheme;
    }
    const savedAccent = localStorage.getItem("kveria.accent");
    if (
      savedAccent === "indigo" ||
      savedAccent === "blue" ||
      savedAccent === "teal" ||
      savedAccent === "emerald" ||
      savedAccent === "rose" ||
      savedAccent === "amber" ||
      savedAccent === "slate"
    ) {
      document.documentElement.dataset.accent = savedAccent;
    }
    const savedDensity = localStorage.getItem("kveria.density");
    if (savedDensity === "comfortable" || savedDensity === "compact") {
      document.documentElement.dataset.density = savedDensity;
    }
    const savedCorner = localStorage.getItem("kveria.cornerStyle");
    if (
      savedCorner === "sharp" ||
      savedCorner === "m3" ||
      savedCorner === "pill"
    ) {
      document.documentElement.dataset.cornerStyle = savedCorner;
    }
    const savedMotion = localStorage.getItem("kveria.motionSpeed");
    if (
      savedMotion === "snappy" ||
      savedMotion === "standard" ||
      savedMotion === "slow" ||
      savedMotion === "reduced"
    ) {
      document.documentElement.dataset.motion = savedMotion;
    }
  } catch {
    // Ignore storage unavailability under restricted contexts.
  }
})();
