// Applies the light/dark class before first paint. Keep in sync with src/lib/theme.ts.
// The theme follows the OS. A manual choice is kept only while the OS theme is the one it was made under.
(function () {
  var system = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  var mode = system;
  try {
    var saved = JSON.parse(localStorage.getItem("library-toolbox-theme") || "null");
    if (saved && saved.system === system && (saved.theme === "light" || saved.theme === "dark")) {
      mode = saved.theme;
    } else if (saved) {
      localStorage.removeItem("library-toolbox-theme");
    }
  } catch (e) {}
  var root = document.documentElement;
  root.classList.toggle("dark", mode === "dark");
  root.style.colorScheme = mode;
})();