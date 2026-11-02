import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Bricolage_Grotesque, Figtree, JetBrains_Mono } from "next/font/google";
import { Theme } from "@radix-ui/themes";
import "@radix-ui/themes/styles.css";
import "./globals.css";

// Bricolage Grotesque for headings, Figtree for body text and one mono face for IDs,
// logs and code. next/font self-hosts all three at build time, so there is no
// external font request at runtime.
const figtree = Figtree({ subsets: ["latin"], variable: "--font-body-face", display: "swap" });
const bricolage = Bricolage_Grotesque({
  subsets: ["latin"],
  variable: "--font-heading-face",
  display: "swap",
});
const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "Sentrix Console", template: "%s · Sentrix Console" },
  description: "Self-hosted deployment and application-management platform.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#ffffff",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      data-theme="light"
      className={`light ${figtree.variable} ${bricolage.variable} ${jetbrainsMono.variable}`}
    >
      <body>
        <Theme
          appearance="light"
          accentColor="violet"
          grayColor="slate"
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
