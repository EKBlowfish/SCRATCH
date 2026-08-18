import { z } from "zod";
import { formatAddress, formatAddresses, type GraphAddress } from "../services/format.js";

/** Graph well-known mail folder names — usable anywhere a folder id is accepted. */
export const WELL_KNOWN_FOLDERS = [
  "inbox",
  "drafts",
  "sentitems",
  "deleteditems",
  "junkemail",
  "archive",
  "outbox",
] as const;

export const FolderIdSchema = z
  .string()
  .min(1)
  .describe(
    `Folder to operate on: a well-known name (${WELL_KNOWN_FOLDERS.join(", ")}) or a folder id ` +
      "returned by outlook_list_folders (e.g. a custom folder like \"01 Active\").",
  );

export const MessageIdSchema = z
  .string()
  .min(1)
  .describe("The message's Graph id, from outlook_list_messages, outlook_search_messages, or outlook_get_message.");

export interface GraphMessage {
  id: string;
  subject?: string;
  from?: GraphAddress;
  sender?: GraphAddress;
  toRecipients?: GraphAddress[];
  ccRecipients?: GraphAddress[];
  bccRecipients?: GraphAddress[];
  receivedDateTime?: string;
  sentDateTime?: string;
  bodyPreview?: string;
  body?: { contentType?: string; content?: string };
  isRead?: boolean;
  hasAttachments?: boolean;
  importance?: string;
  conversationId?: string;
  parentFolderId?: string;
  webLink?: string;
}

export interface MessageSummary {
  [key: string]: unknown;
  id: string;
  subject: string;
  from: string;
  to: string[];
  receivedDateTime?: string;
  isRead: boolean;
  hasAttachments: boolean;
  importance?: string;
  preview: string;
}

export function summarizeMessage(message: GraphMessage): MessageSummary {
  return {
    id: message.id,
    subject: message.subject || "(no subject)",
    from: formatAddress(message.from ?? message.sender),
    to: formatAddresses(message.toRecipients),
    receivedDateTime: message.receivedDateTime,
    isRead: message.isRead ?? true,
    hasAttachments: message.hasAttachments ?? false,
    importance: message.importance,
    preview: message.bodyPreview ?? "",
  };
}

export interface MessageDetail extends MessageSummary {
  [key: string]: unknown;
  cc: string[];
  bcc: string[];
  sentDateTime?: string;
  bodyContentType?: string;
  body: string;
  conversationId?: string;
  parentFolderId?: string;
  webLink?: string;
}

export function toMessageDetail(message: GraphMessage): MessageDetail {
  return {
    ...summarizeMessage(message),
    cc: formatAddresses(message.ccRecipients),
    bcc: formatAddresses(message.bccRecipients),
    sentDateTime: message.sentDateTime,
    bodyContentType: message.body?.contentType,
    body: message.body?.content ?? message.bodyPreview ?? "",
    conversationId: message.conversationId,
    parentFolderId: message.parentFolderId,
    webLink: message.webLink,
  };
}
