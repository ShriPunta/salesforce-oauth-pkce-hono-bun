import { randomBytes, createHash } from "node:crypto";

/**
 * Generate a PKCE code verifier (RFC 7636).
 * Restricted to alphanumeric for maximum compatibility with Salesforce.
 */
export function generateCodeVerifier(length: number = 64): string {
  const possible =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += possible.charAt(bytes[i]! % possible.length);
  }
  return out;
}

/** SHA-256 + base64url, per RFC 7636 §4.2. */
export function generateCodeChallenge(verifier: string): string {
  return createHash("sha256")
    .update(verifier)
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
