# bun-hono-salesforce-backend

Minimal, opinionated Hono backend that wires up Salesforce OAuth (PKCE), an auto-refreshing `SalesforceClient`, and a **pluggable** token store. No DB lock-in — bring your own persistence.

Stack: **Bun** runtime · Hono · Zod · TypeScript.

## Layout

```
server/
  main.ts                                # Hono entry point (Bun-native)
  types.ts                               # AppEnv / AppVariables (typed c.var)
  context/app-context.ts                 # process-wide singletons; call initialize() once
  config/env.ts                          # Zod-validated env loader
  routes/
    base.public.router.ts                # GET /health
    sf-oauth.router.ts                   # /auth/sf/{authorize,callback,status,logout}
    sf-api.protected.router.ts           # sample protected routes using c.var.sfClient
    static.router.ts                     # serves public/ via hono/bun serveStatic
  client/SalesforceClient.ts             # REST client w/ single-shot auto-refresh
  middleware/
    cors.middleware.ts                   # CORS_ORIGINS-driven cors() wrapper
    session.middleware.ts                # signed-cookie sessionId
    sf-connection.middleware.ts          # loads connection → attaches sfClient
    error-handler.middleware.ts          # structured ErrorShape responses
  services/
    salesforce-oauth.service.ts          # PKCE auth URL, token exchange, refresh, introspect
    salesforce-connection.service.ts     # bridge between OAuth payloads and TokenStore
  utils/
    pkce.ts                              # node:crypto PKCE helpers
    errors.ts                            # APIError class
  store/
    types.ts                             # TokenStore interface
    memory-store.ts                      # default in-process impl
public/
  index.html                             # test page: login, status, /limits, /orgs
.env.example
```

## Setup

```sh
bun install
cp .env.example .env
# edit .env — required: SF_CLIENT_ID, SF_REDIRECT_URI, SESSION_SECRET
bun dev          # hot-reload via bun --hot
# open http://localhost:3000
```

In your Salesforce Connected App:
- Enable OAuth, scopes: `api, web, refresh_token, offline_access, openid`.
- Callback URL: `http://localhost:3000/auth/sf/callback` (must match `SF_REDIRECT_URI`).
- Enable PKCE. Keep the client secret only if you need token introspection (`SF_CLIENT_SECRET`).

## Environment variables

| Variable | Required | Default | Notes |
|---|---|---|---|
| `SF_CLIENT_ID` | ✓ | — | Connected App consumer key |
| `SF_REDIRECT_URI` | ✓ | — | Must match Connected App callback URL |
| `SESSION_SECRET` | ✓ | — | Min 16 chars; signs the session cookie |
| `SF_CLIENT_SECRET` | — | — | Only needed for token introspection |
| `SF_LOGIN_URL` | — | `https://login.salesforce.com` | Use `https://test.salesforce.com` for sandboxes |
| `SF_API_VERSION` | — | `60.0` | Salesforce API version |
| `PORT` | — | `3000` | HTTP port |
| `CORS_ORIGINS` | — | `http://localhost:3000` | Comma-separated; `*` disables credentials |

## Swapping the TokenStore

The default `MemoryTokenStore` is in-process only — it forgets everything on restart.

Implement `TokenStore` (`server/store/types.ts`) with your preferred backend (Redis, Postgres, Supabase, KV, etc.) and pass it to `appContext.initialize`:

```ts
// entry.ts — your custom entry point
import { appContext } from "./server/context/app-context.ts";
import { MyRedisTokenStore } from "./my-redis-store.ts";
import app from "./server/main.ts"; // re-export or re-wire

appContext.initialize({ store: new MyRedisTokenStore(redis) });
export default { port: appContext.env.PORT, fetch: app.fetch };
```

`TokenStore` has five methods:
- **Transient PKCE state** (keyed by `sessionId` + `state`): `putPendingState` / `takePendingState`
- **Active connection** (keyed by `sessionId`): `saveConnection` / `getConnection` / `updateTokens` / `deleteConnection`

For a multi-user app, key connections by `userId` instead of `sessionId`.

## How auto-refresh works

`SalesforceClient.request` catches `401` and `403 Bad_OAuth_Token`, calls `SalesforceOAuthService.refreshToken`, swaps the access token in-place, and **retries the original request once** (no recursion). Concurrent refreshes are coalesced via an in-process promise; for multi-instance deployments your `TokenStore` should add a distributed lock around `updateTokens`.

`onTokenRefresh` (wired in `middleware/sf-connection.middleware.ts`) persists new tokens via `TokenStore.updateTokens`. `onTokenRefreshFailure` deletes the dead connection so the user re-authenticates — swap that for a "mark-as-failed" path if you prefer.

## Error handling

All errors are returned as a consistent `ErrorShape`:

```ts
{ error: { code: string; message: string; status: number; details?: unknown } }
```

Throw `APIError` (from `server/utils/errors.ts`) in route handlers for typed error responses. `SalesforceError` and Hono's `HTTPException` are also handled automatically.

## Routes

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/health` | public | Liveness check |
| `GET` | `/auth/sf/authorize` | public | Starts PKCE OAuth flow |
| `GET` | `/auth/sf/callback` | public | OAuth callback |
| `GET` | `/auth/sf/status` | public | Connection status |
| `POST` | `/auth/sf/logout` | public | Clears session |
| `GET` | `/api/sf/limits` | session | SF org limits |
| `GET` | `/api/sf/orgs` | session | SF org info |

## Verification

Verified locally:
- `bun install` succeeds.
- `bun dev` boots and binds the configured port.
- `bunx tsc --noEmit` is clean.

Not verified (no real SF credentials in this environment):
- The OAuth round-trip with Salesforce.
- Real token refresh against `/services/oauth2/token`.
- `/api/sf/limits` / `/api/sf/orgs` against a real org.

To verify end-to-end: fill in `.env` with a real Connected App, `bun dev`, open `http://localhost:3000`, click **Login with Salesforce**, then **GET /api/sf/limits**. To force a refresh, corrupt the stored access token in the running process and click again — the client should silently refresh and succeed.

## License

MIT — Copyright (c) 2026 Shri.
