import { Hono } from "hono";
import type { AppEnv } from "../types.ts";
import { ensureSalesforceConnection } from "../middleware/sf-connection.middleware.ts";
import { sessionMiddleware } from "../middleware/session.middleware.ts";

export const sfApiProtectedRouter = new Hono<AppEnv>();

sfApiProtectedRouter.use("*", sessionMiddleware, ensureSalesforceConnection);

sfApiProtectedRouter.get("/limits", async (c) => {
  const data = await c.var.sfClient.request<Record<string, unknown>>("/limits");
  return c.json(data);
});

sfApiProtectedRouter.get("/orgs", async (c) => {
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
