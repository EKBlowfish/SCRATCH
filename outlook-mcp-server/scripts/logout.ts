#!/usr/bin/env node
/** Removes the cached token, signing the server out. */
import { rm } from "node:fs/promises";
import { TOKEN_CACHE_PATH } from "../src/constants.js";

async function main(): Promise<void> {
  try {
    await rm(TOKEN_CACHE_PATH);
    console.log(`Removed ${TOKEN_CACHE_PATH}. Run \`npm run login\` to sign in again.`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      console.log("Already signed out — no token cache found.");
      return;
    }
    throw error;
  }
}

main().catch((error) => {
  console.error("Sign-out failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
