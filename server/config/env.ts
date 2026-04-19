import { z } from "zod";

const EnvSchema = z.object({
  SF_CLIENT_ID: z.string().min(1),
  SF_REDIRECT_URI: z.string().url(),
  SESSION_SECRET: z.string().min(16, "SESSION_SECRET must be at least 16 chars"),
  SF_CLIENT_SECRET: z.string().optional(),
  SF_LOGIN_URL: z.string().url().default("https://login.salesforce.com"),
  SF_API_VERSION: z.string().default("60.0"),
  PORT: z.coerce.number().int().positive().default(3000),
  // Comma-separated list of allowed origins. Use "*" to allow any (disables credentials).
  CORS_ORIGINS: z
    .string()
    .default("http://localhost:3000")
    .transform((s) => s.split(",").map((o) => o.trim()).filter(Boolean)),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment:\n${issues}`);
  }
  return parsed.data;
}
