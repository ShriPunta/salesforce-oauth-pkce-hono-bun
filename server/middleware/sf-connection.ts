import type { MiddlewareHandler } from "hono";
import { SalesforceClient } from "../client/SalesforceClient.ts";
import type { SalesforceOAuthService } from "../services/salesforce-oauth.service.ts";
import type { SalesforceConnectionService } from "../services/salesforce-connection.service.ts";
import type { StoredSalesforceConnection } from "../store/types.ts";
import type { AppEnv } from "../types.ts";

/**
 * Loads the active SF connection for the current session and attaches a
 * SalesforceClient (with refresh callbacks bound to the TokenStore) to `c.var`.
 * Returns 401 if no connection exists.
 */
export function ensureSalesforceConnection(deps: {
  oauth: SalesforceOAuthService;
  connections: SalesforceConnectionService;
}): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const sessionId = c.get("sessionId");
    if (!sessionId) return c.json({ error: "No session" }, 401);

    const conn = await deps.connections.getConnection(sessionId);
    if (!conn) return c.json({ error: "Not connected to Salesforce" }, 401);

    const sfClient = new SalesforceClient(
      {
        instanceUrl: conn.instanceUrl,
        accessToken: conn.accessToken,
        refreshToken: conn.refreshToken ?? undefined,
        apiVersion: conn.apiVersion,
        onTokenRefresh: async (newAccessToken, newRefreshToken) => {
          await deps.connections.updateTokens(sessionId, {
            accessToken: newAccessToken,
            refreshToken: newRefreshToken,
            expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
          });
        },
        onTokenRefreshFailure: async (errorMsg) => {
          // For this template: drop the connection so the user re-authenticates.
          // Swap for "mark as failed" if you want a recovery UX.
          console.error("[sf-connection] refresh failed:", errorMsg);
          await deps.connections.delete(sessionId);
        },
      },
      deps.oauth,
    );

    c.set("sfClient", sfClient);
    c.set("sfConnection", conn satisfies StoredSalesforceConnection);
    await next();
  };
}
