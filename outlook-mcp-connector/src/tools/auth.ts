import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { OutlookMCP } from "../index.js";
import { getGraphAccessToken, describeError } from "../ms-graph.js";
import { toTextContent } from "../services/format.js";

export function registerAuthTools(server: McpServer, agent: OutlookMCP): void {
  server.registerTool(
    "outlook_auth_status",
    {
      title: "Check Outlook Sign-in Status",
      description: `Check which Outlook/Hotmail account this connector is signed in as, and confirm the connection to Microsoft Graph is still working. Reaching this tool at all means claude.ai's OAuth flow already completed — use it to see WHICH mailbox is connected, or to confirm a Graph token can still be minted after a "sign-in expired" error from another tool.

Returns JSON: { "authenticated": boolean, "account": string, "name": string }

If "authenticated" is false, the cached Microsoft refresh token was rejected (revoked, or the app registration's permissions changed) — reconnect this connector from claude.ai's Connectors settings.`,
      inputSchema: z.object({}).strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      try {
        await getGraphAccessToken(agent);
        const output = { authenticated: true, account: agent.graphProps.email, name: agent.graphProps.name };
        return { content: [{ type: "text", text: toTextContent(output) }], structuredContent: output };
      } catch (error) {
        const output = { authenticated: false, account: agent.graphProps.email, name: agent.graphProps.name };
        return {
          content: [{ type: "text", text: `${toTextContent(output)}\n\n${describeError(error)}` }],
          isError: true,
        };
      }
    },
  );
}
