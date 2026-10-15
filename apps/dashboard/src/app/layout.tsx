import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Inter, JetBrains_Mono } from "next/font/google";
import { Theme } from "@radix-ui/themes";
import "@radix-ui/themes/styles.css";
import "./globals.css";
import { THEME_INIT_SCRIPT } from "@/lib/theme";

// UI text falls back to Inter where Segoe UI isn't installed (see the font
// stack in globals.css); IDs, logs and diffs use JetBrains Mono. next/font
// self-hosts both at build time — no external font CDN request at runtime,
// consistent with this being an on-prem/offline-capable app.
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "Healer Console", template: "%s · Healer Console" },
  description: "Self-hosted deployment and application-management platform.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0a0b0e",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  // data-theme and the light/dark class are set by THEME_INIT_SCRIPT before
  // the first paint (an explicit saved "light" choice, else dark), so the server
  // render can't know them — hence suppressHydrationWarning on <html>.
  return (
    <html
      lang="en"
      data-theme="dark"
      className={`dark ${inter.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        <Theme
          appearance="inherit"
          accentColor="crimson"
          grayColor="sand"
          radius="small"
          scaling="100%"
          panelBackground="solid"
        >
          {children}
        </Theme>
      </body>
    </html>
  );
}
