import type { MiddlewareHandler } from "hono";
import { SalesforceClient } from "../client/SalesforceClient.ts";
import type { StoredSalesforceConnection } from "../store/types.ts";
import type { AppEnv } from "../types.ts";
import { APIError } from "../utils/errors.ts";
import { appContext } from "../context/app-context.ts";

/**
 * Loads the active SF connection for the current session and attaches a
 * SalesforceClient (with refresh callbacks bound to the TokenStore) to `c.var`.
 * Returns 401 if no connection exists.
 */
export const ensureSalesforceConnection: MiddlewareHandler<AppEnv> = async (c, next) => {
  const sessionId = c.get("sessionId");
  if (!sessionId) throw new APIError("NoSession", "No session", 401);

  const conn = await appContext.connections.getConnection(sessionId);
  if (!conn) throw new APIError("NotConnected", "Not connected to Salesforce", 401);

  const sfClient = new SalesforceClient(
    {
      instanceUrl: conn.instanceUrl,
      accessToken: conn.accessToken,
      refreshToken: conn.refreshToken ?? undefined,
      apiVersion: conn.apiVersion,
      onTokenRefresh: async (newAccessToken, newRefreshToken) => {
        await appContext.connections.updateTokens(sessionId, {
          accessToken: newAccessToken,
          refreshToken: newRefreshToken,
          expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
        });
      },
      onTokenRefreshFailure: async (errorMsg) => {
        // For this template: drop the connection so the user re-authenticates.
        // Swap for "mark as failed" if you want a recovery UX.
        console.error("[sf-connection] refresh failed:", errorMsg);
        await appContext.connections.delete(sessionId);
      },
    },
    appContext.oauth,
  );

  c.set("sfClient", sfClient);
  c.set("sfConnection", conn satisfies StoredSalesforceConnection);
  await next();
};
