import { homedir } from "node:os";
import { join } from "node:path";

export const GRAPH_BASE_URL = "https://graph.microsoft.com/v1.0";

// Delegated Microsoft Graph scopes needed to read, organize, and send mail
// as the signed-in user. offline_access is required to get a refresh token
// so the server can stay signed in between requests.
export const GRAPH_SCOPES = [
  "offline_access",
  "User.Read",
  "Mail.ReadWrite",
  "Mail.Send",
  "MailboxSettings.Read",
];

export const DEFAULT_TENANT = "consumers";

export const CLIENT_ID = process.env.OUTLOOK_MCP_CLIENT_ID ?? "";
export const TENANT = process.env.OUTLOOK_MCP_TENANT ?? DEFAULT_TENANT;
export const AUTHORITY = `https://login.microsoftonline.com/${TENANT}`;

export const TOKEN_CACHE_PATH =
  process.env.OUTLOOK_MCP_TOKEN_CACHE ??
  join(homedir(), ".outlook-mcp-server", "token-cache.json");

// Keeps single tool responses from overwhelming the model's context window.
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
