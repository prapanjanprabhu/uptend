import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { DM_Sans, JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import { Theme } from "@radix-ui/themes";
import "@radix-ui/themes/styles.css";
import "./globals.css";

// Plus Jakarta Sans for headings, DM Sans for body text and one mono face for IDs,
// logs and code. next/font self-hosts all three at build time, so there is no
// external font request at runtime.
const dmSans = DM_Sans({ subsets: ["latin"], variable: "--font-body-face", display: "swap" });
const jakarta = Plus_Jakarta_Sans({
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
  title: { default: "Gwings Console", template: "%s · Gwings Console" },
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
      className={`light ${dmSans.variable} ${jakarta.variable} ${jetbrainsMono.variable}`}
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
