# UI Phase 3: Chat core and realtime hardening

Phase 3 updates the active room interface and strengthens the existing real-time relay without changing the message encryption format or room API.

## What changed

- Centered the chat column at a 760px maximum between a 240px room sidebar and the room details panel.
- Updated the header to show real connection/presence state, the live room countdown, Copy invite, Settings, and Leave. Removed voice/video controls because no calling flow exists.
- Removed the direct-message empty state because direct messages are not implemented.
- Grouped consecutive messages from the same sender and added date separators based on each message’s actual timestamp.
- Kept the composer at the bottom, preserved Enter/Shift+Enter behavior, added a visible focus ring, and moved the emoji picker into a floating panel.
- Made message actions visible on touch screens. Reactions, replies, pins, files, settings, and member presence remain connected to existing working flows.
- Showed a truthful room data note and avoid showing stale member counts while the connection is down.
- Added connection reservations during WebSocket admission, per-IP send limits, bounded inbound frame queues, binary-frame rejection, outbound backpressure handling, stale Redis presence pruning, and fanout failure handling.
- Prevented a socket from repeatedly changing its display name after joining. Fixed local expiry cleanup and made shutdown idempotent.

## Walkthrough

1. Create a room and confirm the header reports the actual connection state, online member count, and live countdown.
2. Open the same invite in another browser session and verify both participants appear while connected. Disconnect one session and confirm presence becomes unavailable or updates after reconnection.
3. Send consecutive messages from one participant and then from another. Confirm author/avatar grouping and date separators follow the message timestamps.
4. Use React, Reply, and Pin on a message. Open the emoji picker and insert an emoji. Share and download a small file if the room’s existing file support is enabled.
5. Open Room Settings, rename the room or rotate the code as host, then close settings. Verify the unsupported call buttons and direct-message placeholder are gone.
6. Use the chat at desktop, narrow tablet, and mobile widths. On mobile, verify the bottom tabs switch Rooms, Chat, and Members; open Settings from the header and close it from the details panel.
7. Run `npm run lint`, `npm run build`, `npm test`, and `git diff --check` once.

## Limits

The backend defaults to 2,000 connections and 20 per IP per service process. These are admission limits, not measured capacity. Room broadcast work grows with the number of peers, and cross-instance delivery depends on Redis pub/sub. No production load test has been run. Calling, direct messages, and multi-room navigation remain unimplemented; their controls are not presented as functional.
