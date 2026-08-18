import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { OutlookMCP } from "../index.js";
import { graphRequest, describeError, DEFAULT_MESSAGE_FIELDS } from "../ms-graph.js";
import { toTextContent } from "../services/format.js";
import {
  FolderIdSchema,
  MessageIdSchema,
  summarizeMessage,
  toMessageDetail,
  type GraphMessage,
} from "../schemas/mail.js";

interface GraphMessageListResponse {
  value: GraphMessage[];
  "@odata.nextLink"?: string;
}

function messagesPath(folder?: string): string {
  return folder ? `/me/mailFolders/${encodeURIComponent(folder)}/messages` : "/me/messages";
}

// ---------------------------------------------------------------------------
// outlook_list_messages
// ---------------------------------------------------------------------------

const ListMessagesInputSchema = z
  .object({
    folder: FolderIdSchema.default("inbox"),
    top: z.number().int().min(1).max(100).default(25).describe("Max messages to return (1-100). Default: 25."),
    skip: z.number().int().min(0).default(0).describe("Number of messages to skip, for pagination. Default: 0."),
    unread_only: z.boolean().default(false).describe("Only return unread messages. Default: false."),
    filter: z
      .string()
      .optional()
      .describe(
        "Raw OData $filter expression for advanced filtering, e.g. \"from/emailAddress/address eq 'a@b.com'\" " +
          "or \"receivedDateTime ge 2026-08-01T00:00:00Z\". Combined with unread_only if both are set.",
      ),
    order_by: z
      .string()
      .default("receivedDateTime desc")
      .describe("OData $orderby expression. Default: 'receivedDateTime desc' (newest first)."),
  })
  .strict();

function combineFilters(unreadOnly: boolean, filter?: string): string | undefined {
  const parts = [unreadOnly ? "isRead eq false" : undefined, filter].filter(Boolean);
  return parts.length ? parts.join(" and ") : undefined;
}

export function registerMessageTools(server: McpServer, agent: OutlookMCP): void {
  server.registerTool(
    "outlook_list_messages",
    {
      title: "List Outlook Messages",
      description: `List messages in a mail folder, newest first by default. This is the primary browsing tool — use outlook_search_messages instead when you have a free-text query (subject/body/sender keywords) rather than a specific folder to page through.

Args:
  - folder (string): Well-known name (inbox, drafts, sentitems, deleteditems, junkemail, archive, outbox) or a folder id from outlook_list_folders. Default: "inbox".
  - top (number): Max results, 1-100. Default: 25.
  - skip (number): Pagination offset. Default: 0.
  - unread_only (boolean): Only unread messages. Default: false.
  - filter (string, optional): Raw OData $filter for advanced queries.
  - order_by (string): OData $orderby. Default: "receivedDateTime desc".

Returns JSON: { "folder": string, "count": number, "messages": [{ "id", "subject", "from", "to": string[], "receivedDateTime", "isRead", "hasAttachments", "importance", "preview" }], "has_more": boolean }

Use outlook_get_message with a returned "id" to read the full body.

Error Handling:
  - Returns "Bad request..." if the filter/orderby OData syntax is invalid.
  - Returns "sign-in has expired or was revoked..." if the Microsoft refresh token was rejected — reconnect the connector from claude.ai's Connectors settings.`,
      inputSchema: ListMessagesInputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (params: z.infer<typeof ListMessagesInputSchema>) => {
      try {
        const response = await graphRequest<GraphMessageListResponse>(agent, "GET", messagesPath(params.folder), {
          params: {
            $top: params.top,
            $skip: params.skip,
            $orderby: params.order_by,
            $select: DEFAULT_MESSAGE_FIELDS.join(","),
            ...(combineFilters(params.unread_only, params.filter)
              ? { $filter: combineFilters(params.unread_only, params.filter) }
              : {}),
          },
        });

        const output = {
          folder: params.folder,
          count: response.value.length,
          messages: response.value.map(summarizeMessage),
          has_more: Boolean(response["@odata.nextLink"]),
        };

        return { content: [{ type: "text", text: toTextContent(output) }], structuredContent: output };
      } catch (error) {
        return { content: [{ type: "text", text: describeError(error) }], isError: true };
      }
    },
  );

  // -------------------------------------------------------------------------
  // outlook_search_messages
  // -------------------------------------------------------------------------

  const SearchMessagesInputSchema = z
    .object({
      query: z
        .string()
        .min(1)
        .describe(
          "Free-text search query, matched against subject/body/sender/recipients (Graph $search). " +
            'Supports scoped terms, e.g. "subject:invoice from:jane@contoso.com".',
        ),
      folder: FolderIdSchema.optional().describe("Restrict the search to one folder. Omit to search the whole mailbox."),
      top: z.number().int().min(1).max(100).default(25).describe("Max results (1-100). Default: 25."),
    })
    .strict();

  server.registerTool(
    "outlook_search_messages",
    {
      title: "Search Outlook Messages",
      description: `Full-text search across mail (subject, body, sender, recipients) using Microsoft Graph's $search, the same relevance-ranked search Outlook's own search box uses. Prefer this over outlook_list_messages when you have keywords rather than a specific folder to browse.

Args:
  - query (string): Free-text query, e.g. "invoice from:jane@contoso.com" or "\\"Royal Albert Hall\\"".
  - folder (string, optional): Restrict to one folder (well-known name or id). Omit to search everywhere.
  - top (number): Max results, 1-100. Default: 25.

Returns JSON: { "query": string, "count": number, "messages": [{ "id", "subject", "from", "to": string[], "receivedDateTime", "isRead", "hasAttachments", "importance", "preview" }] }

Results are ranked by relevance, not date. Use outlook_get_message with a returned "id" to read the full body.

Error Handling:
  - Returns "No messages found matching '<query>'" if the search returns nothing.
  - Returns "sign-in has expired or was revoked..." if the Microsoft refresh token was rejected — reconnect the connector from claude.ai's Connectors settings.`,
      inputSchema: SearchMessagesInputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ query, folder, top }: z.infer<typeof SearchMessagesInputSchema>) => {
      try {
        const response = await graphRequest<GraphMessageListResponse>(agent, "GET", messagesPath(folder), {
          params: {
            $search: JSON.stringify(query),
            $top: top,
            $select: DEFAULT_MESSAGE_FIELDS.join(","),
          },
        });

        if (!response.value.length) {
          return { content: [{ type: "text", text: `No messages found matching '${query}'` }] };
        }

        const output = {
          query,
          count: response.value.length,
          messages: response.value.map(summarizeMessage),
        };

        return { content: [{ type: "text", text: toTextContent(output) }], structuredContent: output };
      } catch (error) {
        return { content: [{ type: "text", text: describeError(error) }], isError: true };
      }
    },
  );

  // -------------------------------------------------------------------------
  // outlook_get_message
  // -------------------------------------------------------------------------

  const BodyFormat = z.enum(["text", "html"]);

  const GetMessageInputSchema = z
    .object({
      message_id: MessageIdSchema,
      body_format: BodyFormat.default("text").describe(
        "'text' for a plain-text body (recommended, more token-efficient) or 'html' for the raw HTML body. Default: 'text'.",
      ),
    })
    .strict();

  server.registerTool(
    "outlook_get_message",
    {
      title: "Get Outlook Message",
      description: `Fetch a single message's full details, including the complete body (not just the preview outlook_list_messages/outlook_search_messages return).

Args:
  - message_id (string): Message id from outlook_list_messages, outlook_search_messages, or a webhook/notification payload.
  - body_format ('text' | 'html'): Body content type to return. Default: 'text'.

Returns JSON: { "id", "subject", "from", "to": string[], "cc": string[], "bcc": string[], "receivedDateTime", "sentDateTime", "isRead", "hasAttachments", "importance", "bodyContentType", "body": string, "conversationId", "parentFolderId", "webLink" }

Error Handling:
  - Returns "Not found..." if the message id is wrong or the message was deleted/moved out of reach.
  - Returns "sign-in has expired or was revoked..." if the Microsoft refresh token was rejected — reconnect the connector from claude.ai's Connectors settings.`,
      inputSchema: GetMessageInputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ message_id, body_format }: z.infer<typeof GetMessageInputSchema>) => {
      try {
        const message = await graphRequest<GraphMessage>(agent, "GET", `/me/messages/${message_id}`, {
          headers: { Prefer: `outlook.body-content-type="${body_format}"` },
        });

        const output = toMessageDetail(message);
        return { content: [{ type: "text", text: toTextContent(output) }], structuredContent: output };
      } catch (error) {
        return { content: [{ type: "text", text: describeError(error) }], isError: true };
      }
    },
  );

  // -------------------------------------------------------------------------
  // outlook_mark_message_read
  // -------------------------------------------------------------------------

  const MarkReadInputSchema = z
    .object({
      message_id: MessageIdSchema,
      is_read: z.boolean().default(true).describe("true to mark as read, false to mark as unread. Default: true."),
    })
    .strict();

  server.registerTool(
    "outlook_mark_message_read",
    {
      title: "Mark Outlook Message Read/Unread",
      description: `Set a message's read/unread flag.

Args:
  - message_id (string): Message id.
  - is_read (boolean): true = mark read, false = mark unread. Default: true.

Returns JSON: { "id": string, "isRead": boolean }

Error Handling:
  - Returns "Not found..." if the message id is wrong.`,
      inputSchema: MarkReadInputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ message_id, is_read }: z.infer<typeof MarkReadInputSchema>) => {
      try {
        await graphRequest(agent, "PATCH", `/me/messages/${message_id}`, { data: { isRead: is_read } });
        const output = { id: message_id, isRead: is_read };
        return { content: [{ type: "text", text: toTextContent(output) }], structuredContent: output };
      } catch (error) {
        return { content: [{ type: "text", text: describeError(error) }], isError: true };
      }
    },
  );

  // -------------------------------------------------------------------------
  // outlook_move_message
  // -------------------------------------------------------------------------

  const MoveMessageInputSchema = z
    .object({
      message_id: MessageIdSchema,
      destination_folder: FolderIdSchema.describe(
        "Well-known name (e.g. 'archive', 'deleteditems') or folder id from outlook_list_folders to move the message into.",
      ),
    })
    .strict();

  server.registerTool(
    "outlook_move_message",
    {
      title: "Move Outlook Message",
      description: `Move a message into a different folder (e.g. filing it into a custom folder, or archiving it).

Args:
  - message_id (string): Message id.
  - destination_folder (string): Target folder — well-known name or folder id.

Returns JSON: { "id": string (the new message id in the destination folder — Graph assigns a new id on move), "movedTo": string }

Error Handling:
  - Returns "Not found..." if the message or destination folder id is wrong.`,
      inputSchema: MoveMessageInputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ message_id, destination_folder }: z.infer<typeof MoveMessageInputSchema>) => {
      try {
        const moved = await graphRequest<GraphMessage>(agent, "POST", `/me/messages/${message_id}/move`, {
          data: { destinationId: destination_folder },
        });
        const output = { id: moved.id, movedTo: destination_folder };
        return { content: [{ type: "text", text: toTextContent(output) }], structuredContent: output };
      } catch (error) {
        return { content: [{ type: "text", text: describeError(error) }], isError: true };
      }
    },
  );

  // -------------------------------------------------------------------------
  // outlook_delete_message
  // -------------------------------------------------------------------------

  const DeleteMessageInputSchema = z
    .object({
      message_id: MessageIdSchema,
    })
    .strict();

  server.registerTool(
    "outlook_delete_message",
    {
      title: "Delete Outlook Message",
      description: `Delete a message. If it's not already in Deleted Items, this moves it there (recoverable in Outlook); deleting a message that's already in Deleted Items removes it permanently.

Args:
  - message_id (string): Message id.

Returns JSON: { "id": string, "deleted": true }

Error Handling:
  - Returns "Not found..." if the message id is wrong or it was already deleted.`,
      inputSchema: DeleteMessageInputSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    async ({ message_id }: z.infer<typeof DeleteMessageInputSchema>) => {
      try {
        await graphRequest(agent, "DELETE", `/me/messages/${message_id}`);
        const output = { id: message_id, deleted: true };
        return { content: [{ type: "text", text: toTextContent(output) }], structuredContent: output };
      } catch (error) {
        return { content: [{ type: "text", text: describeError(error) }], isError: true };
      }
    },
  );
}
