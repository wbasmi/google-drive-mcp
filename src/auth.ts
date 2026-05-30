import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { OAuth2Client } from 'google-auth-library';

/**
 * Expand a leading `~` to the current user's home directory.
 */
function expandHome(filePath: string): string {
  if (filePath === '~') return homedir();
  if (filePath.startsWith('~/')) return resolve(homedir(), filePath.slice(2));
  return resolve(filePath);
}

/**
 * Path to the OAuth client credentials downloaded from Google Cloud Console.
 * Defaults to `./credentials.json`, overridable via the CREDENTIALS_PATH env var.
 */
export const CREDENTIALS_PATH: string = expandHome(
  process.env.CREDENTIALS_PATH ?? './credentials.json',
);

/**
 * Path where the user's OAuth token (access + refresh) is persisted.
 * Defaults to `~/.google-drive-mcp/token.json`, overridable via the TOKEN_PATH env var.
 */
export const TOKEN_PATH: string = expandHome(
  process.env.TOKEN_PATH ?? '~/.google-drive-mcp/token.json',
);

/**
 * OAuth scopes requested for Drive access.
 */
export const SCOPES: string[] = ['https://www.googleapis.com/auth/drive'];

interface CredentialsFile {
  installed?: OAuthClientConfig;
  web?: OAuthClientConfig;
}

interface OAuthClientConfig {
  client_id: string;
  client_secret: string;
  redirect_uris?: string[];
}

/**
 * Read and parse the OAuth client credentials file.
 * Supports both `installed` (Desktop app) and `web` credential shapes.
 *
 * @throws if the file is missing or malformed.
 */
export function readCredentials(): OAuthClientConfig {
  if (!existsSync(CREDENTIALS_PATH)) {
    throw new Error(
      `Credentials file not found at ${CREDENTIALS_PATH}. ` +
        `Download OAuth client credentials from Google Cloud Console ` +
        `(APIs & Services -> Credentials -> Desktop app) and save them there, ` +
        `or set the CREDENTIALS_PATH env var.`,
    );
  }

  let parsed: CredentialsFile;
  try {
    parsed = JSON.parse(readFileSync(CREDENTIALS_PATH, 'utf-8')) as CredentialsFile;
  } catch (err) {
    throw new Error(
      `Failed to parse credentials file at ${CREDENTIALS_PATH}: ${(err as Error).message}`,
    );
  }

  const config = parsed.installed ?? parsed.web;
  if (!config?.client_id || !config?.client_secret) {
    throw new Error(
      `Credentials file at ${CREDENTIALS_PATH} is missing client_id/client_secret. ` +
        `Expected an "installed" or "web" OAuth client object.`,
    );
  }
  return config;
}

/**
 * Persist a token to TOKEN_PATH with owner-only permissions (0o600),
 * creating the parent directory if it does not exist.
 */
export function saveToken(token: object): void {
  const dir = dirname(TOKEN_PATH);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  writeFileSync(TOKEN_PATH, JSON.stringify(token, null, 2), { mode: 0o600 });
}

/**
 * Build an authenticated OAuth2 client from stored credentials + token.
 *
 * Reads `credentials.json` for the client id/secret and `token.json` for the
 * user's access/refresh tokens, then wires an auto-save handler so refreshed
 * tokens are written back to disk silently.
 *
 * @throws a clear error if either credentials.json or token.json is missing.
 */
export function createOAuth2Client(): OAuth2Client {
  const config = readCredentials();

  if (!existsSync(TOKEN_PATH)) {
    throw new Error(
      `Token file not found at ${TOKEN_PATH}. ` +
        `Run \`npm run setup-auth\` to complete the one-time OAuth flow first.`,
    );
  }

  let token: Record<string, unknown>;
  try {
    token = JSON.parse(readFileSync(TOKEN_PATH, 'utf-8')) as Record<string, unknown>;
  } catch (err) {
    throw new Error(
      `Failed to parse token file at ${TOKEN_PATH}: ${(err as Error).message}. ` +
        `Re-run \`npm run setup-auth\` to regenerate it.`,
    );
  }

  const client = new OAuth2Client({
    clientId: config.client_id,
    clientSecret: config.client_secret,
    redirectUri: config.redirect_uris?.[0],
  });
  client.setCredentials(token);

  // Auto-persist refreshed tokens. google-auth-library emits 'tokens' on refresh,
  // but the event may only carry the new access_token, so merge with what's on disk.
  client.on('tokens', (tokens) => {
    const current = existsSync(TOKEN_PATH)
      ? (JSON.parse(readFileSync(TOKEN_PATH, 'utf-8')) as object)
      : {};
    saveToken({ ...current, ...tokens });
  });

  return client;
}
