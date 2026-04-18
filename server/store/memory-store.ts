import type {
  PendingOAuthState,
  StoredSalesforceConnection,
  TokenStore,
} from "./types.ts";

/**
 * Process-memory TokenStore. Fine for local dev / single-process demos.
 * NOT safe across restarts or multiple instances — replace for production.
 */
export class MemoryTokenStore implements TokenStore {
  private pending = new Map<string, Map<string, PendingOAuthState>>();
  private connections = new Map<string, StoredSalesforceConnection>();

  async putPendingState(
    sessionId: string,
    state: PendingOAuthState,
  ): Promise<void> {
    let bucket = this.pending.get(sessionId);
    if (!bucket) {
      bucket = new Map();
      this.pending.set(sessionId, bucket);
    }
    bucket.set(state.state, state);
  }

  async takePendingState(
    sessionId: string,
    state: string,
  ): Promise<PendingOAuthState | null> {
    const bucket = this.pending.get(sessionId);
    if (!bucket) return null;
    const entry = bucket.get(state) ?? null;
    if (entry) bucket.delete(state);
    return entry;
  }

  async saveConnection(
    sessionId: string,
    conn: StoredSalesforceConnection,
  ): Promise<void> {
    this.connections.set(sessionId, conn);
  }

  async getConnection(
    sessionId: string,
  ): Promise<StoredSalesforceConnection | null> {
    return this.connections.get(sessionId) ?? null;
  }

  async updateTokens(
    sessionId: string,
    update: { accessToken: string; refreshToken?: string; expiresAt?: string },
  ): Promise<void> {
    const existing = this.connections.get(sessionId);
    if (!existing) return;
    this.connections.set(sessionId, {
      ...existing,
      accessToken: update.accessToken,
      refreshToken: update.refreshToken ?? existing.refreshToken,
      expiresAt: update.expiresAt ?? existing.expiresAt,
    });
  }

  async deleteConnection(sessionId: string): Promise<void> {
    this.connections.delete(sessionId);
  }
}
