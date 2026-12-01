# Phantom Chat architecture

## Current implementation

```text
Browser (Next.js client)
  ├─ Web Crypto AES-GCM message encryption
  ├─ IndexedDB: room key, display name, room capability, expiry (cleared after tab session ends)
  ├─ sessionStorage: active-tab marker and invite copy data
  ├─ localStorage: encrypted unsent-message envelopes
  └─ HTTPS / WSS
        ↓
Node service (Express + ws)
  ├─ Redis: active room metadata and code hash (room TTL)
  ├─ Redis: encrypted message envelopes (room TTL)
  ├─ Redis: reactions and pin state (room TTL)
  ├─ Redis: cross-instance pub/sub and rate limits
  └─ Development fallback: process memory only
```

MongoDB message persistence has been removed. The backend does not receive plaintext message content or the room encryption key. Redis holds encrypted envelopes and session metadata while a room is active; this is temporary storage, not “never stored.” Deployment-level Redis persistence, backups, eviction behavior, and physical deletion guarantees still need verification before making stronger deletion claims.

## Room access

- The client generates a random room ID, AES key, and six-character code using Web Crypto.
- The create endpoint stores the room name, fixed expiry, and a per-room scrypt digest of the code in Redis. The raw code is returned to the creator for separate sharing.
- Joining requires the URL and code. The server rate-limits attempts, compares the code digest, and issues a fresh 256-bit room capability.
- History requests use the capability in an Authorization header. WebSocket handshakes offer the capability as a subprotocol, not in the URL.
- Capabilities are stored as digests and expire with the room. A browser retains its capability in IndexedDB to reconnect after refresh/network interruption in the same tab session. When the tab session ends, the next app visit clears local room credentials and outbox.
- The six-character code is an additional access check, not the encryption key. Room capabilities enforce access after successful code verification.

## Message flow and expiry

- The browser encrypts each message with AES-GCM. Reply target IDs are authenticated as additional data when present.
- WebSocket sends use a message ID for idempotent retries. Redis atomically inserts a message by ID into a room hash and an ordered index; both keys receive the room's remaining TTL.
- History is paginated and requires a valid room capability. The client decrypts returned envelopes locally.
- Reactions and pins are keyed by room and expire with the room. The current live room protocol restores active actions on reconnect.
- Local outbox messages contain ciphertext only and are removed after acknowledgement or room expiry.
- In development without Redis, rooms and messages are process-local and lost when the service restarts. Production requires Redis.

## Realtime capacity safeguards

- WebSocket upgrades check origin, room expiry, and a room capability before accepting a peer. Pending handshakes count against the process-wide and per-IP connection caps so simultaneous upgrades cannot exceed those limits.
- Defaults are 2,000 connections and 20 connections per IP per service process. Message sending is limited per capability and per IP. These are per-process limits, not a guarantee of a specific production capacity.
- Each socket processes text frames in order, rejects binary frames, and bounds queued frames. Outbound fanout closes slow consumers instead of allowing unbounded socket buffers.
- Redis pub/sub distributes messages, reactions, pins, and presence across service instances. This does not make delivery durable during a Redis/pub-sub outage; reconnect restores persisted room state where it remains available.
- Fanout is proportional to the number of connected peers in a room. Real capacity depends on message rate and size, room size, instance count, Redis, network limits, and hosting configuration. Load testing against the production topology is still required before publishing capacity claims.

## Known limits

- Redis can lose state during outages or eviction; reconnect is not guaranteed if the active Redis data is lost.
- The room code has only six characters. Rate limiting raises the cost of guessing but does not make it a high-entropy secret.
- Display names are user supplied. There is no identity verification, account system, live presence, multi-room navigation, file storage, or call signaling yet.
- Message search currently searches decrypted messages loaded in the browser, not all retained room history.
- The UI countdown reflects the room expiry. Redis TTL cleanup can lag the exact displayed deadline, and deployment persistence settings affect deletion guarantees.
