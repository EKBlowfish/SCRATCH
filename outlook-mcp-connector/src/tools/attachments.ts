import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { OutlookMCP } from "../index.js";
import { graphRequest, describeError } from "../ms-graph.js";
import { toTextContent } from "../services/format.js";
import { MessageIdSchema } from "../schemas/mail.js";

interface GraphAttachment {
  id: string;
  name: string;
  contentType: string;
  size: number;
  isInline: boolean;
  contentBytes?: string;
}

interface GraphAttachmentListResponse {
  value: GraphAttachment[];
}

const MAX_INLINE_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 MB, base64 content is ~1.33x this in text.

export function registerAttachmentTools(server: McpServer, agent: OutlookMCP): void {
  const ListAttachmentsInputSchema = z.object({ message_id: MessageIdSchema }).strict();

  server.registerTool(
    "outlook_list_attachments",
    {
      title: "List Outlook Message Attachments",
      description: `List the attachments on a message (name, type, size) without downloading their content.

Args:
  - message_id (string): Message id.

Returns JSON: { "count": number, "attachments": [{ "id", "name", "contentType", "size" (bytes), "isInline" }] }

Use outlook_get_attachment with an "id" to download a specific attachment's content.

Error Handling:
  - Returns "Not found..." if the message id is wrong.`,
      inputSchema: ListAttachmentsInputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ message_id }: z.infer<typeof ListAttachmentsInputSchema>) => {
      try {
        const response = await graphRequest<GraphAttachmentListResponse>(
          agent,
          "GET",
          `/me/messages/${message_id}/attachments`,
          { params: { $select: "id,name,contentType,size,isInline" } },
        );

        const output = {
          count: response.value.length,
          attachments: response.value.map((attachment) => ({
            id: attachment.id,
            name: attachment.name,
            contentType: attachment.contentType,
            size: attachment.size,
            isInline: attachment.isInline,
          })),
        };

        return { content: [{ type: "text", text: toTextContent(output) }], structuredContent: output };
      } catch (error) {
        return { content: [{ type: "text", text: describeError(error) }], isError: true };
      }
    },
  );

  const GetAttachmentInputSchema = z
    .object({
      message_id: MessageIdSchema,
      attachment_id: z.string().min(1).describe("Attachment id from outlook_list_attachments."),
    })
    .strict();

  server.registerTool(
    "outlook_get_attachment",
    {
      title: "Get Outlook Message Attachment",
      description: `Download one attachment's content, base64-encoded. Refuses attachments over 5MB to avoid overwhelming context — for those, tell the user to open the message in Outlook directly.

Args:
  - message_id (string): Message id.
  - attachment_id (string): Attachment id from outlook_list_attachments.

Returns JSON: { "id", "name", "contentType", "size" (bytes), "contentBytes" (base64) }

Error Handling:
  - Returns "Error: Attachment too large..." if size exceeds 5MB.
  - Returns "Not found..." if the message or attachment id is wrong.`,
      inputSchema: GetAttachmentInputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ message_id, attachment_id }: z.infer<typeof GetAttachmentInputSchema>) => {
      try {
        const attachment = await graphRequest<GraphAttachment>(
          agent,
          "GET",
          `/me/messages/${message_id}/attachments/${attachment_id}`,
        );

        if (attachment.size > MAX_INLINE_ATTACHMENT_BYTES) {
          return {
            content: [
              {
                type: "text",
                text: `Error: Attachment '${attachment.name}' is ${attachment.size} bytes, over the 5MB limit for inline retrieval. Open it directly in Outlook instead.`,
              },
            ],
            isError: true,
          };
        }

        const output = {
          id: attachment.id,
          name: attachment.name,
          contentType: attachment.contentType,
          size: attachment.size,
          contentBytes: attachment.contentBytes,
        };

        return { content: [{ type: "text", text: toTextContent(output) }], structuredContent: output };
      } catch (error) {
        return { content: [{ type: "text", text: describeError(error) }], isError: true };
      }
    },
  );
}
