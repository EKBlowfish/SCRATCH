/**
 * Delegated (signed-in-user) auth against the Microsoft identity platform,
 * using the OAuth 2.0 device code flow — the same flow CLI/desktop apps use
 * when they can't host a browser redirect. Tokens are cached on disk so the
 * MCP server can silently refresh instead of prompting on every launch.
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import {
  PublicClientApplication,
  type AccountInfo,
  type ICachePlugin,
  type TokenCacheContext,
} from "@azure/msal-node";
import { AUTHORITY, CLIENT_ID, GRAPH_SCOPES, TOKEN_CACHE_PATH } from "./constants.js";

function requireClientId(): string {
  if (!CLIENT_ID) {
    throw new Error(
      "OUTLOOK_MCP_CLIENT_ID is not set. Register an Azure AD app and set it as " +
        "described in README.md before using this server.",
    );
  }
  return CLIENT_ID;
}

const diskCachePlugin: ICachePlugin = {
  async beforeCacheAccess(context: TokenCacheContext) {
    try {
      const data = await readFile(TOKEN_CACHE_PATH, "utf-8");
      context.tokenCache.deserialize(data);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
      // No cache yet — first run, nothing to load.
    }
  },
  async afterCacheAccess(context: TokenCacheContext) {
    if (context.cacheHasChanged) {
      await mkdir(dirname(TOKEN_CACHE_PATH), { recursive: true });
      await writeFile(TOKEN_CACHE_PATH, context.tokenCache.serialize(), {
        mode: 0o600,
      });
    }
  },
};

let pca: PublicClientApplication | undefined;

export function getMsalApp(): PublicClientApplication {
  if (!pca) {
    pca = new PublicClientApplication({
      auth: { clientId: requireClientId(), authority: AUTHORITY },
      cache: { cachePlugin: diskCachePlugin },
    });
  }
  return pca;
}

async function getCachedAccount(): Promise<AccountInfo | undefined> {
  const accounts = await getMsalApp().getTokenCache().getAllAccounts();
  return accounts[0];
}

export class NotAuthenticatedError extends Error {
  constructor() {
    super(
      "Not signed in to Outlook/Hotmail yet. Run `npm run login` in the " +
        "outlook-mcp-server directory to complete the one-time device sign-in, " +
        "then retry.",
    );
    this.name = "NotAuthenticatedError";
  }
}

/**
 * Returns a valid Graph access token, silently refreshing via the cached
 * refresh token when the access token has expired. Never triggers an
 * interactive prompt — that only happens in scripts/login.ts.
 */
export async function getAccessToken(): Promise<string> {
  const account = await getCachedAccount();
  if (!account) {
    throw new NotAuthenticatedError();
  }

  const result = await getMsalApp().acquireTokenSilent({
    account,
    scopes: GRAPH_SCOPES,
  });

  if (!result?.accessToken) {
    throw new NotAuthenticatedError();
  }

  return result.accessToken;
}

export async function isAuthenticated(): Promise<boolean> {
  return (await getCachedAccount()) !== undefined;
}

export async function getSignedInUpn(): Promise<string | undefined> {
  const account = await getCachedAccount();
  return account?.username;
}
