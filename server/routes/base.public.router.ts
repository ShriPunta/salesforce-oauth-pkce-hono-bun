import { Hono } from "hono";

export const basePublicRouter = new Hono();

basePublicRouter.get("/health", (c) =>
  c.json({
    status: "ok",
    timestamp: new Date().toISOString(),
  }),
);
