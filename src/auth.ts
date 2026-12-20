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
 * Name of the env var that supplies a ready-made OAuth access token.
 * When it is set, the server uses that token and reads no file.
 */
export const ACCESS_TOKEN_ENV = 'GOOGLE_DRIVE_ACCESS_TOKEN';

/**
 * The access token from the environment, trimmed, or `undefined` when the
 * variable is unset or blank. Read on each call, so it follows the live env.
 */
export function getEnvAccessToken(): string | undefined {
  const token = process.env[ACCESS_TOKEN_ENV]?.trim();
  return token ? token : undefined;
}

/**
 * Names of the env vars that together let the server mint its own access
 * tokens with no file on disk: the OAuth client's id and secret, and the
 * user's refresh token. All three must be set.
 */
export const CLIENT_ID_ENV = 'GOOGLE_DRIVE_CLIENT_ID';
export const CLIENT_SECRET_ENV = 'GOOGLE_DRIVE_CLIENT_SECRET';
export const REFRESH_TOKEN_ENV = 'GOOGLE_DRIVE_REFRESH_TOKEN';

const REFRESH_ENVS = [CLIENT_ID_ENV, CLIENT_SECRET_ENV, REFRESH_TOKEN_ENV] as const;

export interface EnvRefreshCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

/**
 * The refresh credentials from the environment, trimmed, or `undefined` when
 * none of the three variables is set. Blank values count as unset.
 *
 * @throws when only some of the three are set, naming the missing ones, so a
 *   half-filled environment never falls back silently to another source.
 */
export function getEnvRefreshCredentials(): EnvRefreshCredentials | undefined {
  const [clientId, clientSecret, refreshToken] = REFRESH_ENVS.map(
    (name) => process.env[name]?.trim() || undefined,
  );
  if (clientId && clientSecret && refreshToken) {
    return { clientId, clientSecret, refreshToken };
  }
  if (!clientId && !clientSecret && !refreshToken) return undefined;

  const missing = REFRESH_ENVS.filter((name) => !process.env[name]?.trim());
  throw new Error(
    `Incomplete Google Drive credentials in the environment: ${missing.join(', ')} ` +
      `${missing.length === 1 ? 'is' : 'are'} not set. ` +
      `Set ${REFRESH_ENVS.join(', ')} together, or unset all three.`,
  );
}

/** Where the server takes its credentials from, in order of precedence. */
export type AuthSource = 'env-refresh-token' | 'env-access-token' | 'files';

/**
 * The credential source in use. A half-filled set of refresh variables counts
 * as 'env-refresh-token', since that is the source the user is setting up.
 */
export function getAuthSource(): AuthSource {
  if (REFRESH_ENVS.some((name) => process.env[name]?.trim())) return 'env-refresh-token';
  return getEnvAccessToken() ? 'env-access-token' : 'files';
}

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
 * Build an authenticated OAuth2 client.
 *
 * Sources, first match wins:
 * 1. Client id, client secret and refresh token in the environment (see
 *    REFRESH_TOKEN_ENV): the client refreshes access tokens itself and keeps
 *    them in memory. No file is read and nothing is written to disk.
 * 2. An access token in the environment (see ACCESS_TOKEN_ENV): the client
 *    carries only that token, which is not refreshed, so whoever set it must
 *    replace it when it expires. No file is read or written.
 * 3. Otherwise reads `credentials.json` for the client id/secret and `token.json`
 * for the user's access/refresh tokens, then wires an auto-save handler so
 * refreshed tokens are written back to disk silently.
 *
 * @throws a clear error if the refresh variables are only partly set, or if
 *   nothing is set in the environment and either credentials.json or
 *   token.json is missing.
 */
export function createOAuth2Client(): OAuth2Client {
  const envRefresh = getEnvRefreshCredentials();
  if (envRefresh) {
    const client = new OAuth2Client({
      clientId: envRefresh.clientId,
      clientSecret: envRefresh.clientSecret,
    });
    client.setCredentials({ refresh_token: envRefresh.refreshToken });
    return client;
  }

  const envToken = getEnvAccessToken();
  if (envToken) {
    const client = new OAuth2Client();
    client.setCredentials({ access_token: envToken });
    return client;
  }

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
