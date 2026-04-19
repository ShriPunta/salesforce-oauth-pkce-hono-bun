import type { ErrorHandler, NotFoundHandler } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { HTTPException } from "hono/http-exception";
import { SalesforceError } from "../client/SalesforceClient.ts";
import { APIError } from "../utils/errors.ts";

export type ErrorShape = {
  error: {
    code: string;
    message: string;
    status: number;
    details?: unknown;
  };
};

function shape(
  code: string,
  message: string,
  status: number,
  details?: unknown,
): ErrorShape {
  return { error: { code, message, status, ...(details ? { details } : {}) } };
}

export const errorHandler: ErrorHandler = (err, c) => {
  if (err instanceof APIError) {
    return c.json(shape(err.code, err.message, err.status, err.details), err.status);
  }
  if (err instanceof SalesforceError) {
    const status = (err.status ?? 500) as ContentfulStatusCode;
    return c.json(shape(err.code, err.message, status), status);
  }
  if (err instanceof HTTPException) {
    const status = err.status as ContentfulStatusCode;
    return c.json(shape("HTTPException", err.message, status), status);
  }
  console.error("[unhandled]", err);
  return c.json(
    shape("InternalServerError", err.message ?? "Unexpected error", 500),
    500,
  );
};

export const notFoundHandler: NotFoundHandler = (c) =>
  c.json(shape("NotFound", `Route not found: ${c.req.path}`, 404), 404);
