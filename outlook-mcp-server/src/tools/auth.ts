import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { isAuthenticated, getSignedInUpn } from "../auth.js";
import { toTextContent } from "../services/format.js";
import { describeError } from "../services/graphClient.js";

export function registerAuthTools(server: McpServer): void {
  server.registerTool(
    "outlook_auth_status",
    {
      title: "Check Outlook Sign-in Status",
      description: `Check whether this server has a signed-in Outlook/Hotmail session cached, and which account it is. Use this first if a mail tool call fails with a "Not signed in" error, or to confirm which mailbox is connected before sending mail.

Returns JSON: { "authenticated": boolean, "account": string | null }

If "authenticated" is false, the mailbox owner needs to run \`npm run login\` in the outlook-mcp-server directory (outside of this chat, since it opens a device-code sign-in flow) before mail tools will work.`,
      inputSchema: z.object({}).strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      try {
        const authenticated = await isAuthenticated();
        const output = { authenticated, account: authenticated ? ((await getSignedInUpn()) ?? null) : null };
        return { content: [{ type: "text", text: toTextContent(output) }], structuredContent: output };
      } catch (error) {
        return { content: [{ type: "text", text: describeError(error) }], isError: true };
      }
    },
  );
}
