/**
 * Context captured during the Microsoft OAuth login, encrypted and stored as
 * part of the MCP access token that `workers-oauth-provider` issues to
 * Claude. Available as `this.props` inside OutlookMCP on every tool call.
 *
 * Only the refresh token is durable/reusable — see ms-graph.ts, which uses
 * it to mint short-lived Graph access tokens on demand (cached per Durable
 * Object instance) rather than relying on the access token captured here at
 * login time.
 */
export interface Props extends Record<string, unknown> {
  microsoftUserId: string;
  email: string;
  name: string;
  refreshToken: string;
}
