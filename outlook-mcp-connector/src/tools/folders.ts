import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { OutlookMCP } from "../index.js";
import { graphRequest, describeError } from "../ms-graph.js";
import { toTextContent } from "../services/format.js";

interface GraphFolder {
  id: string;
  displayName: string;
  parentFolderId?: string;
  childFolderCount: number;
  unreadItemCount: number;
  totalItemCount: number;
}

interface GraphFolderListResponse {
  value: GraphFolder[];
  "@odata.nextLink"?: string;
}

const ListFoldersInputSchema = z
  .object({
    include_children: z
      .boolean()
      .default(true)
      .describe("Whether to also list child folders (e.g. custom sub-folders under Inbox). Default: true."),
  })
  .strict();

export function registerFolderTools(server: McpServer, agent: OutlookMCP): void {
  server.registerTool(
    "outlook_list_folders",
    {
      title: "List Outlook Mail Folders",
      description: `List the signed-in mailbox's folders (Inbox, Sent Items, Drafts, custom folders, etc.) with unread/total item counts.

Use this to discover folder ids/display names before calling outlook_list_messages, outlook_move_message, or outlook_search_messages with a specific folder — well-known names like "inbox" also work directly without calling this first.

Args:
  - include_children (boolean): Also include child (nested/custom) folders. Default: true.

Returns JSON: { "count": number, "folders": [{ "id": string, "displayName": string, "parentFolderId"?: string, "childFolderCount": number, "unreadItemCount": number, "totalItemCount": number }] }

Error Handling:
  - Returns "sign-in has expired or was revoked..." if the Microsoft refresh token was rejected — reconnect the connector from claude.ai's Connectors settings.`,
      inputSchema: ListFoldersInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ include_children }: z.infer<typeof ListFoldersInputSchema>) => {
      try {
        const top = await graphRequest<GraphFolderListResponse>(agent, "GET", "/me/mailFolders", {
          params: { $top: 100 },
        });

        let folders = top.value;

        if (include_children) {
          const withChildren = await Promise.all(
            folders
              .filter((folder) => folder.childFolderCount > 0)
              .map((folder) =>
                graphRequest<GraphFolderListResponse>(agent, "GET", `/me/mailFolders/${folder.id}/childFolders`, {
                  params: { $top: 100 },
                }),
              ),
          );
          folders = folders.concat(...withChildren.map((response) => response.value));
        }

        const output = {
          count: folders.length,
          folders: folders.map((folder) => ({
            id: folder.id,
            displayName: folder.displayName,
            parentFolderId: folder.parentFolderId,
            childFolderCount: folder.childFolderCount,
            unreadItemCount: folder.unreadItemCount,
            totalItemCount: folder.totalItemCount,
          })),
        };

        return {
          content: [{ type: "text", text: toTextContent(output) }],
          structuredContent: output,
        };
      } catch (error) {
        return { content: [{ type: "text", text: describeError(error) }], isError: true };
      }
    },
  );
}
