# Console design system

The dashboard follows the Microsoft Fluent tradition used by Azure and Microsoft 365
admin consoles: warm neutral surfaces, one brand colour used sparingly, hairline
borders with soft elevation, 4px controls and 8px cards, and a clear type scale.
All of it lives in `apps/dashboard/src/app/globals.css`.

## Layout

| Region | Component | Notes |
| --- | --- | --- |
| Command bar | `AppShell.tsx` | Brand, **Search pages** (`CommandPalette.tsx`, also Ctrl/⌘+K), theme toggle, account avatar. Always visible. |
| Navigation rail | `AppShell.tsx` | Grouped: Platform, Operate, Administration. A group with no visible items is dropped, so a Viewer never sees an empty heading. Collapses to icons (`uptend.rail.collapsed` in localStorage). Below 1024px it becomes a drawer opened from the command bar. |
| Page canvas | `.uptend-main` | Breadcrumbs (`Breadcrumbs.tsx`) appear above the title on nested pages only (Servers › Details). |
| Sign-in | `app/login/LoginForm.tsx` | Brand panel on the left, form card on the right; phones get the form only. |

## Themes

`<html data-theme="light|dark">` selects the token set, and the matching `light`/`dark`
class drives Radix Themes (`<Theme appearance="inherit">`). **Dark is the default**;
only an explicit "light" choice, kept in `localStorage` under `uptend.theme`
(`lib/theme.ts`), switches it. An inline script in `app/layout.tsx` applies it before first paint,
so a dark-theme user never sees a white flash.

## Tokens

Every colour a component uses is a `--uptend-*` token. Never hard-code a hex value in a
component or CSS module.

- Surfaces: `--uptend-bg` (canvas), `--uptend-card-bg`, `--uptend-sidebar-bg`, `--uptend-surface-raised`
- Text: `--uptend-text`, `--uptend-text-secondary`, `--uptend-text-placeholder`
- Brand: `--uptend-accent` (solid fill behind white text), `--uptend-accent-text` (text/icons on a surface), `--uptend-on-accent`
- Health states: `--uptend-success`, `--uptend-warning`, `--uptend-healing`, `--uptend-danger`, `--uptend-offline`, `--uptend-unknown`
- Elevation: `--uptend-shadow-card`, `--uptend-shadow-raised`, `--uptend-shadow-popup`

**To re-brand**, change `--uptend-accent`, `--uptend-accent-hover`, `--uptend-accent-pressed`
and `--uptend-accent-text` in the `:root` and `:root[data-theme="dark"]` blocks.

## Typography

Three faces, loaded once in `apps/dashboard/src/app/layout.tsx` with `next/font`, which
bundles the files at build time (no font request to Google at runtime):

| Role | Face | Token | Used for |
| --- | --- | --- | --- |
| Headings | **Sora** | `--font-heading` | `h1`–`h4`, page and card titles, the UPTEND wordmark |
| Body | **Manrope** | `--font-body` | Text, tables, forms, buttons, navigation |
| Code | **JetBrains Mono** | `--font-mono` | IDs, logs, tokens, code blocks |

Sora is a wide geometric face, so headings use `--tracking-tight` (`-0.02em`); keep every
heading on that token rather than a hand-picked value. The wordmark is Sora 700, uppercase,
`0.1em` tracking. The installer window embeds the same Sora and Manrope files, and the logo
PNGs in `apps/dashboard/public/` are drawn in Sora Bold.

## Components

- **Buttons** come in three tiers, used the same way everywhere: *primary* (solid brand colour, one per panel — any `<button>` with no class), *secondary* (`.uptend-btn-secondary`, `.uptend-ghost-button`, and every row action in a table), and *danger* (`.uptend-btn-danger`, destructive actions only).
- **Fields** share one rule: hairline outline, darker bottom edge, 2px brand underline on focus.
- **Tables** (`.uptend-table`, `.uptend-dt-wrap`) are framed lists with a subtle header row and no zebra striping.
- **Metric tiles** (`.uptend-metric`) show a label and one number, with a leading colour bar when it needs attention (`data-tone="warning|error"`).
- **Status badges** (`StatusBadge.tsx`) pair colour with an icon glyph, so colour is never the only signal.

## The installer window

`agent/cmd/uptend-platform-setup/setup_ui.html` uses the same dark palette and
the same Sora and Manrope faces (embedded in the page) on every PC. The native
fallback window (used only when the WebView2 runtime is missing) keeps its
classic Windows look.
