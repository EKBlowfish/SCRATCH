import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { OutlookMCP } from "../index.js";
import { graphRequest, describeError } from "../ms-graph.js";
import { toTextContent } from "../services/format.js";
import { MessageIdSchema, type GraphMessage } from "../schemas/mail.js";

const EmailListSchema = z.array(z.string().email()).describe("List of recipient email addresses.");
const BodyType = z.enum(["Text", "HTML"]);

function toRecipients(addresses?: string[]): Array<{ emailAddress: { address: string } }> | undefined {
  return addresses?.length ? addresses.map((address) => ({ emailAddress: { address } })) : undefined;
}

// ---------------------------------------------------------------------------
// outlook_send_message
// ---------------------------------------------------------------------------

const SendMessageInputSchema = z
  .object({
    to: EmailListSchema.min(1, "At least one recipient is required."),
    subject: z.string().min(1).describe("Email subject line."),
    body: z.string().min(1).describe("Email body content."),
    body_type: BodyType.default("HTML").describe("Whether 'body' is 'HTML' or plain 'Text'. Default: 'HTML'."),
    cc: EmailListSchema.optional(),
    bcc: EmailListSchema.optional(),
    save_to_sent_items: z.boolean().default(true).describe("Whether to save a copy in Sent Items. Default: true."),
  })
  .strict();

// ---------------------------------------------------------------------------
// outlook_create_draft
// ---------------------------------------------------------------------------

const CreateDraftInputSchema = z
  .object({
    to: EmailListSchema.optional(),
    subject: z.string().optional().describe("Email subject line."),
    body: z.string().optional().describe("Email body content."),
    body_type: BodyType.default("HTML").describe("Whether 'body' is 'HTML' or plain 'Text'. Default: 'HTML'."),
    cc: EmailListSchema.optional(),
    bcc: EmailListSchema.optional(),
  })
  .strict();

// ---------------------------------------------------------------------------
// outlook_reply_message / outlook_forward_message
// ---------------------------------------------------------------------------

const ReplyMessageInputSchema = z
  .object({
    message_id: MessageIdSchema,
    comment: z.string().min(1).describe("Reply text (HTML or plain text) to prepend above the quoted original message."),
    reply_all: z.boolean().default(false).describe("Reply to all recipients instead of just the sender. Default: false."),
  })
  .strict();

const ForwardMessageInputSchema = z
  .object({
    message_id: MessageIdSchema,
    to: EmailListSchema.min(1, "At least one recipient is required."),
    comment: z.string().optional().describe("Text to add above the forwarded message."),
  })
  .strict();

export function registerSendTools(server: McpServer, agent: OutlookMCP): void {
  server.registerTool(
    "outlook_send_message",
    {
      title: "Send Outlook Message",
      description: `Compose and immediately send a new email from the signed-in mailbox. This sends right away — there is no confirmation step, so use outlook_create_draft first if the caller (a person) should review the wording before it goes out.

Args:
  - to (string[]): Recipient email addresses (at least one).
  - subject (string): Subject line.
  - body (string): Body content.
  - body_type ('HTML' | 'Text'): Content type of 'body'. Default: 'HTML'.
  - cc (string[], optional): Cc recipients.
  - bcc (string[], optional): Bcc recipients.
  - save_to_sent_items (boolean): Save a copy to Sent Items. Default: true.

Returns JSON: { "sent": true, "to": string[], "subject": string }

Error Handling:
  - Returns "Bad request..." if an address is malformed or fields are missing.
  - Returns "Permission denied..." if the signed-in account lacks Mail.Send consent.`,
      inputSchema: SendMessageInputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (params: z.infer<typeof SendMessageInputSchema>) => {
      try {
        await graphRequest(agent, "POST", "/me/sendMail", {
          data: {
            message: {
              subject: params.subject,
              body: { contentType: params.body_type, content: params.body },
              toRecipients: toRecipients(params.to),
              ccRecipients: toRecipients(params.cc),
              bccRecipients: toRecipients(params.bcc),
            },
            saveToSentItems: params.save_to_sent_items,
          },
        });

        const output = { sent: true, to: params.to, subject: params.subject };
        return { content: [{ type: "text", text: toTextContent(output) }], structuredContent: output };
      } catch (error) {
        return { content: [{ type: "text", text: describeError(error) }], isError: true };
      }
    },
  );

  server.registerTool(
    "outlook_create_draft",
    {
      title: "Create Outlook Draft",
      description: `Create a new draft email (saved to Drafts, not sent) so a person can review or edit it before sending. To actually send it later, use outlook_send_message, or open the draft in Outlook.

Args:
  - to (string[], optional): Recipient email addresses.
  - subject (string, optional): Subject line.
  - body (string, optional): Body content.
  - body_type ('HTML' | 'Text'): Content type of 'body'. Default: 'HTML'.
  - cc (string[], optional): Cc recipients.
  - bcc (string[], optional): Bcc recipients.

Returns JSON: { "id": string, "webLink": string } — the draft's message id (usable with outlook_get_message) and a link to open it in Outlook on the web.

Error Handling:
  - Returns "Bad request..." if an address is malformed.`,
      inputSchema: CreateDraftInputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (params: z.infer<typeof CreateDraftInputSchema>) => {
      try {
        const draft = await graphRequest<GraphMessage>(agent, "POST", "/me/messages", {
          data: {
            subject: params.subject,
            body: params.body ? { contentType: params.body_type, content: params.body } : undefined,
            toRecipients: toRecipients(params.to),
            ccRecipients: toRecipients(params.cc),
            bccRecipients: toRecipients(params.bcc),
          },
        });

        const output = { id: draft.id, webLink: draft.webLink };
        return { content: [{ type: "text", text: toTextContent(output) }], structuredContent: output };
      } catch (error) {
        return { content: [{ type: "text", text: describeError(error) }], isError: true };
      }
    },
  );

  server.registerTool(
    "outlook_reply_message",
    {
      title: "Reply to Outlook Message",
      description: `Reply to an existing message, quoting the original below your comment, and send it immediately (no draft/review step).

Args:
  - message_id (string): Message id to reply to.
  - comment (string): Reply text to prepend above the quoted original.
  - reply_all (boolean): Reply to all recipients instead of just the sender. Default: false.

Returns JSON: { "id": string, "repliedTo": string, "replyAll": boolean }

Error Handling:
  - Returns "Not found..." if the message id is wrong.`,
      inputSchema: ReplyMessageInputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ message_id, comment, reply_all }: z.infer<typeof ReplyMessageInputSchema>) => {
      try {
        const endpoint = reply_all ? "replyAll" : "reply";
        await graphRequest(agent, "POST", `/me/messages/${message_id}/${endpoint}`, { data: { comment } });
        const output = { id: message_id, repliedTo: message_id, replyAll: reply_all };
        return { content: [{ type: "text", text: toTextContent(output) }], structuredContent: output };
      } catch (error) {
        return { content: [{ type: "text", text: describeError(error) }], isError: true };
      }
    },
  );

  server.registerTool(
    "outlook_forward_message",
    {
      title: "Forward Outlook Message",
      description: `Forward an existing message to new recipients, and send it immediately.

Args:
  - message_id (string): Message id to forward.
  - to (string[]): Recipient email addresses (at least one).
  - comment (string, optional): Text to add above the forwarded content.

Returns JSON: { "id": string, "forwardedTo": string[] }

Error Handling:
  - Returns "Not found..." if the message id is wrong.`,
      inputSchema: ForwardMessageInputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ message_id, to, comment }: z.infer<typeof ForwardMessageInputSchema>) => {
      try {
        await graphRequest(agent, "POST", `/me/messages/${message_id}/forward`, {
          data: { comment, toRecipients: toRecipients(to) },
        });
        const output = { id: message_id, forwardedTo: to };
        return { content: [{ type: "text", text: toTextContent(output) }], structuredContent: output };
      } catch (error) {
        return { content: [{ type: "text", text: describeError(error) }], isError: true };
      }
    },
  );
}
