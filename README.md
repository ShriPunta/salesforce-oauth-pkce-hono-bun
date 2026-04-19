# bun-hono-salesforce-backend
![Screenshot of the App](assets/screenshot_1.png)

Minimal, opinionated Hono backend that wires up Salesforce OAuth (PKCE), an auto-refreshing `SalesforceClient`, and a **pluggable** token store. No DB lock-in, bring your own persistence.

Stack: **Bun** runtime · Hono · Zod · TypeScript.

## Inspiration

While building [SFDevTools](https://www.sfdevtools.com), I struggled and learned a lot of things while building a secure Salesforce OAuth 2.0 Flow for Web Apps with PKCE and refresh tokens (via Connected Apps). I have tried to compile my learnings into a minimal reproducible Salesforce OAuth code repo which you can copy and hopefully it will save you lots of time in your app.

## Features

- **Test Page**: It features a simple `public/index.html` where you can test the OAuth flow. Utility functions include `cleanCustomDomainString` to clean a pasted URL to use a custom domain of choice, and `forceReauth` if the user wishes to explicitly re-login.
- **Route Organization**: The server is organized by public and protected routes. Protected routes expect a valid session, validated by middleware. Core PKCE logic resides in `server/routes/sf-oauth.router.ts` and `server/services/salesforce-oauth.service.ts`.
- **PKCE Best Practices**: Follows PKCE best practices by building a custom auth URL with a code verifier and code challenge.
- **Pluggable Architecture**: Uses an in-memory store as a database for demonstration. See `server/store/types.ts` for the store interface. You can easily plug and play postgres or redis for your own app.
- **API Client**: The `server/client/SalesforceClient.ts` is a minimal and powerful API client singleton which does `query`, `queryAll`, `request` and other operations.
- **Semaphore Auto-Refresh Logic**: The `SalesforceConfig` hook (`server/middleware/sf-connection.middleware.ts`) automatically handles refreshing expired tokens. If concurrent requests are made while a refresh is in progress, the requests wait for the original refresh to finish before proceeding.
- **Sample Protected Route**: `GET /api/sf/limits` is included as a minimal end-to-end smoke test — it calls the Salesforce `/limits` endpoint using the stored access token, so you can verify the OAuth flow and token refresh are working correctly.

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

## Scope & design constraints

This template is intentionally minimal: **one Salesforce connection per session ID**. The `TokenStore` interface is keyed only by `sessionId`, so `getConnection` returns a single `StoredSalesforceConnection | null` and `saveConnection` overwrites whatever was there.

If you need multiple orgs per session (e.g. a user connected to both production and a sandbox simultaneously), you would introduce a `connectionId` dimension to every `TokenStore` method and teach the middleware which connection to load on each request (via a query param, header, or a "default connection" pointer stored on the session).

## Happy path flow

```mermaid
sequenceDiagram
    actor Browser
    participant Server
    participant TokenStore
    participant Salesforce

    Note over Browser,Server: First request — no cookie yet
    Browser->>Server: GET /auth/sf/authorize
    Server->>Server: sessionMiddleware: mint UUID sid,<br/>set signed httpOnly cookie
    Server->>Server: generate PKCE pair (verifier + challenge) + state UUID
    Server->>TokenStore: putPendingState(sid, { state, codeVerifier, ... })
    Server-->>Browser: { authorizationUrl } + Set-Cookie: sid=<signed-uuid>

    Browser->>Salesforce: redirect to authorizationUrl
    Note over Browser,Salesforce: User logs in and grants consent
    Salesforce-->>Browser: redirect to /auth/sf/callback?code=...&state=...

    Browser->>Server: GET /auth/sf/callback?code=...&state=...
    Server->>Server: sessionMiddleware: verify cookie → sid
    Server->>TokenStore: takePendingState(sid, state) → { codeVerifier }
    Server->>Salesforce: POST /token (code + codeVerifier)
    Salesforce-->>Server: { access_token, refresh_token, instance_url, ... }
    Server->>Salesforce: GET /userinfo (access_token)
    Salesforce-->>Server: { user_id, organization_id, preferred_username }
    Server->>TokenStore: saveConnection(sid, StoredSalesforceConnection)
    Server-->>Browser: redirect to /?connected=1

    Note over Browser,Server: Subsequent protected requests
    Browser->>Server: GET /api/sf/limits (cookie: sid=...)
    Server->>Server: sessionMiddleware: verify cookie → sid
    Server->>TokenStore: getConnection(sid) → StoredSalesforceConnection
    Server->>Server: build SalesforceClient, set c.var.sfClient
    Server->>Salesforce: GET /services/data/vXX.X/limits (Bearer access_token)
    Salesforce-->>Server: limits payload
    Server-->>Browser: 200 { ... }

    Note over Browser,Server: Token expired — auto-refresh
    Browser->>Server: GET /api/sf/limits (cookie: sid=...)
    Server->>Salesforce: GET /limits → 401
    Server->>Salesforce: POST /token (refresh_token) → new access_token
    Server->>TokenStore: updateTokens(sid, { accessToken, ... })
    Server->>Salesforce: GET /limits (new access_token) — retry once
    Salesforce-->>Server: limits payload
    Server-->>Browser: 200 { ... }
```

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