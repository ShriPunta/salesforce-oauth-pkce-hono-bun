import { Hono } from "hono";
import { logger } from "hono/logger";
import { serveStatic } from "hono/bun";
import { SalesforceOAuthService } from "./services/salesforce-oauth.service.ts";
import { SalesforceConnectionService } from "./services/salesforce-connection.service.ts";
import { MemoryTokenStore } from "./store/memory-store.ts";
import type { TokenStore } from "./store/types.ts";
import { sessionMiddleware } from "./middleware/session.ts";
import { ensureSalesforceConnection } from "./middleware/sf-connection.ts";
import { createOAuthRouter } from "./routes/sf.oauth.ts";
import { sfApiRouter } from "./routes/api/sf.ts";
import type { AppEnv } from "./types.ts";
import { loadEnv } from "./env.ts";

export interface CreateAppOptions {
  store?: TokenStore;
}

/**
 * Build the Hono app. Pass a custom TokenStore to swap persistence.
 * Exported for testing / embedding; the default export at the bottom is what
 * `bun run` (and Node, via the same fetch-export pattern) actually serves.
 */
export function createApp(opts: CreateAppOptions = {}) {
  const {
    SF_CLIENT_ID: clientId,
    SF_REDIRECT_URI: redirectUri,
    SESSION_SECRET: sessionSecret,
    SF_CLIENT_SECRET: clientSecret,
    SF_LOGIN_URL: loginUrl,
    SF_API_VERSION: apiVersion,
  } = loadEnv();

  const store: TokenStore = opts.store ?? new MemoryTokenStore();
  const oauth = new SalesforceOAuthService({
    clientId,
    clientSecret,
    redirectUri,
    loginUrl,
  });
  const connections = new SalesforceConnectionService(store);

  const app = new Hono<AppEnv>();
  app.use("*", logger());
  app.use("*", sessionMiddleware(sessionSecret));

  app.route(
    "/auth/sf",
    createOAuthRouter({
      oauth,
      connections,
      store,
      defaultApiVersion: apiVersion,
      defaultLoginUrl: loginUrl,
    }),
  );

  app.use("/api/sf/*", ensureSalesforceConnection({ oauth, connections }));
  app.route("/api/sf", sfApiRouter);

  // Static test page at /
  app.use("/*", serveStatic({ root: "./public" }));
  app.get("/", serveStatic({ path: "./public/index.html" }));

  return app;
}

const app = createApp();
const port = Number(process.env.PORT ?? 3000);

// Hono fetch-export entry: works under both Bun (`bun server/index.ts`) and Node
// (with @hono/node-server). No Bun.serve / Bun.file used.
console.log(`[bun-hono-sf] listening on http://localhost:${port}`);

export default {
  port,
  fetch: app.fetch,
};
