# outlook-mcp-connector

A remote MCP server, deployed to Cloudflare Workers, that you add to Claude
as a **Connector** (claude.ai → Settings → Connectors) so Claude can read,
search, send, and organize mail in an Outlook.com/Hotmail mailbox — through
the real [Microsoft Graph Mail
API](https://learn.microsoft.com/en-us/graph/api/resources/mail-api-overview),
the same API real connectors (including ChatGPT's Outlook integration) use.

This is the connector version of [`../outlook-mcp-server`](../outlook-mcp-server),
which is a *local* MCP server for Claude Code/Desktop with a device-code
sign-in. A connector is architecturally different: it's a public HTTPS
endpoint, and connecting to it means clicking through a real OAuth consent
screen in a browser (Claude's connector UI drives that automatically) rather
than running a login command yourself. Both talk to the same Graph API.

## How the auth works

`workers-oauth-provider` is the OAuth *authorization server* Claude talks
to — it handles dynamic client registration, `/authorize`, and `/token` for
whatever connects (claude.ai, Claude Desktop, MCP Inspector, etc). When a
human needs to actually approve something, it defers to
`microsoft-handler.ts`, which:

1. Shows a one-time "approve this MCP client" consent screen.
2. Redirects to Microsoft's own login+consent screen.
3. On `/callback`, exchanges the code for a Microsoft access + refresh
   token, fetches the signed-in user's profile, and hands control back to
   `workers-oauth-provider`, which mints its own token for Claude.

Only the Microsoft **refresh token** is kept (in the OAuth grant's
encrypted props, seeded into this Durable Object's own storage on first
use — see `ms-graph.ts`); short-lived Graph access tokens are minted from
it on demand and cached per session. Each signed-in Microsoft account only
ever gets access to **its own** mailbox — that's enforced by Microsoft's
login, not by anything in this code — so it's safe to let more than one
person connect their own mailbox to their own copy of this connector if you
want to; see "Restricting who can connect" below if you'd rather lock it to
just yourself.

## Setup

### 1. Register an Azure AD app (one-time, ~5 minutes)

1. Go to <https://portal.azure.com> → **Azure Active Directory** → **App
   registrations** → **New registration** (a free Microsoft/Azure account
   is enough — no subscription or Azure spend required).
2. Name it anything (e.g. "Outlook MCP Connector").
3. **Supported account types**: **"Accounts in any organizational directory
   and personal Microsoft accounts"** (needed for Hotmail/Outlook.com/Live
   addresses; also fine if you'll only ever use one such account).
4. **Redirect URI**: platform **Web**, URI
   `https://outlook-mcp-connector.<your-subdomain>.workers.dev/callback`.
   You won't know your exact `*.workers.dev` subdomain until step 2's first
   `wrangler deploy` — deploy once with a placeholder, note the URL
   Wrangler prints, then come back and fix this redirect URI (or set up a
   custom domain first and use that).
5. Click **Register**, then copy the **Application (client) ID** from
   **Overview**.
6. **Certificates & secrets** → **New client secret** → copy the secret
   **value** immediately (it's only shown once).
7. **API permissions** → **Add a permission** → **Microsoft Graph** →
   **Delegated permissions** → add: `Mail.ReadWrite`, `Mail.Send`,
   `MailboxSettings.Read`, `User.Read`, `offline_access`.

### 2. Deploy to Cloudflare Workers

```bash
cd outlook-mcp-connector
npm install
npx wrangler login                       # opens a browser to authorize Wrangler

npx wrangler kv namespace create OAUTH_KV
# copy the returned id into wrangler.jsonc under kv_namespaces[0].id

# Generate a random signing key for the approval-cookie / CSRF protection:
openssl rand -hex 32

npx wrangler secret put MS_CLIENT_ID          # paste the Application (client) ID
npx wrangler secret put MS_CLIENT_SECRET      # paste the client secret value
npx wrangler secret put COOKIE_ENCRYPTION_KEY # paste the openssl output

npm run deploy
```

Wrangler prints your Worker's URL, e.g.
`https://outlook-mcp-connector.<your-subdomain>.workers.dev`. Go back to
the Azure app's **Authentication** page and fix the redirect URI to match
exactly (`<that URL>/callback`), then `npm run deploy` again if you changed
`wrangler.jsonc`.

`MS_TENANT` in `wrangler.jsonc` defaults to `"consumers"` (personal
Hotmail/Outlook.com/Live accounts only). Set it to `"common"` there if
you also want to allow work/school (Microsoft 365) accounts to sign in.

### 3. Add it as a Connector in claude.ai

1. claude.ai → **Settings** → **Connectors** → **Add custom connector**.
2. Paste `https://<your-worker-url>/mcp` as the server URL.
3. Claude opens the consent screen from step 1 above, then Microsoft's own
   login — sign in with the Hotmail/Outlook.com account you want Claude to
   access, and approve the requested permissions.
4. Claude now has the 13 Outlook tools available (same set as the local
   server): list folders, list/search/get/mark-read/move/delete messages,
   send/draft/reply/forward, and list/download attachments.

Claude Desktop supports the same custom-connector flow under its own
Settings → Connectors.

### Restricting who can connect

By default, anyone with a Microsoft account can click through the OAuth
flow and connect *their own* mailbox — that's generally fine (it's
self-service, and nobody can reach anyone else's mail this way), but it
does mean strangers could discover your connector URL and spin up sessions
against your Cloudflare account's quota. To restrict it to specific
accounts, set (as a plain, non-secret var — it's not sensitive) in
`wrangler.jsonc`:

```jsonc
"vars": {
  "MS_TENANT": "consumers",
  "ALLOWED_MS_EMAILS": "you@hotmail.com,you@outlook.com"
}
```

Anyone else who completes Microsoft's login will be turned away after
authenticating, before any token is issued.

## Local development

```bash
cp .dev.vars.example .dev.vars   # fill in real values; gitignored
npm run dev
```

Wrangler serves the worker on `http://localhost:8788`. Note that Microsoft
requires an `https://` redirect URI for non-`localhost` testing — for real
end-to-end OAuth testing, deploy to Workers rather than relying on `dev`.

## Notes

- `wrangler.jsonc`'s KV namespace id and all secrets are specific to your
  Cloudflare account — never commit real values, only the placeholders
  already in this repo.
- `outlook_send_message`, `outlook_reply_message`, and
  `outlook_forward_message` send immediately with no confirmation step.
  Prefer `outlook_create_draft` when a human should review the wording
  first.
- `src/workers-oauth-utils.ts` is copied near-verbatim from Cloudflare's
  own [`remote-mcp-github-oauth`
  demo](https://github.com/cloudflare/ai/tree/main/demos/remote-mcp-github-oauth) —
  it implements the CSRF/session-binding/approval-cookie security around
  the consent screen, and is deliberately reused rather than
  reimplemented.
