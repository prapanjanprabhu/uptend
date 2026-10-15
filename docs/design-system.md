# Console design system

The dashboard follows the Microsoft Fluent tradition used by Azure and Microsoft 365
admin consoles: warm neutral surfaces, one brand colour used sparingly, hairline
borders with soft elevation, 4px controls and 8px cards, and a clear type scale.
All of it lives in `apps/dashboard/src/app/globals.css`.

## Layout

| Region | Component | Notes |
| --- | --- | --- |
| Command bar | `AppShell.tsx` | Brand, **Search pages** (`CommandPalette.tsx`, also Ctrl/⌘+K), theme toggle, account avatar. Always visible. |
| Navigation rail | `AppShell.tsx` | Grouped: Platform, Operate, Administration. A group with no visible items is dropped, so a Viewer never sees an empty heading. Collapses to icons (`healer.rail.collapsed` in localStorage). Below 1024px it becomes a drawer opened from the command bar. |
| Page canvas | `.healer-main` | Breadcrumbs (`Breadcrumbs.tsx`) appear above the title on nested pages only (Servers › Details). |
| Sign-in | `app/login/LoginForm.tsx` | Brand panel on the left, form card on the right; phones get the form only. |

## Themes

`<html data-theme="light|dark">` selects the token set, and the matching `light`/`dark`
class drives Radix Themes (`<Theme appearance="inherit">`). **Dark is the default**;
only an explicit "light" choice, kept in `localStorage` under `healer.theme`
(`lib/theme.ts`), switches it. An inline script in `app/layout.tsx` applies it before first paint,
so a dark-theme user never sees a white flash.

## Tokens

Every colour a component uses is a `--healer-*` token. Never hard-code a hex value in a
component or CSS module.

- Surfaces: `--healer-bg` (canvas), `--healer-card-bg`, `--healer-sidebar-bg`, `--healer-surface-raised`
- Text: `--healer-text`, `--healer-text-secondary`, `--healer-text-placeholder`
- Brand: `--healer-accent` (solid fill behind white text), `--healer-accent-text` (text/icons on a surface), `--healer-on-accent`
- Health states: `--healer-success`, `--healer-warning`, `--healer-healing`, `--healer-danger`, `--healer-offline`, `--healer-unknown`
- Elevation: `--healer-shadow-card`, `--healer-shadow-raised`, `--healer-shadow-popup`

**To re-brand**, change `--healer-accent`, `--healer-accent-hover`, `--healer-accent-pressed`
and `--healer-accent-text` in the `:root` and `:root[data-theme="dark"]` blocks.

## Components

- **Buttons** come in three tiers, used the same way everywhere: *primary* (solid brand colour, one per panel — any `<button>` with no class), *secondary* (`.healer-btn-secondary`, `.healer-ghost-button`, and every row action in a table), and *danger* (`.healer-btn-danger`, destructive actions only).
- **Fields** share one rule: hairline outline, darker bottom edge, 2px brand underline on focus.
- **Tables** (`.healer-table`, `.healer-dt-wrap`) are framed lists with a subtle header row and no zebra striping.
- **Metric tiles** (`.healer-metric`) show a label and one number, with a leading colour bar when it needs attention (`data-tone="warning|error"`).
- **Status badges** (`StatusBadge.tsx`) pair colour with an icon glyph, so colour is never the only signal.

## The installer window

`agent/cmd/healer-platform-setup/setup_ui.html` uses the same dark palette on
every PC. The native fallback window (used only when the WebView2
runtime is missing) keeps its classic Windows look.
