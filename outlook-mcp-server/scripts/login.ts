#!/usr/bin/env node
/**
 * One-time interactive sign-in via OAuth 2.0 device code flow. Run this
 * manually in a terminal (not from inside an MCP tool call) — it prints a
 * URL and a short code, you approve it in a browser, and the resulting
 * token (with refresh token) is cached to disk for the server to reuse.
 */
import { GRAPH_SCOPES, TOKEN_CACHE_PATH } from "../src/constants.js";
import { getMsalApp } from "../src/auth.js";

async function main(): Promise<void> {
  const app = getMsalApp();

  const result = await app.acquireTokenByDeviceCode({
    scopes: GRAPH_SCOPES,
    deviceCodeCallback: (response) => {
      console.log("\n" + response.message + "\n");
    },
  });

  if (!result) {
    console.error("Sign-in did not complete — no token was returned.");
    process.exit(1);
  }

  console.log(`Signed in as ${result.account?.username}.`);
  console.log(`Token cache written to ${TOKEN_CACHE_PATH}`);
  console.log("You can now use the outlook-mcp-server MCP tools.");
}

main().catch((error) => {
  console.error("Sign-in failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
