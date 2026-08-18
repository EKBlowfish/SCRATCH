/**
 * Microsoft identity platform (Entra ID) OAuth calls and an authenticated
 * Microsoft Graph client, both built on plain `fetch` — no Node-only SDK
 * (msal-node doesn't target the Workers runtime), so this file owns the
 * token exchange, refresh, and error handling directly.
 */
import type { OutlookMCP } from "./index.js";

export const GRAPH_BASE_URL = "https://graph.microsoft.com/v1.0";

export const GRAPH_SCOPES = [
  "offline_access",
  "User.Read",
  "Mail.ReadWrite",
  "Mail.Send",
  "MailboxSettings.Read",
];

export const CHARACTER_LIMIT = 25000;

export const DEFAULT_MESSAGE_FIELDS = [
  "id",
  "subject",
  "from",
  "toRecipients",
  "receivedDateTime",
  "sentDateTime",
  "bodyPreview",
  "isRead",
  "hasAttachments",
  "importance",
  "conversationId",
  "parentFolderId",
];

function authorityUrl(tenant: string): string {
  return `https://login.microsoftonline.com/${tenant}`;
}

export function tokenEndpoint(tenant: string): string {
  return `${authorityUrl(tenant)}/oauth2/v2.0/token`;
}

export function authorizeEndpoint(tenant: string): string {
  return `${authorityUrl(tenant)}/oauth2/v2.0/authorize`;
}

interface MsTokenResponse {
  token_type: string;
  scope: string;
  expires_in: number;
  access_token: string;
  refresh_token?: string;
  error?: string;
  error_description?: string;
}

async function callTokenEndpoint(
  tenant: string,
  params: Record<string, string>,
): Promise<MsTokenResponse> {
  const response = await fetch(tokenEndpoint(tenant), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });

  const data = (await response.json()) as MsTokenResponse;
  if (!response.ok || !data.access_token) {
    throw new Error(
      `Microsoft token request failed: ${data.error ?? response.status} ${data.error_description ?? ""}`.trim(),
    );
  }
  return data;
}

/** Exchanges the authorization code from the /callback redirect for tokens. */
export async function exchangeCodeForTokens(options: {
  tenant: string;
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
}): Promise<MsTokenResponse> {
  return callTokenEndpoint(options.tenant, {
    client_id: options.clientId,
    client_secret: options.clientSecret,
    grant_type: "authorization_code",
    code: options.code,
    redirect_uri: options.redirectUri,
    scope: GRAPH_SCOPES.join(" "),
  });
}

async function refreshAccessToken(options: {
  tenant: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}): Promise<MsTokenResponse> {
  return callTokenEndpoint(options.tenant, {
    client_id: options.clientId,
    client_secret: options.clientSecret,
    grant_type: "refresh_token",
    refresh_token: options.refreshToken,
    scope: GRAPH_SCOPES.join(" "),
  });
}

interface CachedAccessToken {
  accessToken: string;
  expiresAt: number;
}

const ACCESS_TOKEN_KEY = "ms_access_token";
const REFRESH_TOKEN_KEY = "ms_refresh_token";
const EXPIRY_BUFFER_MS = 60_000;

export class NotAuthenticatedError extends Error {
  constructor() {
    super(
      "Outlook sign-in has expired or was revoked. Reconnect this connector from claude.ai's " +
        "Connectors settings to sign in again.",
    );
    this.name = "NotAuthenticatedError";
  }
}

/**
 * Returns a valid Graph access token for this Durable Object's signed-in
 * user, refreshing via Microsoft's token endpoint when the cached one has
 * expired. The refresh token itself is cached in the Durable Object's own
 * storage (seeded from `agent.graphProps.refreshToken` on first use) so that
 * Microsoft's refresh-token rotation is tracked correctly across calls,
 * independent of the immutable props captured at login time.
 */
export async function getGraphAccessToken(agent: OutlookMCP): Promise<string> {
  const cached = await agent.storage.get<CachedAccessToken>(ACCESS_TOKEN_KEY);
  if (cached && cached.expiresAt > Date.now() + EXPIRY_BUFFER_MS) {
    return cached.accessToken;
  }

  const refreshToken =
    (await agent.storage.get<string>(REFRESH_TOKEN_KEY)) ?? agent.graphProps.refreshToken;
  if (!refreshToken) {
    throw new NotAuthenticatedError();
  }

  let tokens: MsTokenResponse;
  try {
    tokens = await refreshAccessToken({
      tenant: agent.graphEnv.MS_TENANT,
      clientId: agent.graphEnv.MS_CLIENT_ID,
      clientSecret: agent.graphEnv.MS_CLIENT_SECRET,
      refreshToken,
    });
  } catch (error) {
    throw new NotAuthenticatedError();
  }

  await agent.storage.put<CachedAccessToken>(ACCESS_TOKEN_KEY, {
    accessToken: tokens.access_token,
    expiresAt: Date.now() + tokens.expires_in * 1000,
  });
  if (tokens.refresh_token) {
    await agent.storage.put(REFRESH_TOKEN_KEY, tokens.refresh_token);
  }

  return tokens.access_token;
}

export interface GraphErrorBody {
  error?: { code?: string; message?: string };
}

/** Thin, authenticated wrapper around the Microsoft Graph REST API. */
export async function graphRequest<T>(
  agent: OutlookMCP,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  options: { params?: Record<string, unknown>; data?: unknown; headers?: Record<string, string> } = {},
): Promise<T> {
  const accessToken = await getGraphAccessToken(agent);

  const url = new URL(path.startsWith("http") ? path : `${GRAPH_BASE_URL}${path}`);
  for (const [key, value] of Object.entries(options.params ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }

  const response = await fetch(url.toString(), {
    method,
    body: options.data !== undefined ? JSON.stringify(options.data) : undefined,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...options.headers,
    },
  });

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  const body = text ? (JSON.parse(text) as unknown) : undefined;

  if (!response.ok) {
    throw Object.assign(new Error("Graph request failed"), {
      isGraphError: true,
      status: response.status,
      body,
      headers: response.headers,
    });
  }

  return body as T;
}

interface GraphErrorLike {
  isGraphError: true;
  status: number;
  body?: GraphErrorBody;
  headers?: Headers;
}

function isGraphError(error: unknown): error is GraphErrorLike {
  return typeof error === "object" && error !== null && (error as { isGraphError?: unknown }).isGraphError === true;
}

/** Formats an unknown error thrown from a tool handler into actionable text for the model. */
export function describeError(error: unknown): string {
  if (error instanceof NotAuthenticatedError) {
    return `Error: ${error.message}`;
  }

  if (isGraphError(error)) {
    const graphMessage = error.body?.error?.message;
    const graphCode = error.body?.error?.code;

    switch (error.status) {
      case 400:
        return `Error: Bad request${graphMessage ? ` — ${graphMessage}` : ""}. Check the parameters (e.g. OData $filter/$search syntax or folder id) and try again.`;
      case 401:
        return "Error: Authentication expired or invalid. Reconnect this connector from claude.ai's Connectors settings to sign in again.";
      case 403:
        return `Error: Permission denied by Microsoft Graph${graphMessage ? ` — ${graphMessage}` : ""}.`;
      case 404:
        return "Error: Not found. The message, folder, or attachment id may be wrong or was deleted/moved.";
      case 429: {
        const retryAfter = error.headers?.get("retry-after");
        return `Error: Rate limited by Microsoft Graph.${retryAfter ? ` Retry after ${retryAfter}s.` : " Please wait before retrying."}`;
      }
      case 503:
      case 504:
        return "Error: Microsoft Graph is temporarily unavailable. Retry in a few seconds.";
      default:
        return `Error: Microsoft Graph request failed with status ${error.status}${graphCode ? ` (${graphCode})` : ""}${graphMessage ? ` — ${graphMessage}` : ""}.`;
    }
  }

  return `Error: Unexpected error — ${error instanceof Error ? error.message : String(error)}`;
}
