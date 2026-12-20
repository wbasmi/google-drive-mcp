// Thin wrapper around the googleapis Drive v3 client with centralized error
// normalization. Every tool implementation goes through this module so that
// authentication and error handling live in exactly one place.

import { google, type drive_v3 } from 'googleapis';
import { GaxiosError } from 'gaxios';
import {
  ACCESS_TOKEN_ENV,
  REFRESH_TOKEN_ENV,
  createOAuth2Client,
  getAuthSource,
} from './auth.js';

/**
 * The result shape every MCP tool returns. MCP tools must never throw —
 * failures are reported as text content with `isError: true`.
 */
export interface McpResult {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

/**
 * Build an authenticated Drive v3 client.
 *
 * Uses the OAuth2 client from auth.ts: an access token from the environment
 * when one is set, else the stored refresh token, which google-auth-library
 * uses to refresh the access token automatically when needed.
 */
export function getDriveClient(): drive_v3.Drive {
  const auth = createOAuth2Client();
  return google.drive({ version: 'v3', auth });
}

/** Extract an HTTP status code from a GaxiosError, if present. */
function getStatus(error: GaxiosError): number | undefined {
  return error.status ?? error.response?.status;
}

/** The fix for rejected credentials, which depends on where they came from. */
function unauthorizedMessage(): string {
  switch (getAuthSource()) {
    case 'env-refresh-token':
      return `Google rejected the refresh token, which may have expired or been revoked. Run 'npm run setup-auth', then 'npm run print-env', set the new ${REFRESH_TOKEN_ENV} and restart the server.`;
    case 'env-access-token':
      return `Google rejected the access token, which may have expired. Set a fresh token in ${ACCESS_TOKEN_ENV} and restart the server.`;
    case 'files':
      return "Authentication expired. Run 'npm run setup-auth' to refresh credentials.";
  }
}

/**
 * Map an arbitrary thrown value to a concise, user-facing message.
 *
 * GaxiosError HTTP status codes are translated to actionable guidance. Other
 * Error instances surface their message; anything else is stringified.
 */
export function normalizeGoogleError(error: unknown): string {
  if (error instanceof GaxiosError) {
    const status = getStatus(error);
    const message = error.message;

    // A dead refresh token fails at Google's token endpoint with a 400
    // `invalid_grant`, not a 401, so catch it before the status switch.
    if (message.includes('invalid_grant')) return unauthorizedMessage();

    switch (status) {
      case 401:
        return unauthorizedMessage();
      case 403:
        return `Permission denied: ${message}`;
      case 404:
        return 'File not found. Verify the file ID and that you have access.';
      case 429:
        return 'Google Drive API rate limit exceeded. Retry in a moment.';
    }

    if (status !== undefined && status >= 500 && status <= 599) {
      return 'Google Drive API server error. Please try again.';
    }

    return `Google Drive API error (${status ?? 'unknown'}): ${message}`;
  }

  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

/**
 * Wrap an async Drive operation so it can never throw out of a tool handler.
 *
 * On success, `formatter` turns the raw result into the text shown to Claude.
 * On failure, the error is normalized and returned with `isError: true`.
 */
export async function withDriveError<T>(
  fn: () => Promise<T>,
  formatter: (data: T) => string,
): Promise<McpResult> {
  try {
    const data = await fn();
    return { content: [{ type: 'text', text: formatter(data) }] };
  } catch (error) {
    return {
      content: [{ type: 'text', text: `Error: ${normalizeGoogleError(error)}` }],
      isError: true,
    };
  }
}
