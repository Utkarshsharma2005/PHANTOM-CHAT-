# Phantom Chat product implementation plan

## Product decision

Phantom is an anonymous, time-limited room chat. Accounts are optional persistent convenience: only the minimum account/profile record and authentication material may persist. Room membership, presence, messages, message actions, call signaling, and encrypted file blobs are session data and must expire with the room. The application must not retain readable chat history after room expiry.

An account must not silently make rooms or messages permanent. Users can enter without an account, and account holders must still be able to start an anonymous room. The account system must not expose a user's rooms or contacts to other users unless the user explicitly shares an invite.

## Phase 0 repository baseline

The current working tree is a Next.js 16 / React 19 client with a separate Express 5 + `ws` server. The room UI and crypto helpers are in `src/components/ChatRoom.tsx`, `src/components/HomeView.tsx`, and `src/lib/crypto.ts`; room history and realtime delivery are implemented in `server/index.mjs` and `src/lib/realtime.ts`.

Already implemented before this work: browser AES-GCM message encryption, invite links with key in the URL fragment, IndexedDB session key storage, local encrypted outbox, WebSocket reconnect, server acknowledgements, message history pagination, MongoDB TTL history, Redis pub/sub/rate limits/cache, room timer UI, room creation/join, copy invite, loaded-message search, and responsive chat UI.

Implemented in the current work: explicit server-side room creation with a per-room scrypt-hashed six-character code, code-verified joining with per-IP and per-room rate limits, per-join 256-bit capabilities, capability-protected history and WebSockets, Redis TTL-backed room/message/action/presence/file state (in place of MongoDB history), host-only room rename and code rotation, live connection-based participants, reactions, pins, replies bound into AES-GCM additional data, emoji insertion, bounded older-history search, and client-encrypted file upload/download. File sharing is capped at 2 MB per file, 10 MB and 20 files per room. Backend integration checks cover join authorization, presence, actions, expiry, and history; they have not yet been extended to verify file APIs. Accounts, calls, recent-room navigation, and direct messages remain outstanding.

Known gaps relevant to the requested work:

- Redis provider persistence/backup/deletion behavior has not yet been verified against the desired ephemeral lifecycle.
- Room creation and name are now server-validated; a separate join code and reconnect capability are implemented.
- The current frontend has no account system; sender names remain unverified. Presence shows active connections only.
- Voice/video controls remain placeholders. File uploads currently show a simple status but do not report byte-level progress or support canceling an in-flight upload. Direct messages and multi-room navigation are not implemented.
- Redis is now the active room/message/action store with TTLs bounded by room expiry. Development without Redis uses process memory only.
- Existing client session persistence is local browser storage and does not establish account identity or server-side membership.

Preserve the current encryption boundary and reconnect/outbox behavior while changing persistence. Mongo history writes have been removed. Do not claim physical deletion is guaranteed until Redis persistence, replicas, and backups are verified in deployment configuration.

## Session and invite security model

- Each room has a server-side random room identifier and a fixed expiration timestamp.
- The shareable invite contains the room URL plus a six-character join code. The invite URL carries a cryptographic room key only in the URL fragment; fragments are not sent in HTTP requests. The join code is an additional access check, not a replacement for encryption.
- Six-character codes are low entropy. The server must apply per-room and per-IP attempt limits, constant-time verification, short room lifetimes, and code rotation/revocation. Never use the code alone as an encryption key.
- Room messages and active session state live in Redis with an absolute TTL no later than room expiry. MongoDB must not receive message bodies, ciphertext, or session event history. Redis is ephemeral cache/state, but it is still storage while a room is active; deployment persistence and backup settings must be configured and documented to match the deletion promise.
- A reconnecting participant reauthenticates with the room capability and receives only currently active room state. Redis TTL provides bounded recovery while the room exists. It does not guarantee recovery through Redis loss or after room expiry.
- Refresh/network reconnect may resume in the same tab session. Closing the app ends that browser's local participant session; other participants' room remains active until its selected expiry.
- Names are unverified display names. Presence is connection state, not identity verification. Join/leave events are live ephemeral events and are not retained as a user activity log.
- On room expiry, room access, Redis state, upload objects, and active signaling state expire or are deleted. The UI must explain any bounded cleanup delay imposed by storage infrastructure.

## Delivery phases

### Phase 0 — Requirements and baseline

- Preserve the current working tree and inspect existing flows before edits.
- Freeze the anonymous timed-room product contract above.
- Write acceptance criteria and threat boundaries for every advertised control.
- Identify where the current MongoDB history path conflicts with ephemeral-only retention.

Exit: product contract, data lifecycle, migration strategy, and testable acceptance criteria are reviewed.

### Phase 1 — Daily-use room product

Implement the full set of currently missing or incomplete UI capabilities as actual room features:

1. Real room navigation and recent rooms, with no public directory; direct messages are excluded until a private identity/discovery model is designed.
2. Room creation with a user-selected room name, duration, generated invite URL, and six-character join code.
3. Join flow requiring the invite and code once per browser session; safe rejoin after transient reconnect using the local session capability.
4. Room settings for name, expiry visibility, invite copy/rotation, and leaving.
5. Honest participant list and live joining/online/left presence for unverified display names.
6. Full retained-room search over the active ephemeral history window.
7. Explicit delivery, reconnect, expiry, and cleanup states.
8. Emoji picker and accessible composer behavior.
9. File sharing with client-side encryption, limits, progress, cancellation, and expiry cleanup.
10. Voice/video calling with WebRTC signaling, permission handling, device controls, and documented TURN infrastructure.
11. Remove demo-only sample users, rooms, messages, and nonfunctional controls from the product path.
12. Accurate security, room-expiry, and storage language.

Exit: every visible control performs its described operation; room data expires according to the documented lifecycle; mobile and keyboard flows work.

### Phase 2 — Persistent message actions within ephemeral rooms

- Implement encrypted/persisted-with-TTL reactions, threaded replies, and pinned messages.
- Preserve room-level authorization, idempotency, ordering, validation, and restore across reconnects.
- Store action state only in the active ephemeral room store, with TTL bounded by room expiry.
- Remove or disable any action that cannot meet those guarantees.

Exit: two participants see consistent actions, reconnect restores current actions, duplicate requests do not duplicate state, and expiry removes action state.

### Phase 3 — Optional accounts and profile convenience

- Add account registration/login, secure password hashing, session revocation, and account deletion.
- Persist only necessary profile/authentication fields; do not associate anonymous rooms with an account by default.
- Explain that active room state is temporary and may be unavailable after service/storage failure.

Exit: account deletion removes profile/auth data and never extends room/message retention.

### Phase 4 — Ephemeral infrastructure and security

- Replace durable MongoDB message history with Redis TTL-backed active room state; preserve Redis only for live room lifetime.
- Configure and verify Redis persistence/backups/eviction policy against the stated deletion promise.
- Add rate limits, invite code rotation, room capability validation, abuse controls, observability without content, and cleanup verification.
- Review encryption and WebRTC/file threat models; do not claim forward secrecy or verified identity without implementation and review.

Exit: data lifecycle is demonstrated with expiry and failure tests; no durable message-history path remains.

### Phase 5 — Verification and controlled launch

- Unit, integration, and browser E2E coverage for account, room, invite, presence, messages, actions, file, call, reconnect, and expiry flows.
- Accessibility, responsive, browser compatibility, rate-limit, storage failure, and security checks.
- Private alpha with real user feedback and privacy-preserving usage metrics.
- Release checklist, support path, incident response, and truthful public documentation.

Exit: release evidence is recorded; no placeholder controls or unverified claims remain.

### Phase 6 — Discovery and growth

- Public SEO pages are indexable while chat and invite routes remain noindex.
- Add canonical metadata, robots.txt, sitemap, Search Console, and original audience-focused content.
- Recruit users in relevant communities and track visit → room created → invite joined → conversation completed → return, without collecting message contents.
- Publish only measured adoption numbers in portfolio/resume material.

## Non-goals unless explicitly revisited

- Public room search or public profiles.
- Direct messages between account identities.
- Durable message history or account-linked room archives.
- Claims that a six-character code alone provides strong cryptographic security.
- Claims of guaranteed deletion before storage TTL behavior and infrastructure are verified.

