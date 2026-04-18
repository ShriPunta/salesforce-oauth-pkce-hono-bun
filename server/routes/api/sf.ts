import { Hono } from "hono";
import type { AppEnv } from "../../types.ts";
import { SalesforceError } from "../../client/SalesforceClient.ts";

/**
 * Sample protected routes. `c.var.sfClient` is populated by ensureSalesforceConnection.
 */
export const sfApiRouter = new Hono<AppEnv>();

/** GET /api/sf/limits — simple smoke test, returns SF org limits. */
sfApiRouter.get("/limits", async (c) => {
  try {
    const data = await c.var.sfClient.request<Record<string, unknown>>("/limits");
    return c.json(data);
  } catch (err) {
    if (err instanceof SalesforceError) {
      return c.json({ error: err.code, message: err.message }, (err.status ?? 500) as 400);
    }
    throw err;
  }
});

/** GET /api/sf/orgs — first Organization record (good test of SOQL via the client). */
sfApiRouter.get("/orgs", async (c) => {
  const data = await c.var.sfClient.query<{
    Id: string;
    Name: string;
    IsSandbox: boolean;
  }>("SELECT Id, Name, IsSandbox FROM Organization LIMIT 1");
  return c.json({
    org: data.records[0] ?? null,
    instanceUrl: c.var.sfClient.getInstanceUrl(),
    apiVersion: c.var.sfClient.getApiVersion(),
  });
});
