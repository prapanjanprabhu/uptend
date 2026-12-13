# 001 — Remove the command palette's open and close animation

- **Status**: DONE
- **Commit**: 97e0cab
- **Severity**: HIGH
- **Category**: 1 Purpose & frequency (with 3 Physicality & origin)
- **Estimated scope**: 1 file (`apps/dashboard/src/app/globals.css`), about 15 added lines

## Problem

The command palette opens on Ctrl/⌘+K, the console's most keyboard-driven surface, used many times a day. `apps/dashboard/src/components/CommandPalette.tsx:23-29` listens for the shortcut, and line 94 renders:

```tsx
/* apps/dashboard/src/components/CommandPalette.tsx:94 — current */
<Dialog.Content className="uptend-palette" size="1" aria-describedby={undefined}>
```

Radix Themes animates every dialog. From `apps/dashboard/node_modules/@radix-ui/themes/styles.css`, inside `@media (prefers-reduced-motion: no-preference)`:

```css
.rt-BaseDialogOverlay:where([data-state='closed']) { animation: rt-dialog-overlay-no-op 160ms cubic-bezier(0.16, 1, 0.3, 1); }
.rt-BaseDialogOverlay:where([data-state='open'])::before { animation: rt-fade-in 200ms cubic-bezier(0.16, 1, 0.3, 1); }
.rt-BaseDialogOverlay:where([data-state='closed'])::before { opacity: 0; animation: rt-fade-out 160ms cubic-bezier(0.16, 1, 0.3, 1); }
.rt-BaseDialogContent:where([data-state='open']) { animation: rt-dialog-content-show 200ms cubic-bezier(0.16, 1, 0.3, 1); }
.rt-BaseDialogContent:where([data-state='closed']) { opacity: 0; animation: rt-dialog-content-hide 100ms cubic-bezier(0.16, 1, 0.3, 1); }
```

The palette centres itself with a transform:

```css
/* apps/dashboard/src/app/globals.css:2435-2446 — current */
.uptend-palette {
  max-width: 560px;
  padding: 0;
  overflow: hidden;
  position: fixed;
  top: 14vh;
  left: 50%;
  transform: translateX(-50%);
  margin: 0;
  background: var(--uptend-surface-raised);
  box-shadow: var(--uptend-shadow-popup);
}
```

This causes two problems:

1. **It animates at all.** The rule for a command palette toggle is "No animation. Ever." (`improve-animations/AUDIT.md` §1, the frequency table). Raycast's palette has none.
2. **It jumps.** While the Radix keyframe runs, its `transform` replaces `translateX(-50%)`. In the running app at 1440 px wide, the palette's left edge sat at x=720 for about 270 ms, then snapped to x=440: a 280 px sideways jump on every open. Closing repeats it.

## Target

The palette and its backdrop appear and disappear instantly. Nothing else changes.

```css
/* target, apps/dashboard/src/app/globals.css, directly after the .uptend-palette block */

/* The palette opens on Ctrl/⌘+K many times a day, so it has no animation: it opens and
   closes instantly. Radix's dialog keyframes would also replace the translateX(-50%)
   centring above while they run, so the palette would jump sideways. */
.rt-BaseDialogContent.uptend-palette {
  animation: none;
}

.rt-BaseDialogOverlay:has(.uptend-palette),
.rt-BaseDialogOverlay:has(.uptend-palette)::before {
  animation: none;
}
```

Why these selectors work:
- Radix wraps its state selectors in `:where()`, so its rules weigh one class.
- `.rt-BaseDialogContent.uptend-palette` and `.rt-BaseDialogOverlay:has(…)` weigh two classes, so they win regardless of stylesheet order.
- With `animation: none`, Radix's Presence unmounts the closed palette immediately, so the closed state's `opacity: 0` is never seen.
- `:has()` is supported in every browser the dashboard targets: Chromium (Edge, WebView2), Safari 15.4+ and Firefox 121+.

## Repo conventions to follow

- Motion decisions are explained in a comment above the rule. Exemplar: the page-entrance comment at `apps/dashboard/src/app/globals.css:2515-2516` ("Moving between console pages happens many times a day, so…").
- Palette styles live together in `apps/dashboard/src/app/globals.css:2435-2500`. Add the new rules there, not in a new file.
- CSS formatting is Prettier's: two-space indent and one selector per line in lists.

## Steps

1. Open `apps/dashboard/src/app/globals.css` and find the `.uptend-palette {` block (currently lines 2435-2446, shown above).
2. Directly after its closing `}`, insert the three rules and the comment from **Target**, exactly as written.
3. Change nothing else: not `.uptend-palette` itself, not `CommandPalette.tsx`, not any other dialog.

## Boundaries

- Do NOT touch the other dialogs. The phone drawer (`.uptend-drawer`) is plan 002, and the remaining Radix dialogs keep their animation.
- Do NOT edit `node_modules`, and do NOT add `!important`.
- Do NOT change markup or the palette's keyboard behaviour.
- Do NOT run `prettier --write` on the whole file, because it would reformat unrelated lines. Format only the lines you add.
- If the `.uptend-palette` block doesn't match the excerpt above (drift since commit 97e0cab), STOP and report instead of improvising.

## Verification

- **Mechanical**, in `apps/dashboard`: `npm run typecheck`, `npm run lint` and `npm test` all pass, with the same 82 tests as before.
- **Run it**: from the repo root, `docker compose up -d --build dashboard`, then open http://localhost:3000 and sign in.
- **Feel check**:
  - Press Ctrl+K. The palette is there on the first frame, already centred, with no fade, slide or scale. Esc removes it instantly.
  - Press Ctrl+K and Esc rapidly ten times. The palette never shows up off-centre.
  - In DevTools' Animations panel at 10% speed, opening the palette records no animation for the palette or its backdrop.
  - In the console, run `requestAnimationFrame(() => console.log(document.querySelector('.uptend-palette').getBoundingClientRect().left))` right after opening it. That first-frame value equals the value read 500 ms later.
  - Below 1024 px wide, the hamburger drawer still animates. This plan must not change it.
- **Done when**: the palette's position is identical on its first frame and when settled, and no animation runs on the palette or its backdrop.
