import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { JetBrains_Mono, Manrope, Sora } from "next/font/google";
import { Theme } from "@radix-ui/themes";
import "@radix-ui/themes/styles.css";
import "./globals.css";

// Sora for headings and the wordmark (geometric, with the same soft round forms as the
// logo mark), Manrope for body text and UI, and one mono face for IDs, logs and code.
// next/font self-hosts all three at build time, so there is no external font request
// at runtime. The installer (agent/cmd/uptend-platform-setup/setup_ui.html) embeds
// the same two faces.
const manrope = Manrope({ subsets: ["latin"], variable: "--font-body-face", display: "swap" });
const sora = Sora({ subsets: ["latin"], variable: "--font-heading-face", display: "swap" });
const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "Uptend Console", template: "%s · Uptend Console" },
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
      className={`light ${manrope.variable} ${sora.variable} ${jetbrainsMono.variable}`}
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
