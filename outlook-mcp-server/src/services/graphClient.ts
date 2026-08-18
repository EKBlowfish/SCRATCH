import axios, { AxiosError, type Method } from "axios";
import { getAccessToken, NotAuthenticatedError } from "../auth.js";
import { GRAPH_BASE_URL } from "../constants.js";

export interface GraphErrorBody {
  error?: { code?: string; message?: string };
}

/** Thin, authenticated wrapper around the Microsoft Graph REST API. */
export async function graphRequest<T>(
  method: Method,
  path: string,
  options: { params?: Record<string, unknown>; data?: unknown; headers?: Record<string, string> } = {},
): Promise<T> {
  const accessToken = await getAccessToken();

  const response = await axios.request<T>({
    method,
    url: path.startsWith("http") ? path : `${GRAPH_BASE_URL}${path}`,
    params: options.params,
    data: options.data,
    timeout: 30000,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...options.headers,
    },
  });

  return response.data;
}

/** Formats an unknown error thrown from a tool handler into actionable text for the model. */
export function describeError(error: unknown): string {
  if (error instanceof NotAuthenticatedError) {
    return `Error: ${error.message}`;
  }

  if (axios.isAxiosError(error)) {
    const axiosError = error as AxiosError<GraphErrorBody>;
    const status = axiosError.response?.status;
    const graphMessage = axiosError.response?.data?.error?.message;
    const graphCode = axiosError.response?.data?.error?.code;

    switch (status) {
      case 400:
        return `Error: Bad request${graphMessage ? ` — ${graphMessage}` : ""}. Check the parameters (e.g. OData $filter/$search syntax or folder id) and try again.`;
      case 401:
        return "Error: Authentication expired or invalid. Run `npm run login` again to re-establish the signed-in session.";
      case 403:
        return `Error: Permission denied by Microsoft Graph${graphMessage ? ` — ${graphMessage}` : ""}. The signed-in account may need to grant additional consent — run \`npm run login\` again after checking the app's API permissions.`;
      case 404:
        return "Error: Not found. The message, folder, or attachment id may be wrong or was deleted/moved.";
      case 429: {
        const retryAfter = axiosError.response?.headers?.["retry-after"];
        return `Error: Rate limited by Microsoft Graph.${retryAfter ? ` Retry after ${retryAfter}s.` : " Please wait before retrying."}`;
      }
      case 503:
      case 504:
        return "Error: Microsoft Graph is temporarily unavailable. Retry in a few seconds.";
      default:
        return `Error: Microsoft Graph request failed${status ? ` with status ${status}` : ""}${graphCode ? ` (${graphCode})` : ""}${graphMessage ? ` — ${graphMessage}` : ""}.`;
    }
  }

  return `Error: Unexpected error — ${error instanceof Error ? error.message : String(error)}`;
}
