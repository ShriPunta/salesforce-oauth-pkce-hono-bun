import type { SalesforceOAuthService } from "../services/salesforce-oauth.service.ts";

export class SalesforceError extends Error {
  constructor(
    public code: string,
    message: string,
    public status?: number,
  ) {
    super(message);
    this.name = "SalesforceError";
  }
}

export class NotModifiedError extends Error {
  constructor() {
    super("304 Not Modified");
    this.name = "NotModifiedError";
  }
}

const MAX_RECORDS_QUERYABLE_VIA_QUERYAPI = 100_000;

export type QueryOptions = { useStreaming?: boolean };

export interface SFRestQueryResponse<T = any> {
  totalSize: number;
  done: boolean;
  nextRecordsUrl?: string;
  records: T[];
}

export type SalesforceConfig = {
  instanceUrl: string;
  accessToken: string;
  refreshToken?: string;
  apiVersion: string;
  /** Called after a successful refresh — persist the new tokens here. */
  onTokenRefresh?: (
    newAccessToken: string,
    newRefreshToken?: string,
  ) => Promise<void>;
  /** Called when refresh definitively fails (so the caller can mark the conn dead). */
  onTokenRefreshFailure?: (errorMsg: string) => Promise<void>;
};

interface SalesforceApiOperations {
  query<T = any>(soql: string, options?: QueryOptions): Promise<SFRestQueryResponse<T>>;
  queryMore<T = any>(nextRecordsUrl: string): Promise<SFRestQueryResponse<T>>;
  queryAllPages<T>(soql: string): Promise<SFRestQueryResponse<T>>;
  create(objectName: string, data: Record<string, any>): Promise<any>;
  update(objectName: string, id: string, data: Record<string, any>): Promise<void>;
  delete(objectName: string, id: string): Promise<void>;
}

/**
 * Salesforce REST client with single-shot auto-refresh on 401 / Bad_OAuth_Token 403.
 * Ported from SFDevToolsMonoRepo — Supabase / DB-lock semaphore stripped out.
 */
export class SalesforceClient {
  private config: SalesforceConfig;
  private baseUrl: string;
  private oauthService: SalesforceOAuthService;
  private refreshInFlight: Promise<string | null> | null = null;

  public readonly tooling: SalesforceApiOperations;
  public readonly api: SalesforceApiOperations;

  constructor(config: SalesforceConfig, oauthService: SalesforceOAuthService) {
    this.config = config;
    this.baseUrl = `${this.config.instanceUrl}/services/data/v${this.config.apiVersion}`;
    this.oauthService = oauthService;
    this.tooling = new ApiOperationsImpl(this, true);
    this.api = new ApiOperationsImpl(this, false);
  }

  getBaseUrl() {
    return this.baseUrl;
  }
  getApiVersion() {
    return this.config.apiVersion;
  }
  getAccessToken() {
    return this.config.accessToken;
  }
  getInstanceUrl() {
    return this.config.instanceUrl;
  }

  // Pass-through delegates for backwards compatibility.
  query<T = any>(soql: string, options?: QueryOptions) {
    return this.api.query<T>(soql, options);
  }
  queryMore<T = any>(nextRecordsUrl: string) {
    return this.api.queryMore<T>(nextRecordsUrl);
  }
  queryAllPages<T>(soql: string) {
    return this.api.queryAllPages<T>(soql);
  }
  create(objectName: string, data: Record<string, any>) {
    return this.api.create(objectName, data);
  }
  update(objectName: string, id: string, data: Record<string, any>) {
    return this.api.update(objectName, id, data);
  }
  delete(objectName: string, id: string) {
    return this.api.delete(objectName, id);
  }

  /** Internal request method. Exposed for ApiOperationsImpl. */
  async request<T>(path: string, options: RequestInit = {}, useDirect = false): Promise<T> {
    const url = useDirect
      ? `${this.config.instanceUrl}${path}`
      : path.startsWith("http")
        ? path
        : `${this.baseUrl}${path}`;

    const headers = new Headers({
      Authorization: `Bearer ${this.config.accessToken}`,
      "Content-Type": "application/json",
    });
    if (options.headers) {
      new Headers(options.headers).forEach((v, k) => headers.set(k, v));
    }

    const response = await fetch(url, { ...options, headers });
    const responseText = await response.text();

    if (
      response.status === 401 ||
      (response.status === 403 && responseText.includes("Bad_OAuth_Token"))
    ) {
      const newToken = await this.refreshToken();
      if (newToken) {
        this.config.accessToken = newToken;
        // single retry; do NOT recurse on a second 401
        const retryHeaders = new Headers(headers);
        retryHeaders.set("Authorization", `Bearer ${newToken}`);
        const retry = await fetch(url, { ...options, headers: retryHeaders });
        const retryText = await retry.text();
        if (retry.status === 304) throw new NotModifiedError();
        if (!retry.ok) {
          let parsed: any;
          try {
            parsed = retryText ? JSON.parse(retryText) : null;
          } catch {
            parsed = null;
          }
          throw new SalesforceError(
            parsed?.[0]?.errorCode || "API_ERROR",
            parsed?.[0]?.message || `Salesforce error ${retry.status}`,
            retry.status,
          );
        }
        return retryText ? (JSON.parse(retryText) as T) : ({} as T);
      }
      throw new SalesforceError("INVALID_SESSION_ID", "Session expired or invalid", 401);
    }

    if (response.status === 304) throw new NotModifiedError();
    if (!responseText) return {} as T;

    const respJson = JSON.parse(responseText);
    if (!response.ok) {
      throw new SalesforceError(
        respJson?.[0]?.errorCode || "API_ERROR",
        respJson?.[0]?.message || "Unknown Salesforce API error",
        response.status,
      );
    }
    return respJson as T;
  }

  async requestText(path: string, options: RequestInit = {}): Promise<string> {
    const url = `${this.baseUrl}${path}`;
    const headers = new Headers({ Authorization: `Bearer ${this.config.accessToken}` });
    if (options.headers) {
      new Headers(options.headers).forEach((v, k) => headers.set(k, v));
    }
    const response = await fetch(url, { ...options, headers });
    const responseText = await response.text();

    if (
      response.status === 401 ||
      (response.status === 403 && responseText.includes("Bad_OAuth_Token"))
    ) {
      const newToken = await this.refreshToken();
      if (newToken) {
        this.config.accessToken = newToken;
        const retryHeaders = new Headers(headers);
        retryHeaders.set("Authorization", `Bearer ${newToken}`);
        const retry = await fetch(url, { ...options, headers: retryHeaders });
        const retryText = await retry.text();
        if (!retry.ok) {
          throw new SalesforceError(
            "API_ERROR",
            `Failed to fetch text response: ${retry.status}`,
            retry.status,
          );
        }
        return retryText;
      }
      throw new SalesforceError("INVALID_SESSION_ID", "Session expired or invalid", 401);
    }

    if (!response.ok) {
      throw new SalesforceError(
        "API_ERROR",
        `Failed to fetch text response: ${response.status}`,
        response.status,
      );
    }
    return responseText;
  }

  /**
   * Refresh the access token. Coalesces concurrent refreshes via an in-process
   * promise (good enough for single-process; for multi-instance, your TokenStore
   * impl should add a lock).
   */
  private refreshToken(): Promise<string | null> {
    if (this.refreshInFlight) return this.refreshInFlight;
    this.refreshInFlight = (async () => {
      try {
        if (!this.config.refreshToken) {
          throw new SalesforceError(
            "INVALID_REFRESH_TOKEN",
            "No refresh token available — user must re-authenticate",
          );
        }
        const tokens = await this.oauthService.refreshToken(
          this.config.refreshToken,
          this.config.instanceUrl,
        );
        if (tokens.refresh_token) this.config.refreshToken = tokens.refresh_token;
        if (this.config.onTokenRefresh) {
          await this.config.onTokenRefresh(tokens.access_token, tokens.refresh_token);
        }
        return tokens.access_token;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        try {
          await this.config.onTokenRefreshFailure?.(msg);
        } catch {
          // swallow — already in error path
        }
        throw new SalesforceError("REFRESH_TOKEN_ERROR", `Failed to refresh access token: ${msg}`);
      } finally {
        this.refreshInFlight = null;
      }
    })();
    return this.refreshInFlight;
  }
}

class ApiOperationsImpl implements SalesforceApiOperations {
  private readonly apiPathPrefix: string;
  constructor(
    private client: SalesforceClient,
    private isToolingApi: boolean,
  ) {
    this.apiPathPrefix = this.isToolingApi ? "/tooling" : "";
  }

  async query<T = any>(
    soql: string,
    _options: QueryOptions = {},
  ): Promise<SFRestQueryResponse<T>> {
    const result = await this.client.request<SFRestQueryResponse<T>>(
      `${this.apiPathPrefix}/query?q=${encodeURIComponent(soql.trim())}`,
    );
    if (result.totalSize > MAX_RECORDS_QUERYABLE_VIA_QUERYAPI) {
      throw new SalesforceError(
        "QUERY_TOO_LARGE",
        `Query would return ~${result.totalSize} records, exceeding ${MAX_RECORDS_QUERYABLE_VIA_QUERYAPI}`,
        400,
      );
    }
    return result;
  }

  async queryMore<T = any>(nextRecordsUrl: string): Promise<SFRestQueryResponse<T>> {
    return await this.client.request<SFRestQueryResponse<T>>(nextRecordsUrl);
  }

  async queryAllPages<T>(soql: string): Promise<SFRestQueryResponse<T>> {
    const initial = await this.client.request<SFRestQueryResponse<T>>(
      `${this.apiPathPrefix}/query?q=${encodeURIComponent(soql.trim())}`,
    );
    if (initial.done) return initial;
    const all = [...initial.records];
    let cur = initial;
    while (!cur.done && cur.nextRecordsUrl) {
      cur = await this.client.request<SFRestQueryResponse<T>>(cur.nextRecordsUrl);
      all.push(...cur.records);
    }
    cur.records = all;
    return cur;
  }

  async create(objectName: string, data: Record<string, any>): Promise<any> {
    return await this.client.request(`${this.apiPathPrefix}/sobjects/${objectName}`, {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async update(objectName: string, id: string, data: Record<string, any>): Promise<void> {
    return await this.client.request(`${this.apiPathPrefix}/sobjects/${objectName}/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    });
  }

  async delete(objectName: string, id: string): Promise<void> {
    return await this.client.request(`${this.apiPathPrefix}/sobjects/${objectName}/${id}`, {
      method: "DELETE",
    });
  }
}
