# 005 — Give every pressable element the same press feedback

- **Status**: DONE
- **Commit**: 97e0cab
- **Severity**: LOW (but on high-frequency surfaces)
- **Category**: 3 Physicality & origin
- **Estimated scope**: 2 files. `apps/dashboard/src/app/globals.css` gets 4 edited rules and 2 extended selector lists. `agent/cmd/uptend-platform-setup/setup_ui.html` gets 2 lines.

## Problem

The rule is: "Press feedback: `transform: scale(0.97)` on `:active` with `transition: transform 160ms var(--ease-out)`" for any pressable element (`improve-animations/AUDIT.md` §3). The app already does this for every button tier (`globals.css:1045-1050` and `1094-1103`) and for the avatar, icons and hero actions (`globals.css:2704-2715`). Five pressables miss it.

**1. Compact table and toolbar buttons snap.** They are classless or secondary buttons, so the shared `:active { transform: scale(0.97) }` applies. But their own `transition` replaces the shared one and drops `transform`, so the scale jumps in and out. These are DataGrid row actions, a high-frequency surface.

```css
/* apps/dashboard/src/app/globals.css: the rule whose selector list ends with
   ".uptend-modal-presets button {" (around lines 2166-2190) — current, its last lines */
  white-space: nowrap;
  transition:
    background-color var(--dur-fast) var(--ease),
    border-color var(--dur-fast) var(--ease);
}
```

**2. The command bar search** (the palette's click trigger, always visible) has no press state:

```css
/* apps/dashboard/src/app/globals.css: the .uptend-commandbar-search block (around lines 288-311) — current, its last lines */
  cursor: pointer;
  transition:
    border-color var(--dur-fast) var(--ease),
    background-color var(--dur-fast) var(--ease);
}
```

**3. The rail links** (the main navigation) have no press state:

```css
/* apps/dashboard/src/app/globals.css:482-493 — current */
.uptend-rail-link {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 36px;
  padding: 0 12px;
  border-radius: var(--radius-2);
  color: var(--uptend-text);
  font-size: 0.875rem;
  transition: background-color var(--dur-fast) var(--ease);
}
```

**4. The copy button** (install command, MFA secret, recovery codes, audit hash) has no transition and no press state:

```css
/* apps/dashboard/src/app/globals.css:1626-1637 — current */
.uptend-copy-button {
  flex-shrink: 0;
  padding: 5px 10px;
  border-radius: var(--radius-2);
  border: 1px solid var(--uptend-border);
  background: transparent;
  color: var(--uptend-text-secondary);
  font-size: 0.75rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
```

**5. The installer's buttons** have no press state:

```css
/* agent/cmd/uptend-platform-setup/setup_ui.html:188-189 — current */
.btn { height: 36px; padding: 0 16px; border-radius: 4px; border: 1px solid var(--line); background: var(--card); font-weight: 600; display: inline-flex; align-items: center; gap: 8px; transition: background .15s, border-color .15s; }
.btn:hover:not(:disabled) { background: var(--hover); border-color: var(--dim); }
```

## Target

```css
/* target 1: compact buttons, the last lines of the rule ending with ".uptend-modal-presets button {" */
  white-space: nowrap;
  transition:
    background-color var(--dur-fast) var(--ease),
    border-color var(--dur-fast) var(--ease),
    transform var(--dur-press) var(--ease-out);
}
```

```css
/* target 2: .uptend-commandbar-search, its transition */
  transition:
    border-color var(--dur-fast) var(--ease),
    background-color var(--dur-fast) var(--ease),
    transform var(--dur-press) var(--ease-out);
```

```css
/* target 3: .uptend-rail-link, its transition */
  transition:
    background-color var(--dur-fast) var(--ease),
    transform var(--dur-press) var(--ease-out);
```

```css
/* target 4: .uptend-copy-button, add a transition as its last declaration */
  white-space: nowrap;
  transition:
    border-color var(--dur-fast) var(--ease),
    color var(--dur-fast) var(--ease),
    transform var(--dur-press) var(--ease-out);
}
```

```css
/* target 5: extend the two existing press groups at apps/dashboard/src/app/globals.css:2704-2715 */
/* Pressed: the same small physical response on everything clickable that is not a form
   button. Declared after the hover rules so a press wins over a hover. */
.uptend-hero-action:active,
.uptend-commandbar-avatar:active,
.uptend-commandbar-icon:active,
.uptend-commandbar-search:active,
.uptend-copy-button:active {
  transform: scale(0.97);
}

a.uptend-card:active,
.uptend-metric:active,
.uptend-rail-link:active {
  transform: scale(0.985);
}
```

```css
/* target 6: agent/cmd/uptend-platform-setup/setup_ui.html:188-190 */
.btn { height: 36px; padding: 0 16px; border-radius: 4px; border: 1px solid var(--line); background: var(--card); font-weight: 600; display: inline-flex; align-items: center; gap: 8px; transition: background .15s, border-color .15s, transform .16s cubic-bezier(0.23, 1, 0.32, 1); }
.btn:hover:not(:disabled) { background: var(--hover); border-color: var(--dim); }
.btn:active:not(:disabled) { transform: scale(0.97); }
```

Rail links take the gentler `0.985`, because they are wide rows. The repo already uses `0.985` for large surfaces (cards and metric tiles), and `0.97` for compact controls.

## Repo conventions to follow

- Press tokens: `--dur-press: 160ms` and `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` (`globals.css:97-98`). In the installer, which has no tokens, write the values out as in target 6.
- The press groups at `globals.css:2704-2715` are the single place for non-button `:active` scales. Extend them rather than adding new `:active` rules elsewhere.

## Steps

1. `globals.css`: in the compact-button rule ending with `.uptend-modal-presets button {`, add `transform var(--dur-press) var(--ease-out)` to its `transition` (target 1).
2. `globals.css`: in `.uptend-commandbar-search`, add the same item to its `transition` (target 2).
3. `globals.css`: in `.uptend-rail-link` (lines 482-493), change its `transition` to target 3.
4. `globals.css`: in `.uptend-copy-button` (lines 1626-1637), add the `transition` from target 4 as its last declaration.
5. `globals.css`: extend the two press groups at lines 2704-2715 exactly as in target 5.
6. `setup_ui.html`: change line 188's `transition`, and add the `.btn:active` line after line 189 (target 6).

## Boundaries

- Do NOT change any hover rule, colour or size.
- Do NOT add press feedback to table rows, palette list items or tabs. Those are list navigation and keyboard surfaces, and they stay instant.
- Do NOT touch `.uptend-segmented button`. It is classless, so it already gets the shared button press and transition.
- Do NOT rebuild the binaries in `agent/bin`.
- If any excerpt doesn't match (drift since 97e0cab), STOP and report.

## Verification

- **Mechanical**, in `apps/dashboard`: `npm run typecheck`, `npm run lint` and `npm test` all pass. In `agent`: `go test ./cmd/uptend-platform-setup/` passes.
- **Run it**: `docker compose up -d --build dashboard`, then open http://localhost:3000 and sign in.
- **Feel check**, in the DevTools Animations panel at 10%:
  - Press and hold the command bar search, a rail link, a Copy button (Settings → Security, or Servers → Add server) and a DataGrid row action. Each one shrinks slightly and smoothly, and springs back smoothly on release, with no snap.
  - Rail links shrink less than the small buttons (0.985 against 0.97).
  - Open `agent/cmd/uptend-platform-setup/setup_ui.html` in Edge and press a button. It shrinks to 0.97 and back.
- **Done when**: each of the five elements scales on `:active` and eases both ways on a 160 ms strong ease-out.
