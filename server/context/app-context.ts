import { SalesforceOAuthService } from "../services/salesforce-oauth.service.ts";
import { SalesforceConnectionService } from "../services/salesforce-connection.service.ts";
import { MemoryTokenStore } from "../store/memory-store.ts";
import type { TokenStore } from "../store/types.ts";
import { loadEnv, type Env } from "../config/env.ts";

/**
 * Process-wide singletons. Call `appContext.initialize()` once from main.ts
 * before any router handler runs. Pass a custom `store` to swap the default
 * in-memory TokenStore for a persistent backend (Redis, Postgres, etc.).
 */
export interface AppContext {
  env: Env;
  store: TokenStore;
  oauth: SalesforceOAuthService;
  connections: SalesforceConnectionService;
  initialize(opts?: { store?: TokenStore }): void;
}

export const appContext: AppContext = {
  env: undefined as unknown as Env,
  store: undefined as unknown as TokenStore,
  oauth: undefined as unknown as SalesforceOAuthService,
  connections: undefined as unknown as SalesforceConnectionService,

  initialize(opts = {}) {
    this.env = loadEnv();
    this.store = opts.store ?? new MemoryTokenStore();
    this.oauth = new SalesforceOAuthService({
      clientId: this.env.SF_CLIENT_ID,
      clientSecret: this.env.SF_CLIENT_SECRET,
      redirectUri: this.env.SF_REDIRECT_URI,
      loginUrl: this.env.SF_LOGIN_URL,
    });
    this.connections = new SalesforceConnectionService(this.store);
  },
};
