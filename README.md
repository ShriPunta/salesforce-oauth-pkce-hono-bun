# bun-hono-salesforce-backend

Minimal, opinionated Hono backend that wires up Salesforce OAuth (PKCE), an auto-refreshing `SalesforceClient`, and a **pluggable** token store. No DB lock-in - bring your own persistence.

Stack: **Bun** runtime (Node-compatible, it uses Hono's fetch-export entry pattern, no `Bun.serve` / `Bun.file`).

## Layout

```
server/
  main.ts                                # Hono entry (Bun + Node compatible)
  config/env.ts                          # zod-validated env loader
  routes/base.router.ts                  # composes sub-routers
  routes/sf-oauth.router.ts              # /auth/sf/{authorize,callback,status,logout}
  routes/sf-api.protected.router.ts      # sample protected routes using c.var.sfClient
  client/SalesforceClient.ts             # REST client w/ single-shot auto-refresh
  middleware/sf-connection.middleware.ts # loads connection -> attaches sfClient
  middleware/session.middleware.ts       # signed-cookie sessionId
  services/
    salesforce-oauth.service.ts     # PKCE auth URL, token exchange, refresh, introspect
    salesforce-connection.service.ts# bridge between OAuth payloads and TokenStore
  utils/pkce.ts                     # node:crypto PKCE helpers
  store/
    types.ts                        # TokenStore interface
    memory-store.ts                 # default in-process impl
public/
  index.html                        # test page: login, status, /limits, /orgs
.env.example
```

## Setup

```sh
bun install
cp .env.example .env
# edit .env: SF_CLIENT_ID, SF_REDIRECT_URI, SESSION_SECRET (and optionally SF_CLIENT_SECRET)
bun dev
# open http://localhost:3000
```

In your Salesforce Connected App:
- Enable OAuth, scopes: `api, web, refresh_token, offline_access, openid`.
- Callback URL: `http://localhost:3000/auth/sf/callback` (must match `SF_REDIRECT_URI`).
- Enable PKCE. If you also want introspection, keep the client secret and put it in `SF_CLIENT_SECRET`.

## Swapping the TokenStore

- The default `MemoryTokenStore` is fine for local dev only.
- It forgets everything on restart.
- Implement `TokenStore` (`server/store/types.ts`) with your preferred backend (Redis, Postgres, Supabase, KV, etc.) and pass it in:

```ts
import { createApp } from "./server/main.ts";
import { MyRedisTokenStore } from "./my-redis-store.ts";

const app = createApp({ store: new MyRedisTokenStore(redis) });
export default { port: 3000, fetch: app.fetch };
```

The interface has six methods  three for transient PKCE state
(`putPendingState` / `takePendingState`) and three for the active connection
(`saveConnection` / `getConnection` / `updateTokens` / `deleteConnection`).
This template keys everything by the browser session id; a multi-user app
would key by `userId` instead.

## How auto-refresh works

`SalesforceClient.request` catches `401` and `403 Bad_OAuth_Token`, calls
`SalesforceOAuthService.refreshToken`, swaps the access token in-place, and
**retries the original request once** (no recursion). Concurrent refreshes are
coalesced via an in-process promise; for multi-instance deployments your
`TokenStore` should add a distributed lock around `updateTokens`.

`onTokenRefresh` (set up in `middleware/sf-connection.ts`) writes the new
tokens back through `TokenStore.updateTokens`. `onTokenRefreshFailure` deletes
the dead connection so the user re-authenticates  swap that for a
"mark-as-failed" UX if you want.

## Verification

What was verified locally:
- `bun install` succeeds.
- `bun dev` boots and binds the configured port.
- `bunx tsc --noEmit` is clean.

What is **not** verified (no real SF credentials available in this
environment):
- The actual OAuth round-trip with Salesforce.
- Real token refresh against `/services/oauth2/token`.
- The `/api/sf/limits` / `/api/sf/orgs` calls against a real org.

To verify end-to-end yourself: fill in `.env` with a real Connected App,
`bun dev`, open `http://localhost:3000`, click **Login with Salesforce**, then
click **GET /api/sf/limits**. To force a refresh, mutate the stored access
token in the running process (e.g. via a debugger) and click again  the
client should silently refresh and succeed.

## License

MIT  Copyright (c) 2026 Shri.
