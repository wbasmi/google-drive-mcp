// Minimal OAuth2 client bootstrap.
//
// This is the contract consumed by drive-client.ts (Issue #3). The full
// interactive setup flow and token-refresh persistence live in Issue #2
// (scripts/setup-auth.ts + the richer auth module). This implementation is
// intentionally small: it loads the stored OAuth credentials + refresh token
// from disk and returns a ready-to-use OAuth2Client. google-auth-library
// transparently refreshes the access token on demand.

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, resolve } from 'node:path';
import { google } from 'googleapis';
import type { OAuth2Client } from 'google-auth-library';

const DEFAULT_CREDENTIALS_PATH = './credentials.json';
const DEFAULT_TOKEN_PATH = '~/.google-drive-mcp/token.json';

/** Expand a leading `~` to the user's home directory and resolve to absolute. */
function expandPath(filePath: string): string {
  const expanded = filePath.startsWith('~')
    ? filePath.replace(/^~(?=$|\/|\\)/, homedir())
    : filePath;
  return isAbsolute(expanded) ? expanded : resolve(process.cwd(), expanded);
}

function readJsonFile<T>(filePath: string): T {
  const raw = readFileSync(expandPath(filePath), 'utf8');
  return JSON.parse(raw) as T;
}

interface OAuthCredentialsFile {
  installed?: { client_id: string; client_secret: string; redirect_uris?: string[] };
  web?: { client_id: string; client_secret: string; redirect_uris?: string[] };
}

/**
 * Build an OAuth2 client authenticated with the stored refresh token.
 *
 * Reads OAuth client credentials (CREDENTIALS_PATH) and the persisted token
 * (TOKEN_PATH), then returns an OAuth2Client. The underlying library refreshes
 * the access token automatically when it expires.
 *
 * @throws if the credentials or token file is missing/unreadable — surfaced to
 *   the user via normalizeGoogleError, prompting them to run `npm run setup-auth`.
 */
export function createOAuth2Client(): OAuth2Client {
  const credentialsPath = process.env.CREDENTIALS_PATH ?? DEFAULT_CREDENTIALS_PATH;
  const tokenPath = process.env.TOKEN_PATH ?? DEFAULT_TOKEN_PATH;

  const credentials = readJsonFile<OAuthCredentialsFile>(credentialsPath);
  const installed = credentials.installed ?? credentials.web;
  if (!installed) {
    throw new Error(
      'Invalid credentials file: expected an "installed" or "web" OAuth client.',
    );
  }

  const redirectUri = installed.redirect_uris?.[0] ?? 'http://localhost';
  const client = new google.auth.OAuth2(
    installed.client_id,
    installed.client_secret,
    redirectUri,
  );

  const token = readJsonFile<Record<string, unknown>>(tokenPath);
  client.setCredentials(token);

  return client;
}
