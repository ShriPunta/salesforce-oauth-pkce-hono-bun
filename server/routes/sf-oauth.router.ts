import { Hono } from "hono";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AppEnv } from "../types.ts";
import { sessionMiddleware } from "../middleware/session.middleware.ts";
import { APIError } from "../utils/errors.ts";
import { appContext } from "../context/app-context.ts";

export const sfOauthRouter = new Hono<AppEnv>();
sfOauthRouter.use("*", sessionMiddleware);


const authorizeUrlQuerySchema = z.object({
  apiVersion: z.string().optional(),
  loginUrl: z.url().optional(),
  prompt: z.enum(["login", "consent", "login consent"]).optional(),
  mode: z.enum(["redirect", "json"]).optional(),
});


/**
 * GET /auth/sf/authorize
 * Creates a PKCE pair + state, stashes them against the session, and returns
 * the Salesforce authorization URL. The client can either follow it directly
 * or redirect the browser.
 */
sfOauthRouter.get("/authorize", async (c) => {
  const sessionId = c.get("sessionId");
  const parsed = authorizeUrlQuerySchema.safeParse(c.req.query());
  if (!parsed.success) {
    throw new APIError("InvalidQuery", "Invalid query parameters", 400, parsed.error.issues);
  }
  const apiVersion = parsed.data.apiVersion ?? appContext.env.SF_API_VERSION;
  const loginUrl = parsed.data.loginUrl ?? appContext.env.SF_LOGIN_URL;
  const prompt = parsed.data.prompt;
  const mode = parsed.data.mode;

  const state = randomUUID();
  const { codeVerifier, codeChallenge } = appContext.oauth.createPkcePair();

  await appContext.store.putPendingState(sessionId, {
    state,
    codeVerifier,
    apiVersion,
    loginUrl,
    createdAt: Date.now(),
  });

  const authorizationUrl = appContext.oauth.buildAuthorizationUrl({
    state,
    codeChallenge,
    loginUrl,
    prompt,
  });

  if (mode === "redirect") return c.redirect(authorizationUrl.toString(), 302);
  return c.json({ authorizationUrl: authorizationUrl.toString() });
});


const callbackQuerySchema = z.union([
  z.object({
    code: z.string().min(1),
    state: z.string().min(1),
  }),
  z.object({
    error: z.string().min(1),
    error_description: z.string().optional(),
  }),
]);


/**
 * GET /auth/sf/callback
 * Exchanges the auth code for tokens, fetches userinfo, persists the connection.
 */
sfOauthRouter.get("/callback", async (c) => {
  const sessionId = c.get("sessionId");
  const parsed = callbackQuerySchema.safeParse(c.req.query());
  if (!parsed.success) {
    throw new APIError("InvalidCallback", "Invalid callback query", 400, parsed.error.issues);
  }
  if ("error" in parsed.data) {
    throw new APIError(parsed.data.error, parsed.data.error_description ?? parsed.data.error, 400);
  }
  const { code, state } = parsed.data;

  const pending = await appContext.store.takePendingState(sessionId, state);
  if (!pending) {
    throw new APIError("InvalidState", "Invalid or expired OAuth state", 400);
  }

  try {
    const tokens = await appContext.oauth.exchangeCodeForTokens({
      code,
      codeVerifier: pending.codeVerifier,
      loginUrl: pending.loginUrl,
    });
    const userInfo = await appContext.oauth.getUserInfo(tokens);
    const introspection = await appContext.oauth.introspectToken(
      tokens.access_token,
      tokens.instance_url,
    );
    const expiresAt = introspection?.expiresAt ?? undefined;

    const conn = await appContext.connections.saveFromOAuth({
      sessionId,
      tokens,
      userInfo,
      apiVersion: pending.apiVersion,
      expiresAt,
    });

    // If the browser followed the redirect directly, send them back to "/".
    const wantsHtml = (c.req.header("accept") ?? "").includes("text/html");
    if (wantsHtml) return c.redirect("/?connected=1", 302);

    return c.json({
      connected: true,
      organizationId: conn.organizationId,
      username: conn.username,
      instanceUrl: conn.instanceUrl,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[sf.oauth] callback failed:", msg);
    throw new APIError("OAuthExchangeFailed", "OAuth exchange failed", 500, { detail: msg });
  }
});

/**
 * POST /auth/sf/logout — revokes the Salesforce access token (best-effort) and
 * drops the stored connection. Refresh token is left to expire naturally.
 */
sfOauthRouter.post("/logout", async (c) => {
  const sessionId = c.get("sessionId");
  const conn = await appContext.connections.getConnection(sessionId);
  if (conn?.accessToken) {
    const revoked = await appContext.oauth.revokeToken(conn.accessToken, conn.instanceUrl);
    if (!revoked) console.warn("[sf.oauth] access token revoke failed; continuing with local logout");
  }
  await appContext.connections.delete(sessionId);
  return c.json({ ok: true });
});

/**
 * GET /auth/sf/introspect — returns normalized RFC 7662 introspection of the
 * current connection's access token. 404s if there is no stored connection.
 */
sfOauthRouter.get("/introspect", async (c) => {
  const conn = await appContext.connections.getConnection(c.get("sessionId"));
  if (!conn) throw new APIError("NotConnected", "No Salesforce connection for this session", 404);
  const result = await appContext.oauth.introspectToken(conn.accessToken, conn.instanceUrl);
  if (!result) {
    throw new APIError(
      "IntrospectionUnavailable",
      "Token introspection is unavailable (public client or SF error)",
      502,
    );
  }
  return c.json(result);
});

/** GET /auth/sf/status — lightweight probe used by the test page. */
sfOauthRouter.get("/status", async (c) => {
  const conn = await appContext.connections.getConnection(c.get("sessionId"));
  if (!conn) return c.json({ connected: false });
  return c.json({
    connected: true,
    organizationId: conn.organizationId,
    username: conn.username,
    instanceUrl: conn.instanceUrl,
  });
});
