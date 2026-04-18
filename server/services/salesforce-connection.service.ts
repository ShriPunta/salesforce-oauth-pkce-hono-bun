import type { TokenStore, StoredSalesforceConnection } from "../store/types.ts";
import type {
  SalesforceOAuthToken,
  SalesforceUserInfoResponse,
} from "./salesforce-oauth.service.ts";

export const DEFAULT_TOKEN_TTL_MS = 2 * 60 * 60 * 1000; // 2h fallback

/**
 * Thin wrapper around the TokenStore. Maps OAuth payloads → persisted shape and
 * exposes the operations the routes/middleware need. Replace TokenStore for prod.
 */
export class SalesforceConnectionService {
  constructor(private readonly store: TokenStore) {}

  async saveFromOAuth(args: {
    sessionId: string;
    tokens: SalesforceOAuthToken;
    userInfo: SalesforceUserInfoResponse;
    apiVersion: string;
    expiresAt?: Date;
  }): Promise<StoredSalesforceConnection> {
    const issuedAtMs = Number.parseInt(args.tokens.issued_at, 10);
    const expiresAt =
      args.expiresAt ??
      new Date(
        (Number.isFinite(issuedAtMs) ? issuedAtMs : Date.now()) +
          DEFAULT_TOKEN_TTL_MS,
      );

    const conn: StoredSalesforceConnection = {
      id: crypto.randomUUID(),
      accessToken: args.tokens.access_token,
      refreshToken: args.tokens.refresh_token ?? null,
      instanceUrl: args.tokens.instance_url,
      apiVersion: args.apiVersion,
      issuedAt: args.tokens.issued_at,
      expiresAt: expiresAt.toISOString(),
      userId: args.userInfo.user_id,
      organizationId: args.userInfo.organization_id,
      username: args.userInfo.preferred_username,
    };
    await this.store.saveConnection(args.sessionId, conn);
    return conn;
  }

  getConnection(sessionId: string) {
    return this.store.getConnection(sessionId);
  }

  updateTokens(
    sessionId: string,
    update: { accessToken: string; refreshToken?: string; expiresAt?: string },
  ) {
    return this.store.updateTokens(sessionId, update);
  }

  delete(sessionId: string) {
    return this.store.deleteConnection(sessionId);
  }

  /** Optional org-info fetch used during initial connect (best-effort). */
  async fetchOrganizationDetails(
    apiVersion: string,
    accessToken: string,
    instanceUrl: string,
  ): Promise<{ orgName: string; isSandbox: boolean } | null> {
    try {
      const res = await fetch(
        `${instanceUrl}/services/data/v${apiVersion}/query?q=${encodeURIComponent(
          "SELECT Name, IsSandbox FROM Organization LIMIT 1",
        )}`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      if (!res.ok) return null;
      const data = (await res.json()) as {
        records?: Array<{ Name: string; IsSandbox: boolean }>;
      };
      const rec = data.records?.[0];
      return rec ? { orgName: rec.Name, isSandbox: rec.IsSandbox === true } : null;
    } catch {
      return null;
    }
  }
}
