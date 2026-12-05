// Light and dark follow the OS (prefers-color-scheme) and update live. The header button flips the
// theme. There is no "System" setting: when the OS theme changes, any manual choice is cleared.
// Keep in sync with public/theme-boot.js.
import { createSignal } from "solid-js";

type Theme = "light" | "dark";
const KEY = "library-toolbox-theme";

const query = window.matchMedia("(prefers-color-scheme: dark)");
const systemTheme = (): Theme => (query.matches ? "dark" : "light");

function readOverride(): Theme | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "null");
    if (saved && saved.system === systemTheme() && (saved.theme === "light" || saved.theme === "dark")) {
      return saved.theme;
    }
    if (saved) localStorage.removeItem(KEY);
  } catch {
    /* ignore a corrupt value */
  }
  return null;
}

const [theme, setThemeSignal] = createSignal<Theme>(readOverride() ?? systemTheme());
export { theme };

function apply(t: Theme) {
  document.documentElement.classList.toggle("dark", t === "dark");
  document.documentElement.style.colorScheme = t;
  setThemeSignal(t);
}

export function initTheme() {
  apply(readOverride() ?? systemTheme());
  query.addEventListener("change", () => {
    localStorage.removeItem(KEY);
    apply(systemTheme());
  });
}

export function toggleTheme() {
  const next: Theme = theme() === "dark" ? "light" : "dark";
  localStorage.setItem(KEY, JSON.stringify({ system: systemTheme(), theme: next }));
  apply(next);
}