import { Hono } from "hono";
import { logger } from "hono/logger";
import { appContext } from "./context/app-context.ts";
import { corsMiddleware } from "./middleware/cors.middleware.ts";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.middleware.ts";
import { basePublicRouter } from "./routes/base.public.router.ts";
import { sfOauthRouter } from "./routes/sf-oauth.router.ts";
import { sfApiProtectedRouter } from "./routes/sf-api.protected.router.ts";
import { staticRouter } from "./routes/static.router.ts";
import type { AppEnv } from "./types.ts";

appContext.initialize();

const app = new Hono<AppEnv>();
app.onError(errorHandler);
app.notFound(notFoundHandler);

app.use(logger());
app.use(corsMiddleware);

// Public routes
app.route("/", basePublicRouter);

// Auth routes
app.route("/auth/sf", sfOauthRouter);

// Protected API routes
app.route("/api/sf", sfApiProtectedRouter);

// Static assets
app.route("/", staticRouter);

const port = appContext.env.PORT;
console.log(`[bun-hono-sf] listening on http://localhost:${port}`);

export default {
  port,
  fetch: app.fetch,
};
