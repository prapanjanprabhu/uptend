# 004 — Make the sidebar collapse snap instead of animating its width

- **Status**: DONE
- **Commit**: 97e0cab
- **Severity**: MEDIUM
- **Category**: 5 Performance (with 1 Purpose & frequency)
- **Estimated scope**: 1 file (`apps/dashboard/src/app/globals.css`), 1 line removed and 2 comment lines added

## Problem

The console sidebar collapses from 248 px to 56 px, and it animates its `width`:

```css
/* apps/dashboard/src/app/globals.css:415-430 — current */
.uptend-rail {
  width: 248px;
  flex-shrink: 0;
  position: sticky;
  top: 56px;
  height: calc(100vh - 56px);
  display: flex;
  flex-direction: column;
  background: var(--uptend-sidebar-bg);
  border-right: 1px solid var(--uptend-border);
  transition: width var(--dur-fast) var(--ease);
}

.uptend-rail[data-collapsed="true"] {
  width: 56px;
}
```

This causes three problems:

1. **`width` is a layout property.** Animating it re-lays out the whole content column on every frame: tables, charts and cards (`improve-animations/AUDIT.md` §5: "`width`/`height`/… trigger layout + paint + composite").
2. **It animates on page load.** The saved preference is restored after hydration:

   ```tsx
   /* apps/dashboard/src/components/AppShell.tsx:195-201 — current */
   useEffect(() => {
     try {
       setCollapsed(window.localStorage.getItem(RAIL_COLLAPSE_KEY) === "1");
     } catch {
       // Private browsing / blocked storage — default to expanded.
     }
   }, []);
   ```

   So people who keep the rail collapsed watch it shrink from 248 to 56 px after every full page load, while hydration is still busy.
3. **Only part of it glides.** The labels and group headings mount and unmount instantly at the start (`AppShell.tsx:132`, `:289`) while the width is still gliding.

The toggle is a rare, deliberate action and its result is saved, so an instant switch is the right behaviour.

## Target

```css
/* target, apps/dashboard/src/app/globals.css */
.uptend-rail {
  width: 248px;
  flex-shrink: 0;
  position: sticky;
  top: 56px;
  height: calc(100vh - 56px);
  display: flex;
  flex-direction: column;
  background: var(--uptend-sidebar-bg);
  border-right: 1px solid var(--uptend-border);
  /* Collapsing switches instantly. Animating width would re-lay out the whole page on
     every frame, and the saved state is restored after load, so it would animate then too. */
}
```

The `.uptend-rail[data-collapsed="true"] { width: 56px; }` rule stays as it is.

## Repo conventions to follow

- Motion decisions are explained in a comment, as with the page-entrance comment at `apps/dashboard/src/app/globals.css:2515-2516`.
- Instant state changes are already the norm for frequent or structural UI in this app: DataGrid rows and sorting snap (`globals.css:1228-1232`).

## Steps

1. In `apps/dashboard/src/app/globals.css`, in the `.uptend-rail {` block (currently lines 415-426), delete the line `transition: width var(--dur-fast) var(--ease);`.
2. In its place, add the two-line comment shown in **Target**.
3. Change nothing else.

## Boundaries

- Do NOT touch `AppShell.tsx`. Removing the first-paint flash (the rail renders expanded for one frame before the saved state applies) would need the preference before paint, for example from a cookie read on the server. That is a separate change, outside this plan.
- Do NOT add any other transition to the rail, its links or its labels.
- If the `.uptend-rail` block doesn't match the excerpt (drift since 97e0cab), STOP and report.

## Verification

- **Mechanical**, in `apps/dashboard`: `npm run typecheck`, `npm run lint` and `npm test` all pass.
- **Run it**: `docker compose up -d --build dashboard`, then open http://localhost:3000 at 1440 px wide and sign in.
- **Feel check**:
  - Click the collapse button («) at the top of the rail. The rail switches to 56 px in one frame, with labels and width changing together. Click it again and it expands in one frame.
  - Leave it collapsed and reload the page. The rail does not visibly shrink: at most a one-frame flash, with no 200 ms glide.
  - In a DevTools Performance recording of a collapse, there is a single layout, not a run of layouts.
- **Done when**: `.uptend-rail` has no `transition`, and toggling or reloading never shows the width animating.
