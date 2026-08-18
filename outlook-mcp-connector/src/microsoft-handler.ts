/**
 * Handles the parts of the OAuth dance that talk to a human and to
 * Microsoft: showing the one-time "approve this MCP client" consent screen,
 * redirecting to Microsoft's login, and completing the exchange on
 * /callback. `workers-oauth-provider` handles the Claude-facing side
 * (client registration, issuing our own tokens) and calls into this Hono
 * app for anything under /authorize and /callback.
 */
import { Hono } from "hono";
import type { AuthRequest, OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { exchangeCodeForTokens, authorizeEndpoint, GRAPH_BASE_URL, GRAPH_SCOPES } from "./ms-graph.js";
import type { Props } from "./types.js";
import {
  addApprovedClient,
  bindStateToSession,
  createOAuthState,
  generateCSRFProtection,
  isClientApproved,
  OAuthError,
  renderApprovalDialog,
  validateCSRFToken,
  validateOAuthState,
} from "./workers-oauth-utils.js";

const app = new Hono<{ Bindings: Env & { OAUTH_PROVIDER: OAuthHelpers } }>();

function redirectToMicrosoft(request: Request, env: Env, stateToken: string, headers: Record<string, string> = {}) {
  const upstream = new URL(authorizeEndpoint(env.MS_TENANT));
  upstream.searchParams.set("client_id", env.MS_CLIENT_ID);
  upstream.searchParams.set("redirect_uri", new URL("/callback", request.url).href);
  upstream.searchParams.set("scope", GRAPH_SCOPES.join(" "));
  upstream.searchParams.set("state", stateToken);
  upstream.searchParams.set("response_type", "code");
  upstream.searchParams.set("response_mode", "query");
  // Always show the Microsoft account picker so a shared/dev browser can't
  // silently complete auth as the wrong signed-in account.
  upstream.searchParams.set("prompt", "select_account");

  return new Response(null, { status: 302, headers: { ...headers, location: upstream.href } });
}

app.get("/authorize", async (c) => {
  const oauthReqInfo = await c.env.OAUTH_PROVIDER.parseAuthRequest(c.req.raw);
  const { clientId } = oauthReqInfo;
  if (!clientId) {
    return c.text("Invalid request", 400);
  }

  if (await isClientApproved(c.req.raw, clientId, c.env.COOKIE_ENCRYPTION_KEY)) {
    const { stateToken } = await createOAuthState(oauthReqInfo, c.env.OAUTH_KV);
    const { setCookie: sessionBindingCookie } = await bindStateToSession(stateToken);
    return redirectToMicrosoft(c.req.raw, c.env, stateToken, { "Set-Cookie": sessionBindingCookie });
  }

  const { token: csrfToken, setCookie } = generateCSRFProtection();

  return renderApprovalDialog(c.req.raw, {
    client: await c.env.OAUTH_PROVIDER.lookupClient(clientId),
    csrfToken,
    server: {
      name: "Outlook MCP Connector",
      description:
        "Gives this MCP client access to an Outlook/Hotmail mailbox (read, search, send, organize) via your Microsoft account.",
    },
    setCookie,
    state: { oauthReqInfo },
  });
});

app.post("/authorize", async (c) => {
  try {
    const formData = await c.req.raw.formData();
    validateCSRFToken(formData, c.req.raw);

    const encodedState = formData.get("state");
    if (!encodedState || typeof encodedState !== "string") {
      return c.text("Missing state in form data", 400);
    }

    let state: { oauthReqInfo?: AuthRequest };
    try {
      state = JSON.parse(atob(encodedState));
    } catch {
      return c.text("Invalid state data", 400);
    }

    if (!state.oauthReqInfo || !state.oauthReqInfo.clientId) {
      return c.text("Invalid request", 400);
    }

    const approvedClientCookie = await addApprovedClient(
      c.req.raw,
      state.oauthReqInfo.clientId,
      c.env.COOKIE_ENCRYPTION_KEY,
    );

    const { stateToken } = await createOAuthState(state.oauthReqInfo, c.env.OAUTH_KV);
    const { setCookie: sessionBindingCookie } = await bindStateToSession(stateToken);

    const headers = new Headers();
    headers.append("Set-Cookie", approvedClientCookie);
    headers.append("Set-Cookie", sessionBindingCookie);

    return redirectToMicrosoft(c.req.raw, c.env, stateToken, Object.fromEntries(headers));
  } catch (error) {
    console.error("POST /authorize error:", error);
    if (error instanceof OAuthError) {
      return error.toResponse();
    }
    return c.text(`Internal server error: ${error instanceof Error ? error.message : String(error)}`, 500);
  }
});

interface GraphProfile {
  id: string;
  mail?: string;
  userPrincipalName?: string;
  displayName?: string;
}

app.get("/callback", async (c) => {
  let oauthReqInfo: AuthRequest;
  let clearSessionCookie: string;

  try {
    const result = await validateOAuthState(c.req.raw, c.env.OAUTH_KV);
    oauthReqInfo = result.oauthReqInfo;
    clearSessionCookie = result.clearCookie;
  } catch (error) {
    if (error instanceof OAuthError) {
      return error.toResponse();
    }
    return c.text("Internal server error", 500);
  }

  if (!oauthReqInfo.clientId) {
    return c.text("Invalid OAuth request data", 400);
  }

  const code = c.req.query("code");
  if (!code) {
    const errorDescription = c.req.query("error_description") ?? c.req.query("error");
    return c.text(`Microsoft sign-in failed: ${errorDescription ?? "no authorization code returned"}`, 400);
  }

  let tokens: Awaited<ReturnType<typeof exchangeCodeForTokens>>;
  try {
    tokens = await exchangeCodeForTokens({
      tenant: c.env.MS_TENANT,
      clientId: c.env.MS_CLIENT_ID,
      clientSecret: c.env.MS_CLIENT_SECRET,
      code,
      redirectUri: new URL("/callback", c.req.url).href,
    });
  } catch (error) {
    console.error("Token exchange failed:", error);
    return c.text("Failed to exchange authorization code with Microsoft.", 502);
  }

  const profileResponse = await fetch(`${GRAPH_BASE_URL}/me`, {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  if (!profileResponse.ok) {
    return c.text("Signed in to Microsoft, but fetching the account profile failed.", 502);
  }
  const profile = (await profileResponse.json()) as GraphProfile;
  const email = profile.mail ?? profile.userPrincipalName ?? "";

  const allowedEmails = (c.env.ALLOWED_MS_EMAILS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  if (allowedEmails.length > 0 && !allowedEmails.includes(email.toLowerCase())) {
    return c.text(
      `Signed in to Microsoft as ${email}, but this connector is restricted to a specific account and ${email} isn't on the list.`,
      403,
    );
  }

  if (!tokens.refresh_token) {
    return c.text(
      "Microsoft did not return a refresh token. Check that the Azure app registration includes the " +
        "offline_access permission and that this app supports the account type you signed in with.",
      502,
    );
  }

  const { redirectTo } = await c.env.OAUTH_PROVIDER.completeAuthorization({
    metadata: { label: profile.displayName ?? email },
    props: {
      microsoftUserId: profile.id,
      email,
      name: profile.displayName ?? email,
      refreshToken: tokens.refresh_token,
    } satisfies Props,
    request: oauthReqInfo,
    scope: oauthReqInfo.scope,
    userId: profile.id,
  });

  const headers = new Headers({ Location: redirectTo });
  if (clearSessionCookie) {
    headers.set("Set-Cookie", clearSessionCookie);
  }

  return new Response(null, { status: 302, headers });
});

export { app as MicrosoftHandler };
