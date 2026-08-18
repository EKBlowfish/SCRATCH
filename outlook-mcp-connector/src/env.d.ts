// Hand-written binding types matching wrangler.jsonc. Regenerate with
// `npm run cf-typegen` (wrangler types) if you'd rather have Wrangler infer
// these instead — not done by default so the repo doesn't need a live
// `wrangler login` just to type-check.
interface Env {
  MCP_OBJECT: DurableObjectNamespace;
  OAUTH_KV: KVNamespace;

  // Non-secret, set in wrangler.jsonc "vars".
  MS_TENANT: string;
  // Optional comma-separated allowlist of Microsoft account emails permitted
  // to connect. Unset = anyone with a Microsoft account may connect (each
  // only ever gets access to their own mailbox — Microsoft's login/consent
  // enforces that regardless of this setting).
  ALLOWED_MS_EMAILS?: string;

  // Secrets — set with `wrangler secret put <NAME>`, never committed.
  MS_CLIENT_ID: string;
  MS_CLIENT_SECRET: string;
  COOKIE_ENCRYPTION_KEY: string;
}
