import { CHARACTER_LIMIT } from "../constants.js";

/** Serializes structured output as JSON text, truncating with a clear note if it's too large. */
export function toTextContent(output: unknown): string {
  const text = JSON.stringify(output, null, 2);
  if (text.length <= CHARACTER_LIMIT) {
    return text;
  }
  return (
    text.slice(0, CHARACTER_LIMIT) +
    `\n\n… truncated (${text.length} chars total, limit ${CHARACTER_LIMIT}). ` +
    "Narrow the request (smaller top/page, tighter filter/search, or fewer $select fields) to see the rest."
  );
}

export interface GraphAddress {
  emailAddress?: { name?: string; address?: string };
}

export function formatAddress(recipient?: GraphAddress): string {
  if (!recipient?.emailAddress) return "";
  const { name, address } = recipient.emailAddress;
  return name && address ? `${name} <${address}>` : address ?? name ?? "";
}

export function formatAddresses(recipients?: GraphAddress[]): string[] {
  return (recipients ?? []).map(formatAddress).filter(Boolean);
}
