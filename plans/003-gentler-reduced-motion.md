# 003 — Make reduced motion gentler instead of switching all feedback off

- **Status**: DONE
- **Commit**: 97e0cab
- **Severity**: MEDIUM
- **Category**: 6 Accessibility
- **Estimated scope**: 4 files. The dashboard has 3 (`app/globals.css`, `components/site.module.css`, `components/welcome.module.css`), and the installer has 1 (`agent/cmd/uptend-platform-setup/setup_ui.html`). About 50 changed lines.

## Problem

The rule is that reduced motion means **"fewer and gentler animations, not zero — keep transitions that aid comprehension, remove position changes"** (`improve-animations/AUDIT.md` §6). Today the dashboard does the opposite. It zeroes every transition, so even colour and opacity changes snap. And it leaves hover lifts that still move:

```css
/* apps/dashboard/src/app/globals.css:182-193 — current */
/* Nobody should have to sit through an animation they asked their system to
   skip. Applies to every element on the site. */
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
```

Consequences:

1. **The only in-button loading cue freezes.** The `aria-busy` spinner runs `animation: uptend-spin 700ms linear infinite` (`globals.css:1122-1131`). With one 0.01 ms iteration it becomes a static ring, so a busy button looks idle.
2. **Hover lifts still jump.** They no longer ease, but they still move. These rules move on hover:
   - `a.uptend-card:hover`, `translateY(-2px)` (`globals.css:704-709`)
   - `.uptend-hero-action:hover`, `translateY(-1px)` (`globals.css:2629-2634`)
   - `.uptend-metric:hover`, `translateY(-2px)` (`globals.css:2655-2661`)
   - `.uptend-metric:hover .uptend-metric-go`, `translateX(2px)` (`globals.css:2697-2701`)
   - `.btnPrimary:hover`, `translateY(-1px)` (`components/site.module.css:120-126`)
   - `.feature:hover`, `translateY(-3px)` (`components/site.module.css:381-386`)
   - `.card:hover`, `translateY(-3px)` (`components/welcome.module.css:409-414`)

   Only `components/usecases.module.css:259-261` resets its lift correctly.
3. A second block removes the hero action and metric tile transitions entirely:

```css
/* apps/dashboard/src/app/globals.css:2527-2534 — current */
@media (prefers-reduced-motion: reduce) {
  .uptend-main > *,
  .uptend-metric,
  .uptend-hero-action {
    animation: none !important;
    transition: none !important;
  }
}
```

4. **The installer kills everything** during a multi-minute install:

```css
/* agent/cmd/uptend-platform-setup/setup_ui.html:289 — current */
@media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
```

   That stops the busy pulse (`.pill[data-tone="busy"] i`, opacity only, line 125), the phase spinner `.spin` (line 106) and the progress sweep `.bar.busy::after` (line 214). Nothing shows that the install is still working.

## Target

**Dashboard.** Colour, opacity and shadow changes keep easing. Nothing moves, scales or turns. The busy spinner pulses instead of turning. Hover lifts are dropped.

```css
/* target, apps/dashboard/src/app/globals.css: replaces lines 182-193 */
/* Reduced motion means fewer and gentler animations, not none. Colour, opacity and
   shadow changes still ease; anything that moves, scales or turns does not, keyframe
   motion stops, and the busy spinner pulses instead of turning. Every element. */
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-property:
      color, background-color, border-color, outline-color, text-decoration-color, fill,
      stroke, opacity, box-shadow !important;
    scroll-behavior: auto !important;
  }

  button[aria-busy="true"]::after {
    animation: uptend-busy-pulse 1.2s ease-in-out infinite !important;
  }

  a.uptend-card:hover,
  .uptend-hero-action:hover,
  .uptend-metric:hover,
  .uptend-metric:hover .uptend-metric-go {
    transform: none !important;
  }
}

@keyframes uptend-busy-pulse {
  50% {
    opacity: 0.35;
  }
}
```

```css
/* target, apps/dashboard/src/app/globals.css: replaces lines 2527-2534 */
@media (prefers-reduced-motion: reduce) {
  .uptend-main > * {
    animation: none !important;
  }
}
```

```css
/* target, apps/dashboard/src/components/site.module.css: append at the very end of the file */
@media (prefers-reduced-motion: reduce) {
  .btnPrimary:hover,
  .feature:hover {
    transform: none;
  }
}
```

```css
/* target, apps/dashboard/src/components/welcome.module.css: append at the very end of the file */
@media (prefers-reduced-motion: reduce) {
  .card:hover {
    transform: none;
  }
}
```

**Installer.** Colour and opacity still ease, and the busy pulse keeps running. Nothing turns, sweeps or slides.

```css
/* target, agent/cmd/uptend-platform-setup/setup_ui.html: replaces line 289 */
/* Reduced motion: fewer and gentler, not none. Colour and opacity still ease and the busy
   pulse (opacity only) keeps showing that work is running; nothing turns, sweeps or slides. */
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { transition-property: color, background-color, border-color, opacity, box-shadow !important; }
  .spin { animation: pulse 1.2s ease-in-out infinite; }
  .bar.busy::after { animation: none; display: none; }
  .view, .overlay[data-open="true"] { animation-name: fadein; }
  .badge svg { animation: none; }
}
@keyframes fadein { from { opacity: 0; } }
```

How it works:
- A `!important` `transition-property` list overrides every element's own `transition` without touching its durations. Movement (`transform`, `width`, `stroke-dashoffset`) is left out of the list, so it changes instantly.
- `button[aria-busy="true"]::after` outranks `*::after`, and both are `!important`, so the pulse wins over the 0.01 ms kill.
- In the module files, the reset sits at the end of the file, so it wins over the earlier hover rules of equal weight.
- In the installer, the new block stays where line 289 is: after every rule it overrides. `pulse` already exists at line 128.

## Repo conventions to follow

- Reduced-motion handling lives in `@media (prefers-reduced-motion: reduce)` blocks next to what they change. Exemplar: `apps/dashboard/src/components/usecases.module.css:255-262`, which keeps the card and drops its lift.
- Keyframes in `globals.css` are prefixed `uptend-` (`uptend-fade`, `uptend-spin`).
- A comment explains each motion decision, as in the current block's comment.

## Steps

1. In `apps/dashboard/src/app/globals.css`, replace the comment and block at lines 182-193 (shown above) with the first dashboard target, including the new `@keyframes uptend-busy-pulse` after it.
2. In the same file, replace the block at lines 2527-2534 (shown above) with the second target. Line numbers will have shifted by the lines added in step 1, so find it by its content.
3. Append the `site.module.css` target at the end of `apps/dashboard/src/components/site.module.css`.
4. Append the `welcome.module.css` target at the end of `apps/dashboard/src/components/welcome.module.css`.
5. In `agent/cmd/uptend-platform-setup/setup_ui.html`, replace line 289 (shown above) with the installer target, keeping it at the same place in the `<style>` block.

## Boundaries

- Do NOT change any animation or transition outside reduced-motion blocks: the normal-motion experience must stay identical.
- Do NOT touch `components/usecases.module.css`, which is already correct, or the other reduced-motion blocks in `welcome.module.css` (lines 602, 787, 1301, 1507) and `globals.css:1321`.
- Do NOT rebuild the installer binaries in `agent/bin`. Shipping the HTML change in the `.exe` is a separate release step.
- Do NOT run `prettier --write` on whole files.
- If any current-code excerpt above doesn't match (drift since 97e0cab), STOP and report.

## Verification

- **Mechanical**, in `apps/dashboard`: `npm run typecheck`, `npm run lint` and `npm test` all pass. In `agent`: `go test ./cmd/uptend-platform-setup/` passes.
- **Run it**: `docker compose up -d --build dashboard`, open http://localhost:3000 and sign in. In DevTools' Rendering panel, set "Emulate CSS media feature prefers-reduced-motion" to `reduce`.
- **Feel check, dashboard with reduced motion on**:
  - Hover a metric tile on the overview. Its border and shadow change softly, and it does not lift.
  - Hover the "Open dashboard" / "Get started" button and a feature card on `/welcome`. Colour changes and nothing moves.
  - Trigger a busy button, for example Sign in with a slow network ("Slow 3G" throttling). The ring pulses in opacity rather than sitting still.
  - Navigating between console pages shows no page fade.
- **Feel check, dashboard with reduced motion off**: everything is exactly as before (lifts, spinner rotation, page fade).
- **Feel check, installer**: open `agent/cmd/uptend-platform-setup/setup_ui.html` directly in Edge with reduced motion emulated. Switching views fades without sliding, and the busy dot pulses.
- **Done when**: with reduced motion on, no element changes position, scale or rotation, colour and opacity changes still ease, and every busy state still visibly pulses.
