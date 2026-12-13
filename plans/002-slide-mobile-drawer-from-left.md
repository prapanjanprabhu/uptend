# 002 — Slide the phone navigation drawer in from the left edge

- **Status**: DONE
- **Commit**: 97e0cab
- **Severity**: MEDIUM
- **Category**: 3 Physicality & origin
- **Estimated scope**: 1 file (`apps/dashboard/src/app/globals.css`), about 25 added lines

## Problem

Below 1024 px the console's sidebar becomes a drawer, opened from the hamburger in the command bar (`apps/dashboard/src/components/AppShell.tsx:185-187` describes it as "a slide-in drawer"). It is a Radix Themes dialog:

```tsx
/* apps/dashboard/src/components/AppShell.tsx:231 — current */
<Dialog.Content className="uptend-drawer" aria-describedby={undefined}>
```

```css
/* apps/dashboard/src/app/globals.css:550-565 — current */
.uptend-drawer {
  width: min(300px, 86vw);
  max-width: none;
  height: 100vh;
  height: 100dvh; /* the visible height on phones, not behind the browser bars */
  max-height: 100vh;
  max-height: 100dvh;
  position: fixed;
  inset: 0 auto 0 0;
  border-radius: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  background: var(--uptend-surface-raised);
  box-shadow: var(--uptend-shadow-popup);
}
```

There is no motion rule for `.uptend-drawer`, so it inherits Radix's centred dialog pop:

```css
/* apps/dashboard/node_modules/@radix-ui/themes/styles.css, inside @media (prefers-reduced-motion: no-preference) */
.rt-BaseDialogContent:where([data-state='open']) { animation: rt-dialog-content-show 200ms cubic-bezier(0.16, 1, 0.3, 1); }
.rt-BaseDialogContent:where([data-state='closed']) { opacity: 0; animation: rt-dialog-content-hide 100ms cubic-bezier(0.16, 1, 0.3, 1); }
```

So a full-height panel pinned to the left edge fades and scales in place. It should arrive from the edge it lives on, and leave the same way. The rules are `improve-animations/AUDIT.md` §3 (an anchored surface moves from its anchor) and §2 (drawers take 200–500 ms on a drawer curve).

## Target

```css
/* target 1: add to the Motion tokens in :root, apps/dashboard/src/app/globals.css:93-101 */
  --ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);
```

```css
/* target 2: directly after the .uptend-drawer block */

/* The phone drawer lives on the left edge, so it slides in from there and leaves the
   same way, replacing Radix's centred dialog pop. Exits are quicker than entrances.
   Under reduced motion Radix's own animation is off, and so is this: it simply appears. */
@media (prefers-reduced-motion: no-preference) {
  .rt-BaseDialogContent.uptend-drawer[data-state="open"] {
    animation: uptend-drawer-in 300ms var(--ease-drawer);
  }

  .rt-BaseDialogContent.uptend-drawer[data-state="closed"] {
    opacity: 1;
    animation: uptend-drawer-out 200ms var(--ease-drawer);
  }
}

@keyframes uptend-drawer-in {
  from {
    transform: translateX(-100%);
  }
}

@keyframes uptend-drawer-out {
  to {
    transform: translateX(-100%);
  }
}
```

Notes for the executor:
- `opacity: 1` on the closed state is required. Radix sets `opacity: 0` on closed dialog content, which would hide the drawer while it slides out.
- `translateX(-100%)` is the drawer's own width, so it works at every width (`min(300px, 86vw)`). Never hard-code a pixel offset.
- The backdrop keeps Radix's 200 ms fade. Don't change it.
- Keyframes are used, not transitions, because Radix only waits for `animationend` before it unmounts. The drawer is opened occasionally and rarely reversed mid-slide, so this is acceptable.

## Repo conventions to follow

- Motion tokens live in `:root` at `apps/dashboard/src/app/globals.css:93-101`, next to `--ease-out: cubic-bezier(0.23, 1, 0.32, 1);`. Add `--ease-drawer` on the line after `--ease-out`, with a short comment such as `/* iOS-like curve for drawers and sheets */`.
- Keyframes in this file are prefixed `uptend-` (for example `@keyframes uptend-fade` at line 2517).
- Explain the motion decision in a comment above the rule, as at `globals.css:2515-2516`.

## Steps

1. In `apps/dashboard/src/app/globals.css`, in the `:root` Motion block (lines 93-101), add `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);` after the `--ease-out` line.
2. Find the `.uptend-drawer {` block (currently lines 550-565, shown above). Directly after its closing `}`, insert the comment, the `@media` block and the two `@keyframes` from target 2, exactly as written.
3. Change nothing else.

## Boundaries

- Do NOT touch `AppShell.tsx` or the drawer's markup.
- Do NOT change the command palette's dialog (plan 001) or any other dialog.
- Do NOT add a dependency (no Vaul): the existing Radix Dialog stays.
- Do NOT run `prettier --write` on the whole file.
- If the `.uptend-drawer` block or the Motion tokens don't match the excerpts (drift since 97e0cab), STOP and report.

## Verification

- **Mechanical**, in `apps/dashboard`: `npm run typecheck`, `npm run lint` and `npm test` all pass.
- **Run it**: `docker compose up -d --build dashboard` from the repo root. Open http://localhost:3000 in a window narrower than 1024 px (or DevTools device mode at 390 px) and sign in.
- **Feel check**:
  - Tap the hamburger. The drawer slides in from the left screen edge. It does not scale, and its left edge never leaves the screen edge, so no gap appears.
  - Close it with Esc, a backdrop tap, or a link. It slides back out to the left, noticeably quicker than it came in.
  - In the DevTools Animations panel at 10%, the drawer animation is `uptend-drawer-in` / `uptend-drawer-out` and the curve starts fast and settles gently.
  - With `prefers-reduced-motion: reduce` emulated (Rendering panel), the drawer appears and disappears without sliding.
- **Done when**: the drawer enters and exits along the X axis only, on `--ease-drawer`, taking 300 ms in and 200 ms out.
