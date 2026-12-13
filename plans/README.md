# Plans

The UI audit of 2026-12-12 (commit `97e0cab`) and the motion plans that came out of it.
The full findings are in [AUDIT-2026-12-12.md](AUDIT-2026-12-12.md), across every skill used.

Each plan is self-contained: it holds the current code, the exact target, the steps and how to check the result. Any agent can execute it without this conversation. Plans only cover motion (the `improve-animations` skill). The fixes for the other findings are in the audit's tables.

| Plan | Title | Severity | Status |
| --- | --- | --- | --- |
| [001](001-remove-command-palette-animation.md) | Remove the command palette's open and close animation | HIGH | DONE |
| [002](002-slide-mobile-drawer-from-left.md) | Slide the phone navigation drawer in from the left edge | MEDIUM | DONE |
| [003](003-gentler-reduced-motion.md) | Make reduced motion gentler instead of switching all feedback off | MEDIUM | TODO |
| [004](004-snap-sidebar-collapse.md) | Make the sidebar collapse snap instead of animating its width | MEDIUM | DONE |
| [005](005-consistent-press-feedback.md) | Give every pressable element the same press feedback | LOW | TODO |

## Recommended order

1. **001**: the only HIGH. It is tiny, and it fixes a visible 280 px jump on every Ctrl/⌘+K.
2. **004**: one line, and it removes a width animation from every page load.
3. **002**: small and self-contained. It adds the `--ease-drawer` token.
4. **005**: small. It touches `globals.css` and `setup_ui.html`.
5. **003**: last, because it changes how every transition behaves under reduced motion, including the ones 005 adds.

## Dependencies

None strictly depend on another. Several share files, so run them one at a time, not in parallel:
- `apps/dashboard/src/app/globals.css`: all five
- `agent/cmd/uptend-platform-setup/setup_ui.html`: 003 and 005

After any plan that edits `setup_ui.html`, the installer binaries in `agent/bin` need rebuilding before the change reaches users. That is a release step, not part of the plans.
