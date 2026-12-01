# UI Phase 0: Design tokens

Phase 0 establishes the shared visual tokens and corrects the existing button palette. It does not redesign the landing, room-entry, or chat layouts.

## Palette

| Token | Value |
| --- | --- |
| Background | `#0A0A0B` |
| Sidebar | `#0F0F11` |
| Card / card hover | `#161617` / `#1C1C1E` |
| Border | `#232324` |
| Primary / secondary / muted text | `#F5F5F7` / `#A1A1A6` / `#6E6E73` |
| Primary button / hover / active | `#F5F5F7` / `#FFFFFF` / `#E8E8ED` |
| Secondary button / border | `#1C1C1E` / `#2C2C2E` |
| Muted accent | `#D6D2B8` |
| Success / danger / warning | `#34C759` / `#FF6961` / `#FF9F0A` |

## Type, spacing, and shape

- Font family token: Inter. The font file is not bundled, so systems without Inter installed may render their browser fallback.
- Type sizes: hero 64px, section 32px, card title 17px, message/name 15px, label 11px, small text 13px.
- Spacing tokens: 8px, 16px, 24px, and 32px.
- Radius tokens: cards 12px, inputs 20px, pills 999px, and buttons 12px.

## Implementation

- `src/theme.css` is the single source for visual tokens and Tailwind RGB channels.
- `src/index.css` imports the tokens and uses their semantic aliases.
- `tailwind.config.js` maps utility colors to the same token channels.
- Main create/send actions use off-white primary styling; join and copy actions use secondary styling. Timer, unread, and active underline indicators use muted accent tokens.
- The browser theme color and app icon accent match the new palette.
- The application styles use flat fills from the shared palette.

## Walkthrough

1. Run `npm run dev` and open the landing page and a live room.
2. Confirm the page, sidebar, card, text, border, accent, and status colors use the values above.
3. Check focus indicators and button states against the token palette.
4. Search application styles for unsupported palette values and non-token fills; confirm the shared tokens are used.

## Scope and follow-up

This phase changes the theme layer and existing button treatment only. Screen hierarchy, component placement, and live product behavior are reserved for their later phases. Inter is referenced by the token; bundling the font itself remains follow-up work.
