/**
 * Pre-paint theme initializer loaded synchronously via `<script src="./dist/theme-init.js">`
 * without inline script blocks so `DEFAULT_DESKTOP_CSP` (`script-src 'self'`) holds everywhere.
 */
(() => {
  try {
    const saved = localStorage.getItem("kveria.theme");
    if (saved === "light" || saved === "dark") {
      document.documentElement.dataset.theme = saved;
    }
  } catch {
    // Ignore storage unavailability under restricted contexts.
  }
})();
