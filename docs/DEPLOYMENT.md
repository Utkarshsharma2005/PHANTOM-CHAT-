# Deployment and CI/CD

## Local development

1. Copy `.env.example` to `.env` and set `NEXT_PUBLIC_API_URL=http://localhost:4000`.
2. Start Redis locally and set `REDIS_URL`. Redis is optional in development; without it, room metadata, messages, and rate limits are process-local and lost on restart.
3. Run `npm run dev`. It starts the Next.js frontend and WebSocket/API server together.
4. Run `npm run lint`, `npm run build`, and `npm test` before submitting changes.

The default local ports are 5173 (web) and 4000 (API/WebSocket). If another process already uses either port, stop that process or set `WEB_PORT` and/or `CHAT_API_PORT`; the dev launcher passes the selected API URL to the frontend. Use the same browser origin for room creation and joining. A `localhost` invite is only valid on the machine running the services; use the deployed public domain for outside guests.

The frontend uses `NEXT_PUBLIC_API_URL`; it derives `ws://` or `wss://` for the socket by changing the URL scheme. Set `NEXT_PUBLIC_WS_URL` only when the WebSocket endpoint has a different host. Next.js generates a per-response CSP nonce in `proxy.ts`; local development explicitly allows the localhost HTTP and WebSocket API origins, while production allows the configured API/socket origins. Verify both origins in the deployed `connect-src` policy when diagnosing blocked connections.

## Vercel frontend

- Import the repository as a Next.js project; Vercel detects the framework and uses `npm run build`.
- Set `NEXT_PUBLIC_API_URL` to the public Render backend URL (for example `https://phantom-chat-api.onrender.com`).
- In GitHub Actions, configure `VERCEL_TOKEN`, `VERCEL_ORG_ID`, and `VERCEL_PROJECT_ID` repository secrets. The workflow deploys production only after lint, build, and tests pass on `main`.
- Disable independent Vercel Git production deployments if GitHub Actions is the required release gate.

## Render backend and Redis

- Create a Render Blueprint from `render.yaml`. Set `CORS_ORIGINS` to the exact frontend origin.
- The Blueprint creates Render Key Value in the same region and passes its private `connectionString` as `REDIS_URL`.
- Set `CORS_ORIGINS` to the exact Vercel production origin(s), comma separated. Add preview origins only when needed.
- Create a Render deploy hook and set it as the GitHub `RENDER_DEPLOY_HOOK` secret. The backend Blueprint disables automatic deploys so production deploys run only after CI succeeds.
- The service listens on Render's injected `PORT`, exposes `/healthz`, supports WSS upgrades on the same port, and requires Redis in production.

## Scaling and operations

Start with one backend instance and a Redis plan sized for active room state and connections. Monitor Render CPU, memory, open connections, and Redis connection/memory metrics. Increase the service compute plan when one instance approaches resource limits. Add instances manually first; Redis pub/sub carries room messages across instances and Redis TTL keys hold active room state. Load test before selecting limits; do not infer capacity from local development.

Configure Redis persistence, backup, eviction, and replica behavior deliberately. The application sets TTLs to room expiry, but deployment-level snapshots or persistence may retain deleted data. Redis is the active room store, so size memory and connection capacity for peak concurrent rooms and messages.

WebSocket clients reconnect with exponential backoff because deployments and instance replacement close long-lived connections. History uses stable cursor pagination; the browser stores the pending ciphertext outbox until acknowledgements arrive. Keep health checks independent of user data and never log message bodies, invite URLs, crypto keys, or full WebSocket payloads.
