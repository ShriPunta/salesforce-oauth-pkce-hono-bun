import { Hono } from "hono";
import { randomUUID } from "node:crypto";
import { z } from "zod";

const AuthorizeQuery = z.object({
  apiVersion: z.string().optional(),
  loginUrl: z.string().url().optional(),
  prompt: z.string().optional(),
  mode: z.enum(["redirect", "json"]).optional(),
});

const CallbackQuery = z.union([
  z.object({
    code: z.string().min(1),
    state: z.string().min(1),
  }),
  z.object({
    error: z.string().min(1),
    error_description: z.string().optional(),
  }),
]);
import type { SalesforceOAuthService } from "../services/salesforce-oauth.service.ts";
import type { SalesforceConnectionService } from "../services/salesforce-connection.service.ts";
import type { TokenStore } from "../store/types.ts";
import type { AppEnv } from "../types.ts";

export function createOAuthRouter(deps: {
  oauth: SalesforceOAuthService;
  connections: SalesforceConnectionService;
  store: TokenStore;
  defaultApiVersion: string;
  defaultLoginUrl: string;
}) {
  const router = new Hono<AppEnv>();

  /**
   * GET /auth/sf/authorize
   * Creates a PKCE pair + state, stashes them against the session, and returns
   * the Salesforce authorization URL. The client can either follow it directly
   * or redirect the browser.
   */
  router.get("/authorize", async (c) => {
    const sessionId = c.get("sessionId");
    const parsed = AuthorizeQuery.safeParse(c.req.query());
    if (!parsed.success) {
      return c.json({ error: "Invalid query", issues: parsed.error.issues }, 400);
    }
    const apiVersion = parsed.data.apiVersion ?? deps.defaultApiVersion;
    const loginUrl = parsed.data.loginUrl ?? deps.defaultLoginUrl;
    const prompt = parsed.data.prompt;
    const mode = parsed.data.mode;

    const state = randomUUID();
    const { codeVerifier, codeChallenge } = deps.oauth.createPkcePair();

    await deps.store.putPendingState(sessionId, {
      state,
      codeVerifier,
      apiVersion,
      loginUrl,
      createdAt: Date.now(),
    });

    const authorizationUrl = deps.oauth.buildAuthorizationUrl({
      state,
      codeChallenge,
      loginUrl,
      prompt,
    });

    if (mode === "redirect") return c.redirect(authorizationUrl.toString(), 302);
    return c.json({ authorizationUrl: authorizationUrl.toString() });
  });

  /**
   * GET /auth/sf/callback
   * Exchanges the auth code for tokens, fetches userinfo, persists the connection.
   */
  router.get("/callback", async (c) => {
    const sessionId = c.get("sessionId");
    const parsed = CallbackQuery.safeParse(c.req.query());
    if (!parsed.success) {
      return c.json({ error: "Invalid callback query", issues: parsed.error.issues }, 400);
    }
    if ("error" in parsed.data) {
      return c.json({ error: parsed.data.error, description: parsed.data.error_description }, 400);
    }
    const { code, state } = parsed.data;

    const pending = await deps.store.takePendingState(sessionId, state);
    if (!pending) {
      return c.json({ error: "Invalid or expired OAuth state" }, 400);
    }

    try {
      const tokens = await deps.oauth.exchangeCodeForTokens({
        code,
        codeVerifier: pending.codeVerifier,
        loginUrl: pending.loginUrl,
      });
      const userInfo = await deps.oauth.getUserInfo(tokens);
      const expiresAt =
        (await deps.oauth.introspectToken(tokens.access_token, tokens.instance_url)) ?? undefined;

      const conn = await deps.connections.saveFromOAuth({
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
      return c.json({ error: "OAuth exchange failed", detail: msg }, 500);
    }
  });

  /** POST /auth/sf/logout — drops the stored connection (does not revoke in SF). */
  router.post("/logout", async (c) => {
    await deps.connections.delete(c.get("sessionId"));
    return c.json({ ok: true });
  });

  /** GET /auth/sf/status — lightweight probe used by the test page. */
  router.get("/status", async (c) => {
    const conn = await deps.connections.getConnection(c.get("sessionId"));
    if (!conn) return c.json({ connected: false });
    return c.json({
      connected: true,
      organizationId: conn.organizationId,
      username: conn.username,
      instanceUrl: conn.instanceUrl,
    });
  });

  return router;
}
