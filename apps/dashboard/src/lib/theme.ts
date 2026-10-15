// Light / dark theme for the whole console.
//
// The choice ("light", "dark" or "system") is a per-viewer convenience kept in
// localStorage. <html> carries the resolved theme twice: data-theme drives the
// --healer-* tokens in globals.css, and the light/dark class drives Radix
// Themes (its <Theme appearance="inherit"> reads that class).

export type ThemeChoice = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "healer.theme";

/** Runs inline in <head>, before the first paint, so a dark-theme user never
 * sees a white flash. Healer is dark by default: only an explicit saved
 * "light" choice switches it. Kept dependency-free and wrapped in try/catch:
 * blocked storage (private windows, locked-down browsers) stays dark. */
export const THEME_INIT_SCRIPT = `(function(){try{var c=localStorage.getItem("${THEME_STORAGE_KEY}");var d=c!=="light";var r=document.documentElement;r.setAttribute("data-theme",d?"dark":"light");r.classList.remove("light","dark");r.classList.add(d?"dark":"light");}catch(e){}})();`;

export function readThemeChoice(): ThemeChoice {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // Storage blocked — stay on the default (dark).
  }
  return "system";
}

export function resolveTheme(choice: ThemeChoice): ResolvedTheme {
  if (choice !== "system") return choice;
  return "dark";
}

export function applyTheme(choice: ThemeChoice): ResolvedTheme {
  const resolved = resolveTheme(choice);
  const root = document.documentElement;
  root.setAttribute("data-theme", resolved);
  root.classList.remove("light", "dark");
  root.classList.add(resolved);
  try {
    if (choice === "system") window.localStorage.removeItem(THEME_STORAGE_KEY);
    else window.localStorage.setItem(THEME_STORAGE_KEY, choice);
  } catch {
    // Best effort: the theme still applies for this page view.
  }
  return resolved;
}
