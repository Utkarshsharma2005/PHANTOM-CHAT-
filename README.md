# Phantom Chat

Phantom Chat is an anonymous, time-limited room chat with browser-side AES-GCM encryption, a Next.js/React frontend, and a Node.js WebSocket relay. The frontend is intended for Vercel; the backend runs as a persistent Render service. Redis holds active room metadata, encrypted message envelopes, and room actions with TTLs bounded by room expiry; Redis also handles cross-instance fan-out and rate limits. There is no account or signup system yet.

Implemented room flows include named timed rooms, an invite link plus a separately shared six-character join code, host-only rename/code rotation, capability-checked history and WebSocket access, encrypted text messages, local encrypted outbox/reconnect within the same tab session, live connection-based participant names, reactions, replies, pins, emoji insertion, and encrypted room file sharing (2 MB per file, 10 MB/20 files per room). Files are encrypted in the browser and stored as ciphertext in the active room until its TTL expires. Closing the tab ends that browser's local room session; other members remain until room expiry. Message search currently covers messages loaded in the browser. Voice/video calls, multi-room navigation, and accounts are not implemented.

## Development

See [Deployment](docs/DEPLOYMENT.md) for local setup, required environment variables, and deployment steps. Next.js serves the browser app on port 5173 while the Express API and WebSocket relay use port 4000.

```sh
npm ci --legacy-peer-deps
npm run dev
```

Run checks with `npm run lint`, `npm run build`, and `npm test`.

## UI foundation

Shared visual tokens live in [src/theme.css](src/theme.css) and drive the application stylesheet and Tailwind color utilities. Phase 0 tokens are documented in [docs/UI-0.md](docs/UI-0.md), the landing page and privacy overview in [docs/UI-1.md](docs/UI-1.md), the create/join conversion flow in [docs/UI-2.md](docs/UI-2.md), and the chat/realtime hardening pass in [docs/UI-3.md](docs/UI-3.md). The privacy overview reflects current storage and encryption behavior; it does not claim that active room data is never stored or guarantee immediate physical deletion.

## Architecture and security

- [Architecture overview](docs/ARCHITECTURE.md)
- [Security boundary and known limitations](docs/SECURITY.md)
- [Cryptography notes](docs/CRYPTOGRAPHY.md)

The current encryption design uses one AES-GCM room key in the invite URL fragment and a separate room code checked by the server. The server stores encrypted envelopes in Redis until the room expires. This does not provide authenticated identities, forward secrecy, or Signal Protocol compatibility. Redis is storage while the room is live; see the security notes before using it with sensitive conversations.
