"use client";

import { useEffect, useState } from "react";
import { MoonIcon, SunIcon } from "@radix-ui/react-icons";
import { Tooltip } from "@radix-ui/themes";
import {
  applyTheme,
  readThemeChoice,
  resolveTheme,
  type ResolvedTheme,
} from "@/lib/theme";

/** Command-bar button that flips between the light and dark theme. The first
 * click after "follow the system" saves an explicit choice. */
export function ThemeToggle() {
  // null until mounted: the real theme is only known in the browser.
  const [theme, setTheme] = useState<ResolvedTheme | null>(null);

  useEffect(() => {
    setTheme(resolveTheme(readThemeChoice()));
  }, []);

  const next: ResolvedTheme = theme === "dark" ? "light" : "dark";
  const label = `Switch to ${next} theme`;

  return (
    <Tooltip content={label}>
      <button
        type="button"
        className="healer-commandbar-icon"
        aria-label={label}
        onClick={() => setTheme(applyTheme(next))}
      >
        {theme === "dark" ? <SunIcon width={16} height={16} /> : <MoonIcon width={16} height={16} />}
      </button>
    </Tooltip>
  );
}
