# UI Phase 2: Create and join

Phase 2 improves the room-entry conversion flow, clarifies form state, and adds a public privacy route. Existing room creation, invite validation, encryption, and server join behavior were preserved.

## What changed

- Kept the create and join cards connected to the existing room flow and selected timer.
- Added visible guidance when a display name is required before either action can continue.
- Added live six-character room-code validation, accessible error state, and disabled join behavior until the name, invite, and code are valid.
- Added a Paste invite action with a friendly error when browser clipboard permission is unavailable.
- After room creation, the confirmation toast displays the separate join code and offers a Copy code action.
- Added the `/privacy` page with current storage, encryption, invite, retention, and limitation details; linked it from navigation and the shared footer.
- Enabled indexing for public routes and added page metadata for the privacy route; `/chat` and room invite URLs are excluded from indexing.
- Fixed the missing generic font fallback that caused browsers without Inter to render the page in a serif font.

## Walkthrough

1. Run `npm run dev` and open `/`.
2. Leave the display name empty. Confirm the guidance is visible and the create/join actions are disabled.
3. Enter a display name and select a duration. Confirm the create action becomes available and still uses that duration.
4. Paste a valid invite using the Paste button, then enter fewer than six code characters. Confirm a red inline message appears and joining stays disabled. Enter six characters and confirm the inline error clears.
5. Create a room. Confirm the invite is copied when clipboard access is available and the toast exposes the separate code and Copy code action.
6. Open `/privacy` from the header or footer. Review the retention and browser storage disclosures; confirm links back to room creation work.
7. Review both routes at desktop and mobile widths.

## Verification and limits

The changes affect frontend layout and validation only; no encryption, room API, or server logic was changed. Privacy copy is grounded in the repository's current data flow, but provider backup/log settings are deployment-specific. The privacy page explicitly avoids promising immediate physical deletion. The service operator still needs to publish a real privacy contact and hosting-provider disclosures before public launch.

Run `npm run lint`, `npm run build`, `npm test`, and `git diff --check` once for this phase. No commit or push is part of this work.
