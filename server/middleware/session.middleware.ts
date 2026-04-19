import type { MiddlewareHandler } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { AppEnv } from "../types.ts";
import { appContext } from "../context/app-context.ts";

const COOKIE_NAME = "sid";

function sign(value: string, secret: string): string {
  const mac = createHmac("sha256", secret).update(value).digest("base64url");
  return `${value}.${mac}`;
}

function verify(signed: string, secret: string): string | null {
  const idx = signed.lastIndexOf(".");
  if (idx < 0) return null;
  const value = signed.slice(0, idx);
  const mac = signed.slice(idx + 1);
  const expected = createHmac("sha256", secret).update(value).digest("base64url");
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return null;
  return timingSafeEqual(a, b) ? value : null;
}

/**
 * Issues an opaque session id in a signed, httpOnly cookie on first request.
 * The id is the only thing the TokenStore uses as a key in this template.
 */
export const sessionMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const secret = appContext.env.SESSION_SECRET;
  const raw = getCookie(c, COOKIE_NAME);
  let sid = raw ? verify(raw, secret) : null;
  if (!sid) {
    sid = randomUUID();
    setCookie(c, COOKIE_NAME, sign(sid, secret), {
      httpOnly: true,
      sameSite: "Lax",
      path: "/",
      secure: false, // flip to true behind HTTPS
      maxAge: 60 * 60 * 24 * 30,
    });
  }
  c.set("sessionId", sid);
  await next();
};
