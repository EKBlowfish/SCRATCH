/**
 * Remote MCP server exposing an Outlook/Hotmail mailbox to Claude as a
 * claude.ai Connector, via the real Microsoft Graph Mail API — the same API
 * that connectors like ChatGPT's Outlook integration use.
 *
 * `OAuthProvider` (from @cloudflare/workers-oauth-provider) is the
 * Claude-facing OAuth authorization server: it handles dynamic client
 * registration, /authorize, and /token for whatever MCP client connects
 * (claude.ai, Claude Desktop, etc). For the human-facing parts of
 * /authorize and for /callback, it defers to MicrosoftHandler, which runs
 * the actual sign-in against Microsoft Entra ID. See microsoft-handler.ts
 * and ms-graph.ts for that half of the flow.
 */
import OAuthProvider from "@cloudflare/workers-oauth-provider";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpAgent } from "agents/mcp";
import { MicrosoftHandler } from "./microsoft-handler.js";
import type { Props } from "./types.js";
import { registerAuthTools } from "./tools/auth.js";
import { registerFolderTools } from "./tools/folders.js";
import { registerMessageTools } from "./tools/messages.js";
import { registerSendTools } from "./tools/send.js";
import { registerAttachmentTools } from "./tools/attachments.js";

export class OutlookMCP extends McpAgent<Env, Record<string, never>, Props> {
  server = new McpServer({
    name: "outlook-mcp-connector",
    version: "1.0.0",
  });

  async init(): Promise<void> {
    registerAuthTools(this.server, this);
    registerFolderTools(this.server, this);
    registerMessageTools(this.server, this);
    registerSendTools(this.server, this);
    registerAttachmentTools(this.server, this);
  }

  // `ctx`/`env` are protected on the base Agent/DurableObject class; these
  // narrow, purpose-specific getters are how ms-graph.ts (a plain module,
  // not a subclass) reaches this instance's storage, bindings, and OAuth
  // props without widening access to the whole protected surface.
  get storage(): DurableObjectStorage {
    return this.ctx.storage;
  }

  get graphEnv(): Env {
    return this.env;
  }

  get graphProps(): Props {
    // Every tool call is authenticated by OAuthProvider before it reaches
    // this agent, so props (set once at OAuth completion) are always
    // populated here — the base type is optional only because McpAgent
    // itself can theoretically exist pre-auth.
    return this.props!;
  }
}

export default new OAuthProvider({
  apiHandler: OutlookMCP.serve("/mcp"),
  apiRoute: "/mcp",
  authorizeEndpoint: "/authorize",
  clientRegistrationEndpoint: "/register",
  defaultHandler: MicrosoftHandler as any,
  tokenEndpoint: "/token",
});
