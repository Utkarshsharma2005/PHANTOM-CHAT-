# UI Phase 1: Landing page

Phase 1 refreshes the landing page only. The room-entry form and live chat flows remain wired to their existing product logic.

## What changed

- Added a sticky, solid navigation bar with working section links and a primary Start a room action.
- Reworked the hero into two balanced columns with the requested headline, clear product copy, and three trust points based on implemented behavior.
- Replaced the illustrative chat showcase with a room setup panel. Its room name and duration reflect the actual create form state, and duration controls update that form directly.
- Removed the sample rooms, invented members, sample messages, fake call card, and fake typing indicator from the landing page.
- Rebuilt How it works as four connected numbered steps using accurate room creation, encryption, invite, and expiry behavior.
- Added responsive layout behavior for tablet and mobile widths.
- Added a real `/privacy` route and a shared footer with working links. The privacy overview describes active Redis retention, browser storage, invite-key handling, and current security limits.
- Corrected the font stack so browsers without Inter use a sans-serif system fallback instead of the serif default seen in the review screenshots.

The landing page does not show a countdown before a room exists. The real countdown starts after the room is created; the panel says this explicitly.

## Walkthrough

1. Run `npm run dev` and open `/`.
2. Use the sticky navigation links and the hero buttons. Confirm each scrolls to the matching real section.
3. Change the duration in the room setup panel. Confirm the selected duration and the Create room duration control stay synchronized.
4. Change the room name in the real form. Confirm the setup panel reflects it.
5. Create a room and confirm the existing room creation flow opens the live room with the selected name and timer.
6. Check the four How it works steps at desktop width, then check the page at tablet and mobile widths.

## Verification and limits

Run `npm run lint` and `npm run build`. A browser screenshot review is still needed to judge final visual balance on actual desktop and mobile viewports. Inter is preferred when installed; the system sans-serif fallback prevents serif rendering where Inter is unavailable. The operator still needs to add a real privacy contact and hosting-provider disclosures before public launch.

## Next phase

Phase 2 will refine the create/join conversion experience. No create/join validation or room logic changes were made as part of this landing-page phase.
