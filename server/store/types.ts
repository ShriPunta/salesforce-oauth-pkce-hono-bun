/**
 * Persisted Salesforce token + connection data.
 * Persist whatever your app needs to keep a logged-in SF session usable across requests.
 */
export interface StoredSalesforceConnection {
  id: string; // your own connection id (uuid)
  accessToken: string;
  refreshToken?: string | null;
  instanceUrl: string;
  apiVersion: string;
  issuedAt?: string;
  expiresAt?: string; // ISO string, if known
  userId?: string; // SF user id
  organizationId?: string;
  username?: string;
}

/**
 * Transient state created at /authorize and consumed at /callback.
 * Bound to the user's browser via a signed session cookie (see SessionStore).
 */
export interface PendingOAuthState {
  state: string;
  codeVerifier: string;
  apiVersion: string;
  loginUrl: string; // base URL used to start the flow (login vs test)
  createdAt: number;
}

/**
 * Pluggable persistence interface. Swap the in-memory default for Redis,
 * Postgres, Supabase, etc. by implementing this and passing it to createApp().
 */
export interface TokenStore {
  // Pending OAuth flows (keyed by sessionId, then by `state` value).
  putPendingState(sessionId: string, state: PendingOAuthState): Promise<void>;
  takePendingState(
    sessionId: string,
    state: string,
  ): Promise<PendingOAuthState | null>;

  // Active connections (keyed by sessionId for this single-user template;
  // a real impl would key by userId / connectionId).
  saveConnection(
    sessionId: string,
    conn: StoredSalesforceConnection,
  ): Promise<void>;
  getConnection(sessionId: string): Promise<StoredSalesforceConnection | null>;
  updateTokens(
    sessionId: string,
    update: { accessToken: string; refreshToken?: string; expiresAt?: string },
  ): Promise<void>;
  deleteConnection(sessionId: string): Promise<void>;
}
