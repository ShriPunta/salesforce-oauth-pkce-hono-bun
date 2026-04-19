import type { ContentfulStatusCode } from "hono/utils/http-status";

export class APIError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: ContentfulStatusCode = 500,
    public details?: unknown,
  ) {
    super(message);
    this.name = "APIError";
  }
}
