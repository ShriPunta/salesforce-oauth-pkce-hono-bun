import { generateCodeChallenge, generateCodeVerifier } from "../utils/pkce.ts";

export interface SalesforceOAuthConfig {
  clientId: string;
  clientSecret?: string; // optional w/ PKCE public client
  redirectUri: string;
  loginUrl: string; // e.g. https://login.salesforce.com or https://test.salesforce.com
  scope?: string[];
}

export interface SalesforceOAuthToken {
  access_token: string;
  refresh_token?: string;
  token_type: string;
  signature?: string;
  instance_url: string;
  id: string;
  issued_at: string;
  scope?: string;
}

export interface SalesforceUserInfoResponse {
  user_id: string;
  organization_id: string;
  preferred_username: string;
  name?: string;
  email?: string;
  [k: string]: unknown;
}

export interface SalesforceIntrospection {
  active: boolean;
  expiresAt: Date | null;
  issuedAt: Date | null;
  scope?: string;
  username?: string;
  clientId?: string;
  tokenType?: string;
  sub?: string;
}

interface SalesforceIntrospectRaw {
  active?: boolean;
  exp?: number;
  iat?: number;
  scope?: string;
  username?: string;
  client_id?: string;
  token_type?: string;
  sub?: string;
}

const DEFAULT_SCOPE = ["api", "refresh_token", "web", "offline_access"];

/**
 * Standalone Salesforce OAuth (PKCE) helper. No base class, no DB coupling.
 */
export class SalesforceOAuthService {
  constructor(private readonly config: SalesforceOAuthConfig) {}

  /** Build /services/oauth2/authorize URL with PKCE params. */
  buildAuthorizationUrl(params: {
    state: string;
    codeChallenge: string;
    loginUrl?: string;
    prompt?: string | null;
  }): URL {
    const base = params.loginUrl ?? this.config.loginUrl;
    const url = new URL(`${base}/services/oauth2/authorize`);
    url.searchParams.set("client_id", this.config.clientId);
    url.searchParams.set("redirect_uri", this.config.redirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("state", params.state);
    url.searchParams.set("scope", (this.config.scope ?? DEFAULT_SCOPE).join(" "));
    url.searchParams.set("code_challenge", params.codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");
    if (params.prompt) url.searchParams.set("prompt", params.prompt);
    return url;
  }

  /** Convenience: generate verifier + challenge in one call. */
  createPkcePair(): { codeVerifier: string; codeChallenge: string } {
    const codeVerifier = generateCodeVerifier();
    const codeChallenge = generateCodeChallenge(codeVerifier);
    return { codeVerifier, codeChallenge };
  }

  /** Exchange the authorization code for an access + refresh token. */
  async exchangeCodeForTokens(args: {
    code: string;
    codeVerifier: string;
    loginUrl?: string;
  }): Promise<SalesforceOAuthToken> {
    const base = args.loginUrl ?? this.config.loginUrl;
    const body: Record<string, string> = {
      grant_type: "authorization_code",
      code: args.code,
      client_id: this.config.clientId,
      redirect_uri: this.config.redirectUri,
      code_verifier: args.codeVerifier,
    };
    if (this.config.clientSecret) body.client_secret = this.config.clientSecret;
    return await this.postToken(`${base}/services/oauth2/token`, body);
  }

  async refreshToken(refreshToken: string, instanceUrl?: string): Promise<SalesforceOAuthToken> {
    // SF accepts refresh against either the login URL or the instance URL; prefer instance.
    const base = instanceUrl ?? this.config.loginUrl;
    const body: Record<string, string> = {
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: this.config.clientId,
    };
    if (this.config.clientSecret) body.client_secret = this.config.clientSecret;
    return await this.postToken(`${base}/services/oauth2/token`, body);
  }

  async getUserInfo(token: SalesforceOAuthToken): Promise<SalesforceUserInfoResponse> {
    const res = await fetch(`${token.instance_url}/services/oauth2/userinfo`, {
      headers: { Authorization: `Bearer ${token.access_token}` },
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch SF userinfo: ${res.status} ${await res.text()}`);
    }
    return (await res.json()) as SalesforceUserInfoResponse;
  }

  /**
   * RFC 7662 token introspection. Returns a normalized view of the SF response,
   * or `null` if the app is a public client (no client_secret) or SF errored.
   */
  async introspectToken(
    accessToken: string,
    instanceUrl?: string,
  ): Promise<SalesforceIntrospection | null> {
    if (!this.config.clientSecret) return null; // requires confidential client
    try {
      const base = instanceUrl ?? this.config.loginUrl;
      const credentials = Buffer.from(
        `${this.config.clientId}:${this.config.clientSecret}`,
      ).toString("base64");
      const res = await fetch(`${base}/services/oauth2/introspect`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: `Basic ${credentials}`,
        },
        body: `token=${encodeURIComponent(accessToken)}&token_type_hint=access_token`,
      });
      if (!res.ok) return null;
      const data = (await res.json()) as SalesforceIntrospectRaw;
      return {
        active: data.active === true,
        expiresAt: data.exp ? new Date(data.exp * 1000) : null,
        issuedAt: data.iat ? new Date(data.iat * 1000) : null,
        scope: data.scope,
        username: data.username,
        clientId: data.client_id,
        tokenType: data.token_type,
        sub: data.sub,
      };
    } catch {
      return null;
    }
  }

  /**
   * Revoke an access or refresh token via /services/oauth2/revoke.
   * Per SF: revoking a refresh token also revokes associated access tokens.
   * Returns true on HTTP 200, false otherwise. Does not throw.
   */
  async revokeToken(token: string, instanceUrl?: string): Promise<boolean> {
    try {
      const base = instanceUrl ?? this.config.loginUrl;
      const res = await fetch(`${base}/services/oauth2/revoke`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `token=${encodeURIComponent(token)}`,
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  private async postToken(
    url: string,
    params: Record<string, string>,
  ): Promise<SalesforceOAuthToken> {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams(params),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Salesforce token endpoint error ${res.status}: ${text}`);
    }
    return JSON.parse(text) as SalesforceOAuthToken;
  }
}
