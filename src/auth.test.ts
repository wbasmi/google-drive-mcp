import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GaxiosError } from 'gaxios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// auth.ts resolves CREDENTIALS_PATH and TOKEN_PATH when it loads, so each test
// sets the env first and then imports a fresh copy of the module.
let dir: string;

const ENV_NAMES = [
  'GOOGLE_DRIVE_ACCESS_TOKEN',
  'GOOGLE_DRIVE_CLIENT_ID',
  'GOOGLE_DRIVE_CLIENT_SECRET',
  'GOOGLE_DRIVE_REFRESH_TOKEN',
];

function stubRefreshEnv(): void {
  vi.stubEnv('GOOGLE_DRIVE_CLIENT_ID', 'env-id');
  vi.stubEnv('GOOGLE_DRIVE_CLIENT_SECRET', 'env-secret');
  vi.stubEnv('GOOGLE_DRIVE_REFRESH_TOKEN', ' 1//env-refresh\n');
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gdrive-mcp-auth-'));
  vi.resetModules();
  // Start every test from an empty environment, whatever the machine has set.
  for (const name of ENV_NAMES) vi.stubEnv(name, undefined as unknown as string);
  vi.stubEnv('CREDENTIALS_PATH', join(dir, 'credentials.json'));
  vi.stubEnv('TOKEN_PATH', join(dir, 'token.json'));
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

function writeStoredAuth(): void {
  writeFileSync(
    join(dir, 'credentials.json'),
    JSON.stringify({ installed: { client_id: 'id', client_secret: 'secret' } }),
  );
  writeFileSync(
    join(dir, 'token.json'),
    JSON.stringify({ access_token: 'stored-access', refresh_token: 'stored-refresh' }),
  );
}

function unauthorized(): GaxiosError {
  const error = new GaxiosError('Invalid Credentials', {});
  error.status = 401;
  return error;
}

describe('getEnvAccessToken', () => {
  it('returns the trimmed token', async () => {
    vi.stubEnv('GOOGLE_DRIVE_ACCESS_TOKEN', '  ya29.env-token\n');
    const { getEnvAccessToken } = await import('./auth.js');
    expect(getEnvAccessToken()).toBe('ya29.env-token');
  });

  it.each(['', '   '])('treats %j as unset', async (value) => {
    vi.stubEnv('GOOGLE_DRIVE_ACCESS_TOKEN', value);
    const { getEnvAccessToken } = await import('./auth.js');
    expect(getEnvAccessToken()).toBeUndefined();
  });
});

describe('createOAuth2Client with an access token in the environment', () => {
  it('uses the token without credentials.json or token.json', async () => {
    vi.stubEnv('GOOGLE_DRIVE_ACCESS_TOKEN', 'ya29.env-token');
    const { createOAuth2Client } = await import('./auth.js');

    const client = createOAuth2Client();

    expect(client.credentials).toEqual({ access_token: 'ya29.env-token' });
    await expect(client.getRequestHeaders()).resolves.toMatchObject({
      Authorization: 'Bearer ya29.env-token',
    });
  });

  it('wins over the stored token and writes nothing to disk', async () => {
    writeStoredAuth();
    vi.stubEnv('GOOGLE_DRIVE_ACCESS_TOKEN', 'ya29.env-token');
    const { createOAuth2Client } = await import('./auth.js');

    const client = createOAuth2Client();
    client.emit('tokens', { access_token: 'refreshed' });

    expect(client.credentials.access_token).toBe('ya29.env-token');
    expect(client.credentials.refresh_token).toBeUndefined();
    expect(JSON.parse(readFileSync(join(dir, 'token.json'), 'utf-8'))).toEqual({
      access_token: 'stored-access',
      refresh_token: 'stored-refresh',
    });
  });

  it('does not create a token file', async () => {
    vi.stubEnv('GOOGLE_DRIVE_ACCESS_TOKEN', 'ya29.env-token');
    const { createOAuth2Client } = await import('./auth.js');

    createOAuth2Client().emit('tokens', { access_token: 'refreshed' });

    expect(existsSync(join(dir, 'token.json'))).toBe(false);
  });
});

describe('createOAuth2Client with refresh credentials in the environment', () => {
  it('builds a refreshing client without credentials.json or token.json', async () => {
    stubRefreshEnv();
    const { createOAuth2Client } = await import('./auth.js');

    const client = createOAuth2Client();

    expect(client._clientId).toBe('env-id');
    expect(client._clientSecret).toBe('env-secret');
    expect(client.credentials).toEqual({ refresh_token: '1//env-refresh' });
  });

  it('wins over an env access token and the stored token, and writes nothing', async () => {
    writeStoredAuth();
    stubRefreshEnv();
    vi.stubEnv('GOOGLE_DRIVE_ACCESS_TOKEN', 'ya29.env-token');
    const { createOAuth2Client, getAuthSource } = await import('./auth.js');

    const client = createOAuth2Client();
    client.emit('tokens', { access_token: 'refreshed' });

    expect(getAuthSource()).toBe('env-refresh-token');
    expect(client.credentials).toEqual({ refresh_token: '1//env-refresh' });
    expect(JSON.parse(readFileSync(join(dir, 'token.json'), 'utf-8'))).toEqual({
      access_token: 'stored-access',
      refresh_token: 'stored-refresh',
    });
  });

  it('refuses a half-filled set and names what is missing', async () => {
    writeStoredAuth();
    vi.stubEnv('GOOGLE_DRIVE_REFRESH_TOKEN', '1//env-refresh');
    vi.stubEnv('GOOGLE_DRIVE_CLIENT_SECRET', '  ');
    const { createOAuth2Client } = await import('./auth.js');

    expect(() => createOAuth2Client()).toThrow(
      'Incomplete Google Drive credentials in the environment: GOOGLE_DRIVE_CLIENT_ID, GOOGLE_DRIVE_CLIENT_SECRET are not set. ' +
        'Set GOOGLE_DRIVE_CLIENT_ID, GOOGLE_DRIVE_CLIENT_SECRET, GOOGLE_DRIVE_REFRESH_TOKEN together, or unset all three.',
    );
  });
});

describe('getAuthSource', () => {
  it('is files with nothing set', async () => {
    const { getAuthSource } = await import('./auth.js');
    expect(getAuthSource()).toBe('files');
  });

  it('is env-access-token with only the access token set', async () => {
    vi.stubEnv('GOOGLE_DRIVE_ACCESS_TOKEN', 'ya29.env-token');
    const { getAuthSource } = await import('./auth.js');
    expect(getAuthSource()).toBe('env-access-token');
  });
});

describe('createOAuth2Client without an access token in the environment', () => {
  it.each([undefined, '', '  '])('reads the stored token when the variable is %j', async (value) => {
    writeStoredAuth();
    vi.stubEnv('GOOGLE_DRIVE_ACCESS_TOKEN', value as string);
    const { createOAuth2Client } = await import('./auth.js');

    const client = createOAuth2Client();

    expect(client.credentials).toMatchObject({
      access_token: 'stored-access',
      refresh_token: 'stored-refresh',
    });
  });

  it('still fails clearly when no credentials file exists', async () => {
    vi.stubEnv('GOOGLE_DRIVE_ACCESS_TOKEN', undefined as unknown as string);
    const { createOAuth2Client } = await import('./auth.js');

    expect(() => createOAuth2Client()).toThrow(/Credentials file not found/);
  });
});

describe('normalizeGoogleError on a 401', () => {
  it('asks for a fresh env token when one is in use', async () => {
    vi.stubEnv('GOOGLE_DRIVE_ACCESS_TOKEN', 'ya29.env-token');
    const { normalizeGoogleError } = await import('./drive-client.js');

    expect(normalizeGoogleError(unauthorized())).toBe(
      'Google rejected the access token, which may have expired. Set a fresh token in GOOGLE_DRIVE_ACCESS_TOKEN and restart the server.',
    );
  });

  it('asks for a new refresh token when env refresh credentials are in use', async () => {
    stubRefreshEnv();
    const { normalizeGoogleError } = await import('./drive-client.js');
    const expected =
      "Google rejected the refresh token, which may have expired or been revoked. Run 'npm run setup-auth', then 'npm run print-env', set the new GOOGLE_DRIVE_REFRESH_TOKEN and restart the server.";

    expect(normalizeGoogleError(unauthorized())).toBe(expected);

    const invalidGrant = new GaxiosError('invalid_grant', {});
    invalidGrant.status = 400;
    expect(normalizeGoogleError(invalidGrant)).toBe(expected);
  });

  it('points at setup-auth when the stored token is in use', async () => {
    vi.stubEnv('GOOGLE_DRIVE_ACCESS_TOKEN', undefined as unknown as string);
    const { normalizeGoogleError } = await import('./drive-client.js');

    expect(normalizeGoogleError(unauthorized())).toBe(
      "Authentication expired. Run 'npm run setup-auth' to refresh credentials.",
    );
  });
});
