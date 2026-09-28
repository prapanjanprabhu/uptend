import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Inter, JetBrains_Mono } from "next/font/google";
import { Theme } from "@radix-ui/themes";
import "@radix-ui/themes/styles.css";
import "./globals.css";

// UI text (Inter) and IDs/logs/diffs (JetBrains Mono), per the design spec.
// next/font self-hosts these at build time — no external font CDN request
// at runtime, consistent with this being an on-prem/offline-capable app.
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Healer",
  description: "Self-hosted deployment and application-management platform.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`dark ${inter.variable} ${jetbrainsMono.variable}`}
      style={{ colorScheme: "dark" }}
    >
      <body>
        <Theme
          appearance="dark"
          accentColor="ruby"
          grayColor="slate"
          radius="large"
          scaling="100%"
          panelBackground="translucent"
        >
          {children}
        </Theme>
      </body>
    </html>
  );
}
