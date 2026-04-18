import type { SalesforceClient } from "./client/SalesforceClient.ts";
import type { StoredSalesforceConnection } from "./store/types.ts";

/**
 * Hono context variables. Use `Hono<AppEnv>()` to get typed `c.var.sfClient` etc.
 */
export type AppVariables = {
  sessionId: string;
  sfClient: SalesforceClient;
  sfConnection: StoredSalesforceConnection;
};

export type AppEnv = { Variables: AppVariables };
