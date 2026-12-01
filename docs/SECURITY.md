# Security notes and current threat boundary

## Current protections

- Message text is encrypted in the browser with AES-256-GCM before it reaches the relay. The room key is carried in the invite URL fragment, which browsers do not send in HTTP requests.
- A separate six-character room code is checked by the server. The server stores a per-room scrypt digest, applies per-IP and per-room attempt limits, and compares code digests with a constant-time comparison.
- Successful creation/join issues a random 256-bit capability. The server stores only its digest and requires the capability for message history and WebSocket access. The client sends it in an Authorization header or WebSocket subprotocol, not the URL.
- Message envelopes, room metadata, capabilities, reactions, and pins are held in Redis with TTLs bounded by room expiry. MongoDB message persistence is no longer used.
- Shared files are encrypted with the room key in the browser using AES-GCM. Redis stores only ciphertext and a small amount of metadata, enforces 2 MB per-file and 10 MB/20-file room limits, and applies room-bounded TTLs. Downloads require a room capability and successful client-side decryption.
- Pending messages in browser storage are ciphertext only. The UI removes them when acknowledged or the room expires.
- The backend enforces WebSocket Origin allowlists, payload validation/size limits, per-IP connection caps, message/action rate limits, heartbeat, backpressure, and graceful shutdown.
- WebSocket admission counts pending upgrades toward the configured per-process and per-IP limits. Binary frames are rejected; each connection has a bounded inbound frame queue, and slow outbound consumers are closed. Display-name presence can be announced once per connection.
- Message sends are limited both per room capability and per client IP. When Redis pub/sub fanout fails, the connection receives an error and closes so it can reconnect and restore available room state.

## Limitations and risks

- A six-character code is low entropy and must not be used as an encryption key. Rate limits reduce guessing but cannot prevent distributed guessing or denial of service.
- Redis stores active room data. TTL does not prove immediate physical deletion, especially if persistence, backups, replicas, or provider snapshots retain data. Verify the deployed Redis policy before claiming “never stored” or guaranteed deletion.
- Redis loss can make active room messages unavailable. The current service does not provide durable recovery by design.
- Connection caps apply per service process. Redis-backed pub/sub allows multiple instances to relay events, but real concurrent-user capacity has not been load-tested and must be measured against the deployed instance and Redis configuration.
- The shared room key has no key rotation, forward secrecy, post-compromise recovery, authenticated identity, or independent key verification. The experimental X3DH/Double Ratchet modules are unused.
- Display names are unverified. Any room capability holder can impersonate a name. Live presence and authenticated membership roles are not implemented.
- Local IndexedDB/localStorage are accessible to same-origin JavaScript, extensions, malware, or anyone with access to an unlocked browser profile.
- The countdown ends client participation at the expiry time; Redis cleanup is TTL-based and may lag. The UI must not claim precise physical deletion.
- No account or WebRTC security model is implemented yet. File sharing has not had a dedicated integration/security test pass; room key holders can decrypt shared files, and Redis provider persistence/backup behavior still needs deployment verification.

## Before high-risk use

Use a maintained, independently reviewed browser-compatible messaging protocol; add verified identity/key comparison and rotation; threat-model XSS, invite forwarding, recovery, and abuse; verify Redis persistence/deletion behavior with the hosting provider; and test malformed frames, replay, rate-limit bypass, multi-instance expiry, and dependency failures. Do not describe the current system as Signal-compatible or forward-secret.
