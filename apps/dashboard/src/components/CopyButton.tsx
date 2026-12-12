"use client";

import { useState } from "react";

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard access can be denied (permissions, non-HTTPS context) —
      // the command text is still visible/selectable in the code block.
    }
  }

  return (
    <button type="button" className="uptend-copy-button" onClick={copy}>
      {copied ? "Copied" : label}
    </button>
  );
}
