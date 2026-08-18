# outlook-mcp-server

An MCP server that gives Claude real read/write access to an Outlook.com /
Hotmail mailbox — the same [Microsoft Graph Mail
API](https://learn.microsoft.com/en-us/graph/api/resources/mail-api-overview)
that Microsoft 365 apps and third-party connectors (including ChatGPT's
Outlook connector) use, instead of driving the Outlook web UI through a
browser.

Previously this repo's Hotmail workflow (`check-hotmail` skill) worked by
taking screenshots of `outlook.live.com` and clicking around with
computer-use. That's fragile (breaks on UI changes, can't run headless,
one screenful at a time) and doesn't scale to real mailbox automation. This
server replaces that approach with direct, authenticated API calls.

## What it does

Registers 13 MCP tools with Claude:

| Tool | Graph endpoint | Purpose |
|---|---|---|
| `outlook_auth_status` | — | Check sign-in state |
| `outlook_list_folders` | `GET /me/mailFolders` | Discover folders + unread counts |
| `outlook_list_messages` | `GET /me/mailFolders/{id}/messages` | Browse a folder |
| `outlook_search_messages` | `GET /me/messages?$search=` | Full-text search |
| `outlook_get_message` | `GET /me/messages/{id}` | Read a full message |
| `outlook_mark_message_read` | `PATCH /me/messages/{id}` | Toggle read/unread |
| `outlook_move_message` | `POST /me/messages/{id}/move` | File into a folder |
| `outlook_delete_message` | `DELETE /me/messages/{id}` | Delete |
| `outlook_send_message` | `POST /me/sendMail` | Send a new email |
| `outlook_create_draft` | `POST /me/messages` | Save a draft for review |
| `outlook_reply_message` | `POST /me/messages/{id}/reply(All)` | Reply |
| `outlook_forward_message` | `POST /me/messages/{id}/forward` | Forward |
| `outlook_list_attachments` / `outlook_get_attachment` | `.../attachments` | Read attachments |

Auth is delegated (acts as the signed-in user, not an app), via OAuth 2.0
device code flow — no client secret, no redirect URI to host, works from a
headless terminal.

## Setup

### 1. Register an Azure AD app (one-time, ~2 minutes)

Microsoft Graph requires every caller to be a registered application, even
for personal use against your own mailbox.

1. Go to <https://portal.azure.com> → **Azure Active Directory** → **App
   registrations** → **New registration** (a free Microsoft/Azure account is
   enough — no subscription or Azure spend required for this).
2. Name it anything (e.g. "outlook-mcp-server").
3. **Supported account types**: choose **"Accounts in any organizational
   directory and personal Microsoft accounts"** (or "Personal Microsoft
   accounts only" if you'll only ever use a Hotmail/Outlook.com/Live
   address).
4. Leave Redirect URI blank and click **Register**.
5. On the app's **Overview** page, copy the **Application (client) ID**.
6. Go to **Authentication** → **Advanced settings** → set **"Allow public
   client flows"** to **Yes** → **Save**. (This is required for the device
   code flow — without it, sign-in will fail.)
7. Go to **API permissions** → **Add a permission** → **Microsoft Graph** →
   **Delegated permissions**, and add: `Mail.ReadWrite`, `Mail.Send`,
   `MailboxSettings.Read`, `User.Read`, `offline_access`. (Admin consent is
   not required for a personal Microsoft account signing into its own app.)

### 2. Configure and install

```bash
cd outlook-mcp-server
cp .env.example .env
# edit .env: set OUTLOOK_MCP_CLIENT_ID to the Application (client) ID from step 1
npm install
npm run build
```

### 3. Sign in once

```bash
npm run login
```

This prints something like:

```
To sign in, use a web browser to open the page https://microsoft.com/devicelogin
and enter the code ABCD1234 to authenticate.
```

Open that URL, enter the code, and sign in with the Hotmail/Outlook.com
account you want Claude to access. The resulting token (including a refresh
token) is cached to `~/.outlook-mcp-server/token-cache.json` — the server
reuses and silently refreshes it after this. Run `npm run logout` at any
time to revoke the local session.

### 4. Add it to Claude

**Claude Code:**

```bash
claude mcp add outlook -- node /absolute/path/to/outlook-mcp-server/dist/src/index.js
```

**Claude Desktop** (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "outlook": {
      "command": "node",
      "args": ["/absolute/path/to/outlook-mcp-server/dist/src/index.js"],
      "env": {
        "OUTLOOK_MCP_CLIENT_ID": "your-client-id-here"
      }
    }
  }
}
```

(`OUTLOOK_MCP_CLIENT_ID` in the MCP config is only needed if you don't want
to rely on `.env` being picked up — the server also reads `.env`-style
environment variables that are already exported in your shell.)

## Notes

- The token cache and `.env` contain live credentials/secrets for the
  mailbox — both are gitignored and must never be committed.
- `outlook_send_message`, `outlook_reply_message`, and
  `outlook_forward_message` send immediately with no confirmation step.
  Prefer `outlook_create_draft` when a human should review the wording
  first (mirroring the "always show the draft before sending" rule from the
  old browser-based skill).
- For a work/school (Microsoft 365) mailbox instead of Hotmail/Outlook.com,
  set `OUTLOOK_MCP_TENANT` in `.env` to `common` or your organization's
  tenant ID — the Graph calls are identical either way.
