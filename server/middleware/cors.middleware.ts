import { cors } from "hono/cors";
import type { MiddlewareHandler } from "hono";
import { appContext } from "../context/app-context.ts";

export const corsMiddleware: MiddlewareHandler = async (c, next) => {
  const allowedOrigins = appContext.env.CORS_ORIGINS;
  const allowAny = allowedOrigins.includes("*");
  return cors({
    origin: (origin) => {
      if (allowAny) return origin ?? "*";
      if (!origin) return null;
      return allowedOrigins.includes(origin) ? origin : null;
    },
    credentials: !allowAny,
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization"],
  })(c, next);
};
