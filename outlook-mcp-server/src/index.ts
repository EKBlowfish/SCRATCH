#!/usr/bin/env node
/**
 * MCP server exposing the signed-in user's Outlook/Hotmail mailbox to Claude
 * through the real Microsoft Graph Mail API — the same API that connectors
 * (e.g. ChatGPT's Outlook connector) use, rather than screen-scraping the
 * Outlook web UI.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerAuthTools } from "./tools/auth.js";
import { registerFolderTools } from "./tools/folders.js";
import { registerMessageTools } from "./tools/messages.js";
import { registerSendTools } from "./tools/send.js";
import { registerAttachmentTools } from "./tools/attachments.js";

const server = new McpServer({
  name: "outlook-mcp-server",
  version: "1.0.0",
});

registerAuthTools(server);
registerFolderTools(server);
registerMessageTools(server);
registerSendTools(server);
registerAttachmentTools(server);

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("outlook-mcp-server running on stdio");
}

main().catch((error) => {
  console.error("Server error:", error);
  process.exit(1);
});
