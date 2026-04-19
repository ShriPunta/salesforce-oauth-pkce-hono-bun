import { Hono } from "hono";
import { serveStatic } from "hono/bun";

export const staticRouter = new Hono();

staticRouter.get("/", serveStatic({ path: "./public/index.html" }));
staticRouter.use("/*", serveStatic({ root: "./public" }));
