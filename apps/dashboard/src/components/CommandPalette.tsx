"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Dialog } from "@radix-ui/themes";
import { MagnifyingGlassIcon } from "@radix-ui/react-icons";

export interface PaletteItem {
  href: string;
  label: string;
  description: string;
}

/** "Search pages" in the command bar: opens a quick-jump dialog, also on
 * Ctrl/⌘+K. Filters by name or description; arrow keys move, Enter opens. */
export function CommandPalette({ items }: { items: PaletteItem[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return items;
    // A page whose name starts with the text comes first, then names that
    // contain it, then pages whose description mentions it — so "rep" opens
    // Reports, not Applications ("...Git repository").
    const rank = (item: PaletteItem) => {
      const label = item.label.toLowerCase();
      if (label.startsWith(needle)) return 0;
      if (label.includes(needle)) return 1;
      if (item.description.toLowerCase().includes(needle)) return 2;
      return -1;
    };
    return items
      .map((item) => ({ item, score: rank(item) }))
      .filter((entry) => entry.score >= 0)
      .sort((a, b) => a.score - b.score)
      .map((entry) => entry.item);
  }, [items, query]);

  useEffect(() => setActive(0), [query]);

  useEffect(() => {
    listRef.current?.children[active]?.scrollIntoView?.({ block: "nearest" });
  }, [active]);

  function go(item: PaletteItem | undefined) {
    if (!item) return;
    setOpen(false);
    router.push(item.href);
  }

  function onInputKey(event: React.KeyboardEvent) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((i) => Math.min(i + 1, matches.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      go(matches[active]);
    }
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <Dialog.Trigger>
        <button type="button" className="uptend-commandbar-search" aria-label="Search pages">
          <MagnifyingGlassIcon width={14} height={14} />
          <span className="uptend-commandbar-search-label">Search pages</span>
          <kbd className="uptend-kbd">Ctrl K</kbd>
        </button>
      </Dialog.Trigger>
      <Dialog.Content className="uptend-palette" size="1" aria-describedby={undefined}>
        <Dialog.Title className="uptend-visually-hidden">Search pages</Dialog.Title>
        <div className="uptend-palette-input">
          <MagnifyingGlassIcon width={16} height={16} />
          <input
            autoFocus
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="uptend-palette-list"
            aria-activedescendant={matches[active] ? `uptend-palette-${active}` : undefined}
            aria-label="Search pages"
            placeholder="Go to a page…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onInputKey}
          />
        </div>
        {matches.length === 0 ? (
          <p className="uptend-palette-empty">No pages match “{query}”.</p>
        ) : (
          <ul id="uptend-palette-list" role="listbox" className="uptend-palette-list" ref={listRef}>
            {matches.map((item, index) => (
              <li
                key={item.href}
                id={`uptend-palette-${index}`}
                role="option"
                aria-selected={index === active}
                data-active={index === active || undefined}
                onMouseEnter={() => setActive(index)}
                onClick={() => go(item)}
              >
                <span className="uptend-palette-label">{item.label}</span>
                <span className="uptend-palette-description">{item.description}</span>
              </li>
            ))}
          </ul>
        )}
      </Dialog.Content>
    </Dialog.Root>
  );
}
